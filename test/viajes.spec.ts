import { Reloj } from '../src/common/reloj';
import { TransporteNucleo, validarEntorno } from '../src/config/entorno';
import { MENSAJE_VIAJE_NO_ENCONTRADO } from '../src/nucleo/rest/viajes-rest';
import {
  BARCODE_A1,
  CORREO_A,
  DOCUMENTO_A,
  NACIMIENTO_A,
  RESERVA_A1,
  RESERVA_A2,
  RESERVA_A3,
  RESERVA_B1,
  RESERVA_INEXISTENTE,
  SEG_A1_IDA,
  SEG_A1_VUELTA,
  TOKEN_A,
  TOKEN_B,
  TOKEN_SIN_ALCANCE,
} from './fixtures/viajes';
import { CoreFalso, crearCoreFalso } from './utils/core-falso';
import { CoreViajesFalso, crearCoreViajesFalso } from './utils/core-viajes-falso';
import { AppDePrueba, crearApp, OpcionesApp } from './utils/crear-app';
import { consultar, Q_ESTADO, Q_SOLO_OFFER_ID, Respuesta, RUTA_MOVIL } from './utils/graphql';
import { pedirUrl } from './utils/http';
import { RecolectorOtlp } from './utils/recolector-otlp';
import { RelojDePrueba } from './utils/reloj-de-prueba';

const TRANSPORTES: TransporteNucleo[] = ['grpc', 'rest'];

