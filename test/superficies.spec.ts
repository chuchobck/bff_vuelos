import request from 'supertest';
import { Reloj } from '../src/common/reloj';
import { Superficie, TransporteNucleo, validarEntorno } from '../src/config/entorno';
import { MENSAJE_INTERNO } from '../src/graphql/errores-graphql';
import { NUCLEO_VUELOS, NucleoVuelos } from '../src/nucleo/nucleo-vuelos';
import { OFFER_ID, SEGMENT_ID_1 } from './fixtures/core';
import { CoreFalso, crearCoreFalso } from './utils/core-falso';
import { AppDePrueba, crearApp } from './utils/crear-app';
import {
  consultar,
  ENTRADA_BUSQUEDA,
  HUELLA,
  Q_BUSQUEDA_COMPLETA,
  Q_ESTADO,
  Q_MAPA,
  Q_SOLO_OFFER_ID,
  Respuesta,
  RUTA_MOVIL,
} from './utils/graphql';
import { pedirUrl, series } from './utils/http';
import { RecolectorOtlp } from './utils/recolector-otlp';
import { RelojDePrueba } from './utils/reloj-de-prueba';

const TRANSPORTES: TransporteNucleo[] = ['grpc', 'rest'];
const movil = { ruta: RUTA_MOVIL };
const CAMPOS_RAIZ = '{ __schema { queryType { fields { name } } } }';
/** Los campos raíz del esquema móvil: las lecturas públicas sin seatMap y las autenticadas de F3b. */
const CAMPOS_RAIZ_MOVIL = ['boardingPasses', 'flightStatus', 'myTrips', 'searchFlights', 'trip'];
const camposRaiz = (r: Respuesta) =>
  (r.body.data?.__schema.queryType.fields as { name: string }[]).map((c) => c.name).sort();

describe.each(TRANSPORTES)('superficie móvil POST /graphql/mobile (core por %s)', (transporte) => {
  let core: CoreFalso;
  let app: AppDePrueba;

  beforeAll(async () => {
    core = await crearCoreFalso(transporte);
    app = await crearApp({ core });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
  });
  beforeEach(() => core.reiniciar());

  it('searchFlights devuelve exactamente lo mismo que la web (la forma del dominio)', async () => {
    const web = await consultar(app.servidor, Q_BUSQUEDA_COMPLETA);
    const enMovil = await consultar(app.servidor, Q_BUSQUEDA_COMPLETA, movil);

    expect(enMovil.status).toBe(200);
    expect(enMovil.body.errors).toBeUndefined();
    expect(enMovil.body.data).toEqual(web.body.data);
    const dominio = await app.app.get<NucleoVuelos>(NUCLEO_VUELOS).buscarVuelos(
      {
        itineraries: [{ origin: 'UIO', destination: 'GYE', departureDate: '2026-10-22' }],
        passengers: { adults: 1 },
      },
      { requestId: 'prueba-dominio-01', correlationId: 'corr-dominio-01', huella: HUELLA },
    );
    expect(enMovil.body.data!.searchFlights).toEqual(dominio);
    expect(enMovil.body.data!.searchFlights.offers[0].offerId).toBe(OFFER_ID);
    expect(enMovil.body.data!.searchFlights.offers[0].grandTotal.total).toBe('73.92');
    // Una búsqueda por petición (la web, la móvil y la del dominio) y ningún mapa
    expect(core.contar('search')).toBe(3);
    expect(core.contar('seatMap')).toBe(0);
  });

  it('flightStatus devuelve lo mismo que la web y que el adaptador del core (el dominio)', async () => {
    const web = await consultar(app.servidor, Q_ESTADO);
    const enMovil = await consultar(app.servidor, Q_ESTADO, movil);
    const dominio = await app.app
      .get<NucleoVuelos>(NUCLEO_VUELOS)
      .estadoVuelo('AV1500', '2026-10-22', {
        requestId: 'prueba-dominio-01',
        correlationId: 'corr-dominio-01',
      });

    expect(enMovil.body.errors).toBeUndefined();
    expect(enMovil.body.data).toEqual(web.body.data);
    expect(enMovil.body.data!.flightStatus).toEqual(dominio);
  });

  it('el esquema móvil no tiene seatMap (sí las lecturas de F3b); el web sigue con los tres', async () => {
    expect(camposRaiz(await consultar(app.servidor, CAMPOS_RAIZ, movil))).toEqual(
      CAMPOS_RAIZ_MOVIL,
    );
    expect(camposRaiz(await consultar(app.servidor, CAMPOS_RAIZ))).toEqual([
      'flightStatus',
      'searchFlights',
      'seatMap',
    ]);
  });

  it('seatMap no existe en la móvil: ni en la raíz ni en FlightSegment, y no llama al core', async () => {
    const raiz = await consultar(app.servidor, Q_MAPA(), movil);
    const segmento = await consultar(
      app.servidor,
      `{ searchFlights(input: ${ENTRADA_BUSQUEDA}) { offers { itineraries { segments { seatMap { segmentId } } } } } }`,
      movil,
    );

    for (const r of [raiz, segmento]) {
      expect(r.status).toBe(400);
      expect(r.body.errors![0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
      expect(r.body.errors![0].message).toContain('seatMap');
    }
    expect(core.llamadas).toHaveLength(0);
  });

  it('searchFlights exige la huella también en la móvil, y la huella y el request id llegan al core', async () => {
    const sinHuella = await consultar(app.servidor, Q_SOLO_OFFER_ID, { ...movil, sinHuella: true });
    expect(sinHuella.body.errors![0].extensions.code).toBe('BAD_USER_INPUT');
    expect(core.llamadas).toHaveLength(0);

    const r = await consultar(app.servidor, Q_SOLO_OFFER_ID, {
      ...movil,
      headers: { 'x-request-id': 'movil-request-0001' },
    });
    expect(r.headers['x-request-id']).toBe('movil-request-0001');
    expect(core.llamadas).toHaveLength(1);
    expect(core.llamadas[0]).toMatchObject({ requestId: 'movil-request-0001', huella: HUELLA });
  });

  it('un error del core sale con la misma forma que en la web', async () => {
    const error = { tipo: 'error' as const, status: 404, code: 'FLIGHT_NOT_FOUND', detail: 'No' };
    core.responder('status', error);
    const web = await consultar(app.servidor, Q_ESTADO);
    core.responder('status', error);
    const enMovil = await consultar(app.servidor, Q_ESTADO, movil);

    // Los dos ids son de cada petición; lo demás tiene que ser igual
    const sinIds = (r: Respuesta) =>
      r.body.errors!.map(
        ({ extensions: { requestId: _id, correlationId: _correlacion, ...resto }, ...e }) => ({
          ...e,
          extensions: resto,
        }),
      );
    expect(enMovil.body.errors![0].extensions).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(enMovil.body.errors![0].extensions.requestId).toBe(enMovil.headers['x-request-id']);
    expect(enMovil.body.errors![0].extensions.correlationId).toBe(
      enMovil.headers['x-correlation-id'],
    );
    expect(sinIds(enMovil)).toEqual(sinIds(web));
  });
});

describe('BFF_SURFACES', () => {
  let core: CoreFalso;
  beforeAll(async () => {
    core = await crearCoreFalso('grpc');
  });
  afterAll(() => core.detener());

  const BASE = { NODE_ENV: 'test', CORE_TRANSPORT: 'grpc', CORE_REST_URL: 'http://127.0.0.1:9' };

  describe('valores', () => {
    it('sin la variable valen las dos', () => {
      expect(validarEntorno(BASE).superficies).toEqual(['web', 'mobile']);
    });

    it.each([
      ['web', ['web']],
      ['mobile', ['mobile']],
      ['web,mobile', ['web', 'mobile']],
      ['mobile,web', ['web', 'mobile']],
      [' web , mobile ', ['web', 'mobile']],
      ['mobile,mobile', ['mobile']],
    ])('"%s" son %j', (valor, superficies) => {
      expect(validarEntorno({ ...BASE, BFF_SURFACES: valor }).superficies).toEqual(superficies);
    });

    it.each(['', ' ', 'web,', ',mobile', 'WEB', 'desktop', 'web;mobile', 'web,valor-secreto'])(
      '"%s" no arranca y el mensaje nombra la variable, no el valor',
      (valor) => {
        let mensaje = '';
        try {
          validarEntorno({ ...BASE, BFF_SURFACES: valor });
        } catch (error) {
          mensaje = (error as Error).message;
        }
        expect(mensaje).toContain('BFF_SURFACES');
        expect(mensaje).not.toContain('valor-secreto');
        expect(mensaje).not.toContain('desktop');
        expect(mensaje).not.toContain('WEB');
      },
    );
  });

  describe.each<[string, Superficie[]]>([
    ['web,mobile', ['web', 'mobile']],
    ['web', ['web']],
    ['mobile', ['mobile']],
    ['mobile,web', ['web', 'mobile']],
  ])('BFF_SURFACES=%s', (valor, encendidas) => {
    let app: AppDePrueba;
    beforeAll(async () => {
      const { superficies } = validarEntorno({ ...BASE, BFF_SURFACES: valor });
      expect(superficies).toEqual(encendidas);
      app = await crearApp({ core, configuracion: { superficies } });
    });
    afterAll(() => app.cerrar());

    const web = encendidas.includes('web');
    const enMovil = encendidas.includes('mobile');

    it(`/graphql ${web ? 'responde con el esquema web' : 'es 404'}`, async () => {
      const r = await consultar(app.servidor, CAMPOS_RAIZ);
      expect(r.status).toBe(web ? 200 : 404);
      if (web) expect(camposRaiz(r)).toContain('seatMap');
    });

    it(`/graphql/mobile ${enMovil ? 'responde con el esquema móvil' : 'es 404 (no lo atiende la web)'}`, async () => {
      for (const ruta of [RUTA_MOVIL, '/graphql/MOBILE', '/graphql/mobile/']) {
        const r = await consultar(app.servidor, CAMPOS_RAIZ, { ruta });
        expect({ ruta, status: r.status }).toEqual({ ruta, status: enMovil ? 200 : 404 });
        if (enMovil) expect(camposRaiz(r)).toEqual(CAMPOS_RAIZ_MOVIL);
        else expect(JSON.stringify(r.body)).not.toContain('__schema');
      }
    });

    it('una superficie apagada no llama al core ni cuenta en sus límites', async () => {
      core.reiniciar();
      if (!web) expect((await consultar(app.servidor, Q_ESTADO)).status).toBe(404);
      if (!enMovil) expect((await consultar(app.servidor, Q_ESTADO, movil)).status).toBe(404);
      const llamadas = (web ? 1 : 0) + (enMovil ? 1 : 0);
      if (web) await consultar(app.servidor, Q_ESTADO);
      if (enMovil) await consultar(app.servidor, Q_ESTADO, movil);
      expect(core.contar('status')).toBe(llamadas);
    });
  });
});

describe('límites independientes por superficie', () => {
  let core: CoreFalso;
  let reloj: RelojDePrueba;
  let app: AppDePrueba;
  let contadorIp = 0;
  const nuevaIp = () => `198.51.100.${++contadorIp}`;
  const desde = (ip: string, ruta?: string) => ({ ruta, headers: { 'x-forwarded-for': ip } });

  beforeAll(async () => {
    core = await crearCoreFalso('grpc');
    reloj = new RelojDePrueba();
    app = await crearApp({
      core,
      configuracion: { trustProxy: 1 },
      sobrescribir: [{ proveedor: Reloj, valor: reloj }],
    });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
  });

  const repetir = async (veces: number, hacer: () => Promise<Respuesta>) => {
    const respuestas: Respuesta[] = [];
    for (let i = 0; i < veces; i++) respuestas.push(await hacer());
    return respuestas;
  };

  it('la móvil tiene su propio tope de searchFlights: la 21 es TOO_MANY_REQUESTS', async () => {
    const ip = nuevaIp();
    const buenas = await repetir(20, () =>
      consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL)),
    );
    expect(buenas.every((r) => r.status === 200 && !r.body.errors)).toBe(true);

    const r = await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL));
    expect(r.status).toBe(429);
    expect(r.body.errors![0].extensions).toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429 });
  });

  it('agotar searchFlights en la web no frena a la móvil (misma IP), ni al revés', async () => {
    const ip = nuevaIp();
    await repetir(20, () => consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip)));
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip))).status).toBe(429);
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL))).status).toBe(
      200,
    );

    const otra = nuevaIp();
    await repetir(20, () => consultar(app.servidor, Q_SOLO_OFFER_ID, desde(otra, RUTA_MOVIL)));
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(otra, RUTA_MOVIL))).status).toBe(
      429,
    );
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(otra))).status).toBe(200);
  });

  it('agotar el límite global en la móvil no frena a la web (misma IP), ni al revés', async () => {
    const ip = nuevaIp();
    await repetir(100, () => consultar(app.servidor, '{ __typename }', desde(ip, RUTA_MOVIL)));
    const rechazada = await consultar(app.servidor, '{ __typename }', desde(ip, RUTA_MOVIL));
    expect(rechazada.status).toBe(429);
    expect((await consultar(app.servidor, '{ __typename }', desde(ip))).status).toBe(200);

    const otra = nuevaIp();
    await repetir(100, () => consultar(app.servidor, '{ __typename }', desde(otra)));
    expect((await consultar(app.servidor, '{ __typename }', desde(otra))).status).toBe(429);
    expect((await consultar(app.servidor, '{ __typename }', desde(otra, RUTA_MOVIL))).status).toBe(
      200,
    );
  });

  it('pasada la ventana, el reloj libera también el cupo de la móvil', async () => {
    const ip = nuevaIp();
    await repetir(20, () => consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL)));
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL))).status).toBe(
      429,
    );
    reloj.avanzar(60_000);
    expect((await consultar(app.servidor, Q_SOLO_OFFER_ID, desde(ip, RUTA_MOVIL))).status).toBe(
      200,
    );
  });
});