const Q_MIS_VIAJES = (args = '') => `{
  myTrips${args} {
    nodes { bookingId pnr status origin destination departureDate grandTotal { currency total } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const Q_VIAJE = (id: string) => `{
  trip(bookingId: "${id}") {
    bookingId pnr status origin destination departureDate createdAt updatedAt
    grandTotal { currency total }
    itineraries { itineraryId segments { segmentId flightNumber status departure { iataCode at terminal } } }
    passengers { passengerId passengerType firstName lastName }
    checkIn { state opensAt closesAt segments { segmentId flightNumber state opensAt closesAt } }
  }
}`;

const Q_PASES = (id: string) => `{
  boardingPasses(bookingId: "${id}") {
    passengerId segmentId seat boardingGroup boardingPosition barcode barcodeType
    passenger { passengerId firstName lastName passengerType }
    segment { segmentId flightNumber departure { iataCode at terminal } arrival { iataCode at terminal } }
  }
}`;

/** Un core de lecturas públicas y otro de viajes, conectados como el core real. */
interface Entorno {
  core: CoreFalso;
  viajes: CoreViajesFalso;
  app: AppDePrueba;
  cerrar(): Promise<void>;
}

async function crearEntorno(
  transporte: TransporteNucleo,
  opciones: Omit<OpcionesApp, 'core'> = {},
): Promise<Entorno> {
  const viajes = await crearCoreViajesFalso();
  // Con REST, el mismo servidor atiende las públicas y las autenticadas (un solo CORE_REST_URL);
  // con gRPC, las autenticadas van a su propio servidor HTTP
  const core = await crearCoreFalso(transporte, transporte === 'rest' ? viajes.manejar : undefined);
  const app = await crearApp({
    core,
    ...opciones,
    configuracion: {
      ...(transporte === 'grpc' ? { restUrl: viajes.url } : {}),
      ...opciones.configuracion,
    },
  });
  return {
    core,
    viajes,
    app,
    cerrar: async () => {
      await app.cerrar();
      await core.detener();
      await viajes.detener();
    },
  };
}

const conToken = (token: string | undefined, headers: Record<string, string> = {}) => ({
  ruta: RUTA_MOVIL,
  headers: token === undefined ? headers : { authorization: token, ...headers },
});

describe.each(TRANSPORTES)('lecturas autenticadas de la móvil (core por %s)', (transporte) => {
  let e: Entorno;
  beforeAll(async () => {
    e = await crearEntorno(transporte);
  });
  afterAll(() => e.cerrar());
  beforeEach(() => {
    e.viajes.reiniciar();
    e.core.reiniciar();
  });

  it('myTrips: el resumen en UNA llamada, con Authorization y los dos ids reenviados tal cual', async () => {
    const r = await consultar(
      e.app.servidor,
      Q_MIS_VIAJES(),
      conToken(TOKEN_A, {
        'x-request-id': 'viajes-request-0001',
        'x-correlation-id': 'corr-viajes-1',
      }),
    );

    expect(r.body.errors).toBeUndefined();
    expect(r.body.data!.myTrips.nodes).toEqual([
      {
        bookingId: RESERVA_A1,
        pnr: 'K7M2QX',
        status: 'CONFIRMED',
        origin: 'UIO',
        destination: 'GYE',
        departureDate: '2026-10-22',
        grandTotal: { currency: 'USD', total: '147.84' },
      },
      expect.objectContaining({ bookingId: RESERVA_A2, status: 'CANCELLED' }),
      expect.objectContaining({ bookingId: RESERVA_A3, status: 'PENDING_PAYMENT' }),
    ]);
    expect(r.body.data!.myTrips.pageInfo).toEqual({ hasNextPage: false, endCursor: null });
    expect(e.viajes.llamadas).toEqual([
      {
        operacion: 'list',
        autorizacion: TOKEN_A,
        requestId: 'viajes-request-0001',
        correlationId: 'corr-viajes-1',
        url: '/flights/v1/bookings?limit=10',
      },
    ]);
    expect(r.headers['cache-control']).toBe('no-store');
  });

  it('myTrips pagina con el cursor del core: first y after', async () => {
    const primera = await consultar(e.app.servidor, Q_MIS_VIAJES('(first: 2)'), conToken(TOKEN_A));
    const pagina1 = primera.body.data!.myTrips;
    expect(pagina1.nodes.map((n: { bookingId: string }) => n.bookingId)).toEqual([
      RESERVA_A1,
      RESERVA_A2,
    ]);
    expect(pagina1.pageInfo.hasNextPage).toBe(true);
    expect(typeof pagina1.pageInfo.endCursor).toBe('string');

    const segunda = await consultar(
      e.app.servidor,
      Q_MIS_VIAJES(`(first: 2, after: "${pagina1.pageInfo.endCursor}")`),
      conToken(TOKEN_A),
    );
    expect(segunda.body.data!.myTrips).toEqual({
      nodes: [expect.objectContaining({ bookingId: RESERVA_A3 })],
      pageInfo: { hasNextPage: false, endCursor: null },
    });
    expect(e.viajes.llamadas.map((l) => l.url)).toEqual([
      '/flights/v1/bookings?limit=2',
      `/flights/v1/bookings?limit=2&cursor=${pagina1.pageInfo.endCursor}`,
    ]);
  });

  it('trip: detalle con itinerarios, pasajeros (solo id, tipo y nombre) y checkIn', async () => {
    const r = await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_A));

    expect(r.body.errors).toBeUndefined();
    const viaje = r.body.data!.trip;
    expect(viaje).toMatchObject({
      bookingId: RESERVA_A1,
      pnr: 'K7M2QX',
      status: 'CONFIRMED',
      origin: 'UIO',
      destination: 'GYE',
      departureDate: '2026-10-22',
      createdAt: '2026-10-05T15:02:11.000Z',
      updatedAt: '2026-10-05T15:04:00.000Z',
      grandTotal: { currency: 'USD', total: '147.84' },
    });
    expect(
      viaje.itineraries.map((i: { segments: { segmentId: string }[] }) => i.segments[0]!.segmentId),
    ).toEqual([SEG_A1_IDA, SEG_A1_VUELTA]);
    expect(viaje.passengers).toEqual([
      { passengerId: 'PAX1', passengerType: 'ADULT', firstName: 'Ana', lastName: 'Pérez' },
      { passengerId: 'PAX2', passengerType: 'CHILD', firstName: 'Lía', lastName: 'Pérez' },
    ]);
    expect(viaje.checkIn.segments).toHaveLength(2);
    // Ningún dato personal de más llega a la app
    const texto = JSON.stringify(r.body);
    for (const prohibido of [DOCUMENTO_A, NACIMIENTO_A, CORREO_A, 'NATIONAL_ID', '+593991234567']) {
      expect(texto).not.toContain(prohibido);
    }
    // El detalle (todo lo de arriba) y la lista por PNR (origen, destino y fecha local)
    expect(e.viajes.llamadas.map((l) => l.url)).toEqual([
      `/flights/v1/bookings/${RESERVA_A1}`,
      '/flights/v1/bookings?limit=1&pnr=K7M2QX',
    ]);
  });

  it('trip sin origen, destino ni fecha cuesta una sola llamada', async () => {
    await consultar(
      e.app.servidor,
      `{ trip(bookingId: "${RESERVA_A1}") { pnr passengers { firstName } checkIn { state } } }`,
      conToken(TOKEN_A),
    );
    expect(e.viajes.contar()).toBe(1);
  });

  it('boardingPasses: con el nombre del pasajero y el vuelo cruzados por id', async () => {
    const r = await consultar(e.app.servidor, Q_PASES(RESERVA_A1), conToken(TOKEN_A));

    expect(r.body.errors).toBeUndefined();
    expect(r.body.data!.boardingPasses).toEqual([
      {
        passengerId: 'PAX1',
        segmentId: SEG_A1_IDA,
        seat: '10A',
        boardingGroup: '3',
        boardingPosition: '010',
        barcode: BARCODE_A1,
        barcodeType: 'PDF417',
        passenger: {
          passengerId: 'PAX1',
          firstName: 'Ana',
          lastName: 'Pérez',
          passengerType: 'ADULT',
        },
        segment: {
          segmentId: SEG_A1_IDA,
          flightNumber: 'AV1500',
          departure: { iataCode: 'UIO', at: '2026-10-22T12:30:00.000Z', terminal: 'A' },
          arrival: { iataCode: 'GYE', at: '2026-10-22T13:25:00.000Z', terminal: null },
        },
      },
      expect.objectContaining({
        passengerId: 'PAX2',
        boardingGroup: null,
        passenger: expect.objectContaining({ firstName: 'Lía', passengerType: 'CHILD' }),
      }),
    ]);
    // Los pases y UN detalle (los dos pases cruzan con el mismo)
    expect(e.viajes.contar('passes')).toBe(1);
    expect(e.viajes.contar('detail')).toBe(1);
  });

  it('las lecturas públicas siguen funcionando en el mismo proceso', async () => {
    const busqueda = await consultar(e.app.servidor, Q_SOLO_OFFER_ID, { ruta: RUTA_MOVIL });
    const estado = await consultar(e.app.servidor, Q_ESTADO, { ruta: RUTA_MOVIL });
    expect(busqueda.body.errors).toBeUndefined();
    expect(estado.body.errors).toBeUndefined();
    expect(e.core.contar('search')).toBe(1);
    expect(e.viajes.contar()).toBe(0);
  });
});

describe('lecturas autenticadas: token, errores del core y aislamiento entre usuarios', () => {
  let e: Entorno;
  beforeAll(async () => {
    // Su propio app: estas pruebas leen app.logs
    e = await crearEntorno('grpc');
  });
  afterAll(() => e.cerrar());
  beforeEach(() => {
    e.viajes.reiniciar();
    e.app.logs.length = 0;
  });

  const errorDe = (r: Respuesta) => r.body.errors![0]!;

  it.each([
    ['myTrips', Q_MIS_VIAJES()],
    ['trip', Q_VIAJE(RESERVA_A1)],
    ['boardingPasses', Q_PASES(RESERVA_A1)],
  ])('%s sin Authorization es UNAUTHENTICATED y no llama al core', async (_op, q) => {
    for (const opciones of [conToken(undefined), conToken('   ')]) {
      const r = await consultar(e.app.servidor, q, opciones);
      expect(errorDe(r).extensions).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    }
    expect(e.viajes.contar()).toBe(0);
  });

  it('un token que el core rechaza (401) es UNAUTHENTICATED, con mensaje fijo', async () => {
    const r = await consultar(e.app.servidor, Q_MIS_VIAJES(), conToken('Bearer token-vencido'));
    expect(errorDe(r).message).toBe('Authentication required: sign in to read your trips');
    expect(errorDe(r).extensions).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
    expect(JSON.stringify(r.body)).not.toContain('expired token');
    expect(r.body.data).toEqual({ myTrips: null });
  });

  it('un token sin el scope (403) es FORBIDDEN', async () => {
    const r = await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_SIN_ALCANCE));
    expect(errorDe(r).extensions).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(JSON.stringify(r.body)).not.toContain('flights:read');
  });

  it('una reserva ajena y una inexistente son el MISMO NOT_FOUND', async () => {
    const normalizar = (r: Respuesta) => ({
      message: errorDe(r).message,
      extensions: { ...errorDe(r).extensions, requestId: '-', correlationId: '-' },
      data: r.body.data,
    });
    for (const q of [Q_VIAJE, Q_PASES]) {
      const ajena = await consultar(e.app.servidor, q(RESERVA_B1), conToken(TOKEN_A));
      const inexistente = await consultar(
        e.app.servidor,
        q(RESERVA_INEXISTENTE),
        conToken(TOKEN_A),
      );
      expect(normalizar(ajena)).toEqual(normalizar(inexistente));
      expect(errorDe(ajena).message).toBe(MENSAJE_VIAJE_NO_ENCONTRADO);
      expect(errorDe(ajena).extensions).toMatchObject({
        code: 'NOT_FOUND',
        problemCode: 'BOOKING_NOT_FOUND',
        status: 404,
      });
      // Ni el texto ni el código del core: ese core falso sí los distingue
      expect(JSON.stringify(ajena.body)).not.toMatch(
        /another customer|ANOTHER_USER|does not exist/,
      );
    }
  });

  it('un bookingId que no es uuid es BAD_USER_INPUT sin llamar al core', async () => {
    const r = await consultar(e.app.servidor, Q_VIAJE('no-es-uuid'), conToken(TOKEN_A));
    expect(errorDe(r).extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      invalidParams: [{ name: 'bookingId', reason: 'must be a uuid' }],
    });
    expect(e.viajes.contar()).toBe(0);
  });

  it.each([
    [400, 'VALIDATION_FAILED', 'BAD_USER_INPUT', 400],
    [500, 'INTERNAL_ERROR', 'INTERNAL_SERVER_ERROR', 500],
    [503, 'SERVICE_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 503],
    [504, 'TIMEOUT', 'GATEWAY_TIMEOUT', 504],
  ])('un %i del core es %s → %s', async (status, problema, code, esperado) => {
    e.viajes.fallar('list', { status, code: problema, detail: 'detalle interno con password=x' });
    const r = await consultar(e.app.servidor, Q_MIS_VIAJES(), conToken(TOKEN_A));
    expect(errorDe(r).extensions).toMatchObject({ code, status: esperado });
    if (status >= 500) expect(JSON.stringify(r.body)).not.toContain('password');
  });

  it('un 429 del core es TOO_MANY_REQUESTS con retryAfter', async () => {
    e.viajes.fallar('detail', { status: 429, code: 'RATE_LIMIT_EXCEEDED', retryAfter: 7 });
    const r = await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_A));
    expect(errorDe(r).extensions).toMatchObject({
      code: 'TOO_MANY_REQUESTS',
      status: 429,
      retryAfter: 7,
    });
  });

  it('un 502 de un proxy (HTML) es SERVICE_UNAVAILABLE', async () => {
    e.viajes.fallar('passes', { status: 502, code: '-', html: true });
    const r = await consultar(e.app.servidor, Q_PASES(RESERVA_A1), conToken(TOKEN_A));
    expect(errorDe(r).extensions).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('el core caído es SERVICE_UNAVAILABLE', async () => {
    const caido = await crearApp({
      core: e.core,
      configuracion: { restUrl: 'http://127.0.0.1:9' },
    });
    try {
      const r = await consultar(caido.servidor, Q_MIS_VIAJES(), conToken(TOKEN_A));
      expect(errorDe(r).extensions).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    } finally {
      await caido.cerrar();
    }
  });

  it('usuarios A y B alternando (y a la vez) nunca ven datos del otro', async () => {
    const pedidos = Array.from({ length: 24 }, (_, i) => {
      const token = i % 2 === 0 ? TOKEN_A : TOKEN_B;
      const q =
        i % 3 === 0
          ? Q_MIS_VIAJES()
          : i % 3 === 1
            ? Q_VIAJE(i % 2 === 0 ? RESERVA_A1 : RESERVA_B1)
            : Q_PASES(i % 2 === 0 ? RESERVA_A1 : RESERVA_B1);
      return consultar(e.app.servidor, q, conToken(token)).then((r) => ({ token, r }));
    });
    const propias = {
      [TOKEN_A]: [RESERVA_A1, RESERVA_A2, RESERVA_A3, 'K7M2QX', 'Ana'],
      [TOKEN_B]: [RESERVA_B1, 'BBB222', 'Bruno'],
    };
    for (const { token, r } of await Promise.all(pedidos)) {
      expect(r.body.errors).toBeUndefined();
      const texto = JSON.stringify(r.body);
      const ajenas = token === TOKEN_A ? propias[TOKEN_B] : propias[TOKEN_A];
      for (const ajena of ajenas) expect(texto).not.toContain(ajena);
    }
    // Y cada llamada al core llevó el token de su petición: ninguna se cruzó
    expect(
      e.viajes.llamadas.every((l) => l.autorizacion === TOKEN_A || l.autorizacion === TOKEN_B),
    ).toBe(true);
    expect(e.viajes.llamadas.filter((l) => l.autorizacion === TOKEN_A)).toHaveLength(
      e.viajes.llamadas.filter((l) => l.autorizacion === TOKEN_B).length,
    );
  });

  it('lo que A ya cargó en una petición no le sirve a B en la siguiente (no hay caché compartida)', async () => {
    await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_A));
    const deB = await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_B));
    expect(errorDe(deB).extensions.code).toBe('NOT_FOUND');
    expect(deB.body.data).toEqual({ trip: null });
    expect(e.viajes.llamadas.map((l) => l.autorizacion)).toEqual([TOKEN_A, TOKEN_A, TOKEN_B]);
  });

  it.each([
    ['first: 0', 'first'],
    ['first: 51', 'first'],
    ['first: -1', 'first'],
    ['after: "con espacios y /"', 'after'],
  ])('myTrips(%s) es BAD_USER_INPUT sin llamar al core', async (args, nombre) => {
    const r = await consultar(e.app.servidor, Q_MIS_VIAJES(`(${args})`), conToken(TOKEN_A));
    expect(errorDe(r).extensions).toMatchObject({ code: 'BAD_USER_INPUT' });
    expect(errorDe(r).extensions.invalidParams[0].name).toBe(nombre);
    expect(e.viajes.contar()).toBe(0);
  });

  it('myTrips(first: 50) pide 50 al core', async () => {
    await consultar(e.app.servidor, Q_MIS_VIAJES('(first: 50)'), conToken(TOKEN_A));
    expect(e.viajes.llamadas[0]!.url).toBe('/flights/v1/bookings?limit=50');
  });

  it('el checkIn de la lista solo cuesta llamadas si se pide, y una por viaje', async () => {
    await consultar(e.app.servidor, Q_MIS_VIAJES(), conToken(TOKEN_A));
    expect(e.viajes.contar()).toBe(1);

    e.viajes.reiniciar();
    const r = await consultar(
      e.app.servidor,
      '{ myTrips { nodes { bookingId checkIn { state } passengers { firstName } } } }',
      conToken(TOKEN_A),
    );
    expect(r.body.errors).toBeUndefined();
    expect(e.viajes.contar('list')).toBe(1);
    // checkIn y passengers del mismo viaje comparten el detalle
    expect(e.viajes.contar('detail')).toBe(3);
  });

  it('las llamadas de las lecturas autenticadas cuentan contra el tope por consulta', async () => {
    const corta = await crearApp({
      core: e.core,
      configuracion: { restUrl: e.viajes.url, maxLlamadasPorConsulta: 2 },
    });
    try {
      const r = await consultar(
        corta.servidor,
        '{ myTrips { nodes { bookingId checkIn { state } } } }',
        conToken(TOKEN_A),
      );
      const codigos = r.body.errors!.map((x) => x.extensions.code);
      expect(codigos).toContain('QUERY_TOO_EXPENSIVE');
      expect(e.viajes.contar()).toBe(2);
    } finally {
      await corta.cerrar();
    }
  });

  it('TripPassenger solo publica id, tipo y nombre: nada de documento, nacimiento ni contacto', async () => {
    const r = await consultar(
      e.app.servidor,
      '{ __type(name: "TripPassenger") { fields { name } } }',
      { ruta: RUTA_MOVIL },
    );
    const campos = (r.body.data!.__type.fields as { name: string }[]).map((c) => c.name).sort();
    expect(campos).toEqual(['firstName', 'lastName', 'passengerId', 'passengerType']);
  });

  it('el esquema web no tiene las lecturas autenticadas ni lee el token', async () => {
    const r = await consultar(e.app.servidor, Q_MIS_VIAJES(), {
      headers: { authorization: TOKEN_A },
    });
    expect(r.status).toBe(400);
    expect(errorDe(r).extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect(e.viajes.contar()).toBe(0);
  });
});

describe('lecturas autenticadas: nada sensible en logs, errores ni métricas', () => {
  let e: Entorno;
  // Su propio app y ningún otro mientras corre: el logger de Nest es global
  beforeAll(async () => {
    e = await crearEntorno('grpc');
  });
  afterAll(() => e.cerrar());

  it('el Authorization, el PNR y el barcode nunca salen en logs ni en errores', async () => {
    await consultar(e.app.servidor, Q_PASES(RESERVA_A1), conToken(TOKEN_A));
    await consultar(e.app.servidor, Q_VIAJE(RESERVA_A1), conToken(TOKEN_A));
    e.viajes.fallar('detail', { status: 500, code: 'INTERNAL_ERROR', detail: TOKEN_A });
    const conError = await consultar(e.app.servidor, Q_VIAJE(RESERVA_A2), conToken(TOKEN_A));
    const invalido = await consultar(e.app.servidor, Q_VIAJE('mal'), conToken(TOKEN_A));

    const logs = e.app.logs.join('\n');
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).toMatch(/"msg":"acceso"/);
    for (const secreto of [
      'token-usuario-a',
      'firma-secreta',
      'Bearer',
      'K7M2QX',
      BARCODE_A1,
      '0451331201527',
    ]) {
      expect(logs).not.toContain(secreto);
      expect(JSON.stringify(conError.body)).not.toContain(secreto);
      expect(JSON.stringify(invalido.body)).not.toContain(secreto);
    }
    const metricas = (await pedirUrl(`${e.app.urlMetricas}/metrics`)).texto;
    for (const secreto of ['token-usuario-a', 'K7M2QX', RESERVA_A1]) {
      expect(metricas).not.toContain(secreto);
    }
    // Las tres operaciones son valores cerrados de las métricas
    expect(metricas).toMatch(/graphql_root_fields_total\{field="boardingPasses"\}/);
    expect(metricas).toMatch(
      /http_client_request_duration_seconds_count\{upstream="core",method="GetBoardingPasses",status="200"\}/,
    );
  });
});

describe('lecturas autenticadas: spans sin datos del usuario', () => {
  const recolector = new RecolectorOtlp();
  let e: Entorno;
  beforeAll(async () => {
    await recolector.iniciar();
    e = await crearEntorno('grpc', { otlp: recolector.url });
  });
  afterAll(async () => {
    await e.cerrar();
    await recolector.detener();
  });

  it('ni el token, ni el PNR, ni el barcode, ni el bookingId llegan a un span', async () => {
    const r = await consultar(e.app.servidor, Q_PASES(RESERVA_A1), conToken(TOKEN_A));
    expect(r.body.errors).toBeUndefined();
    // SERVER, INTERNAL y dos CLIENT (pases y detalle)
    const spans = await recolector.esperarTraza(r.headers['x-trace-id']!, 4);
    expect(spans.map((s) => s.nombre).sort()).toEqual([
      'GET /flights/v1/bookings/{bookingId}',
      'GET /flights/v1/bookings/{bookingId}/boarding-passes',
      'POST /graphql/mobile',
      'graphql query boardingPasses',
    ]);
    const crudo = recolector.cuerpos.join('\n');
    for (const secreto of [
      'token-usuario-a',
      'firma-secreta',
      'Bearer',
      'K7M2QX',
      BARCODE_A1,
      RESERVA_A1,
    ]) {
      expect(crudo).not.toContain(secreto);
    }
  });
});

describe('ventana de check-in con el reloj del BFF', () => {
  let e: Entorno;
  const reloj = new RelojDePrueba(Date.parse('2026-10-20T12:30:00.000Z') - 1);
  beforeAll(async () => {
    e = await crearEntorno('grpc', { sobrescribir: [{ proveedor: Reloj, valor: reloj }] });
  });
  afterAll(() => e.cerrar());

  const checkin = async () => {
    const r = await consultar(
      e.app.servidor,
      `{ trip(bookingId: "${RESERVA_A1}") { checkIn { state opensAt closesAt segments { flightNumber state } } } }`,
      conToken(TOKEN_A),
    );
    expect(r.body.errors).toBeUndefined();
    return r.body.data!.trip.checkIn;
  };

  it('NOT_YET_OPEN 1 ms antes de las 48 h, OPEN justo a las 48 h, CLOSED justo a los 60 min', async () => {
    expect((await checkin()).state).toBe('NOT_YET_OPEN');

    reloj.avanzar(1); // 2026-10-20T12:30:00.000Z: 48 h antes de la salida
    const abierta = await checkin();
    expect(abierta).toMatchObject({
      state: 'OPEN',
      opensAt: '2026-10-20T12:30:00.000Z',
      closesAt: '2026-10-22T11:30:00.000Z',
    });
    expect(abierta.segments).toEqual([
      { flightNumber: 'AV1500', state: 'OPEN' },
      { flightNumber: 'AV1501', state: 'NOT_YET_OPEN' },
    ]);

    reloj.avanzar(
      Date.parse('2026-10-22T11:30:00.000Z') - Date.parse('2026-10-20T12:30:00.000Z') - 1,
    );
    expect((await checkin()).segments[0].state).toBe('OPEN');
    reloj.avanzar(1); // 60 min antes de la salida
    const cerrada = await checkin();
    expect(cerrada.segments[0].state).toBe('CLOSED');
    // El resumen pasa a la vuelta, que todavía no abre
    expect(cerrada.state).toBe('NOT_YET_OPEN');
  });

  it('un vuelo cancelado (si el core lo dice) está CLOSED aunque la hora esté dentro', async () => {
    e.viajes.modificar(RESERVA_A1, (r) => {
      const itinerarios = r.detalle.itineraries as { segments: Record<string, unknown>[] }[];
      itinerarios[1]!.segments[0]!.status = 'CANCELLED';
    });
    reloj.avanzar(2 * 86_400_000);
    const r = await checkin();
    expect(r.segments[1]).toEqual({ flightNumber: 'AV1501', state: 'CLOSED' });
  });
});

describe('arranque de las lecturas autenticadas', () => {
  it('con CORE_TRANSPORT=grpc y sin CORE_REST_URL el BFF no arranca', () => {
    expect(() => validarEntorno({ NODE_ENV: 'production', CORE_TRANSPORT: 'grpc' })).toThrow(
      /CORE_REST_URL/,
    );
  });

  it('con CORE_TRANSPORT=grpc, CORE_REST_URL y solo la superficie web, no hace falta', () => {
    expect(
      validarEntorno({ NODE_ENV: 'production', CORE_TRANSPORT: 'grpc', BFF_SURFACES: 'web' })
        .restUrl,
    ).toBeUndefined();
  });
});