describe('protecciones de /graphql/mobile en production', () => {
  let core: CoreFalso;
  let app: AppDePrueba;

  beforeAll(async () => {
    core = await crearCoreFalso('grpc');
    app = await crearApp({
      core,
      configuracion: validarEntorno({
        NODE_ENV: 'production',
        CORE_TRANSPORT: 'grpc',
        CORE_GRPC_URL: core.configuracion().grpcUrl,
        CORE_REST_URL: 'http://127.0.0.1:9',
      }),
    });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
  });
  beforeEach(() => core.reiniciar());

  it('la introspección está apagada', async () => {
    for (const consulta of [CAMPOS_RAIZ, '{ __type(name: "Query") { name } }']) {
      const r = await consultar(app.servidor, consulta, movil);
      expect(r.body.data ?? null).toBeNull();
      expect(r.body.errors![0].message).toMatch(/introspection/i);
    }
  });

  it('no hay landing del sandbox', async () => {
    const landing = await request(app.servidor).get(RUTA_MOVIL).set('accept', 'text/html');
    expect(landing.headers['content-type'] ?? '').not.toContain('text/html');
    expect(landing.text).not.toMatch(/<html/i);
  });

  it('9 niveles es QUERY_TOO_DEEP y no llama al core', async () => {
    const r = await consultar(
      app.servidor,
      `{ searchFlights(input: ${ENTRADA_BUSQUEDA}) { offers { itineraries { segments { departure { a { b { c { d { e } } } } } } } } } }`,
      movil,
    );
    expect(r.status).toBe(400);
    const hondo = r.body.errors!.find((e) => e.extensions.code === 'QUERY_TOO_DEEP');
    expect(hondo?.extensions).toMatchObject({ problemCode: 'QUERY_TOO_DEEP', status: 400 });
    expect(core.llamadas).toHaveLength(0);
  });

  it('un lote de operaciones es BAD_USER_INPUT y no llama al core', async () => {
    const r = await request(app.servidor)
      .post(RUTA_MOVIL)
      .set({ 'content-type': 'application/json', 'x-device-fingerprint': HUELLA })
      .send([{ query: Q_ESTADO }, { query: Q_ESTADO }]);
    expect(r.status).toBe(400);
    expect(r.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      status: 400,
      requestId: r.headers['x-request-id'],
    });
    expect(core.llamadas).toHaveLength(0);
  });

  it('más de 100 kB es 413 con la forma de un error GraphQL', async () => {
    const r = await request(app.servidor)
      .post(RUTA_MOVIL)
      .set('content-type', 'application/json')
      .send(JSON.stringify({ query: '{ __typename }', relleno: 'x'.repeat(101 * 1024) }));
    expect(r.status).toBe(413);
    expect(r.body.errors[0].extensions).toMatchObject({ problemCode: 'PAYLOAD_TOO_LARGE' });
  });

  it('un GET sin cabecera de preflight lo frena la protección CSRF de Apollo', async () => {
    const r = await request(app.servidor).get(RUTA_MOVIL).query({ query: '{ __typename }' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/CSRF|preflight/i);
  });

  it('un error interno del core sale genérico, sin el detalle, igual que en la web', async () => {
    const error = {
      tipo: 'error' as const,
      status: 500,
      code: 'INTERNAL_ERROR',
      detail: 'detalle-interno-del-core',
    };
    core.responder('status', error);
    const web = await consultar(app.servidor, Q_ESTADO);
    core.responder('status', error);
    const r = await consultar(app.servidor, Q_ESTADO, movil);

    expect(r.body.errors![0].message).toBe(MENSAJE_INTERNO);
    expect(r.body.errors![0].extensions).toEqual({
      ...web.body.errors![0].extensions,
      requestId: r.headers['x-request-id'],
      correlationId: r.headers['x-correlation-id'],
    });
    expect(r.body.errors![0].extensions.code).toBe('INTERNAL_SERVER_ERROR');
    expect(JSON.stringify(r.body)).not.toContain('detalle-interno-del-core');
  });
});

describe('telemetría de la superficie móvil', () => {
  const SERVER = 2;
  const recolector = new RecolectorOtlp();
  let core: CoreFalso;
  let app: AppDePrueba;

  beforeAll(async () => {
    await recolector.iniciar();
    core = await crearCoreFalso('grpc');
    app = await crearApp({ core, otlp: recolector.url });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
    await recolector.detener();
  });
  beforeEach(() => {
    core.reiniciar();
    recolector.reiniciar();
  });

  it.each([
    RUTA_MOVIL,
    '/graphql/MOBILE',
    '/graphql/mobile/',
    '/graphql/mobile?x=dato-del-cliente',
  ])('el span SERVER de %s es "POST /graphql/mobile", nunca la ruta pedida', async (ruta) => {
    const r = await consultar(app.servidor, Q_ESTADO, { ruta });
    expect(r.status).toBe(200);

    const spans = await recolector.esperarTraza(r.headers['x-trace-id']!, 3);
    const servidor = spans.find((s) => s.tipo === SERVER)!;
    expect(servidor.nombre).toBe('POST /graphql/mobile');
    expect(servidor.atributos['http.route']).toBe('/graphql/mobile');
    expect(JSON.stringify(spans)).not.toContain('dato-del-cliente');
    expect(JSON.stringify(spans)).not.toContain('MOBILE');
  });

  it('el span de la web sigue siendo "POST /graphql"', async () => {
    const r = await consultar(app.servidor, Q_ESTADO);
    const spans = await recolector.esperarTraza(r.headers['x-trace-id']!, 3);
    expect(spans.find((s) => s.tipo === SERVER)!.nombre).toBe('POST /graphql');
  });

  it('graphql_requests_total y http_server_requests_total separan las superficies', async () => {
    const leer = async () => {
      const { texto } = await pedirUrl(`${app.urlMetricas}/metrics`);
      return {
        peticiones: series(texto, 'graphql_requests_total'),
        http: series(texto, 'http_server_requests_total'),
      };
    };
    const delta = (antes: Map<string, number>, despues: Map<string, number>, etiquetas: string) =>
      (despues.get(etiquetas) ?? 0) - (antes.get(etiquetas) ?? 0);

    const antes = await leer();
    await consultar(app.servidor, Q_ESTADO, movil);
    await consultar(app.servidor, Q_ESTADO, movil);
    await consultar(app.servidor, '{ nada }', movil);
    await request(app.servidor).post(RUTA_MOVIL).set('content-type', 'application/json').send('[]');
    await consultar(app.servidor, Q_ESTADO);
    const despues = await leer();

    const p = (s: string, o: string) => `{surface="${s}",outcome="${o}"}`;
    expect(delta(antes.peticiones, despues.peticiones, p('mobile', 'ok'))).toBe(2);
    // Una de validación (Apollo) y un lote (rechazado antes de Apollo)
    expect(delta(antes.peticiones, despues.peticiones, p('mobile', 'error'))).toBe(2);
    expect(delta(antes.peticiones, despues.peticiones, p('web', 'ok'))).toBe(1);
    expect(delta(antes.peticiones, despues.peticiones, p('web', 'error'))).toBe(0);
    expect(
      delta(antes.http, despues.http, '{method="POST",route="/graphql/mobile",status="200"}'),
    ).toBe(2);
    expect(delta(antes.http, despues.http, '{method="POST",route="/graphql",status="200"}')).toBe(
      1,
    );
    // Solo las dos superficies (y __other__ si algo raro llega): cardinalidad acotada
    for (const etiquetas of despues.peticiones.keys()) {
      expect(etiquetas).toMatch(/^\{surface="(web|mobile|__other__)",outcome="(ok|error)"\}$/);
    }
  });

  it('el log de acceso de la móvil lleva su ruta y nada del cliente', async () => {
    app.logs.length = 0;
    const r = await consultar(app.servidor, `query EstadoMovil ${Q_ESTADO}`, movil);
    const acceso = app
      .registros()
      .find((l) => l.msg === 'acceso' && l.requestId === r.headers['x-request-id']);
    expect(acceso).toMatchObject({ ruta: RUTA_MOVIL, op: 'EstadoMovil', llamadasAlNucleo: 1 });
    expect(JSON.stringify(acceso)).not.toContain(HUELLA);
  });

  it('el mapa de una oferta no se puede pedir desde la móvil ni con otro nombre', async () => {
    const r = await consultar(
      app.servidor,
      `{ mapa: seatMap(offerId: "${OFFER_ID}", segmentId: "${SEGMENT_ID_1}") { segmentId } }`,
      movil,
    );
    expect(r.status).toBe(400);
    expect(core.contar('seatMap')).toBe(0);
  });
});
