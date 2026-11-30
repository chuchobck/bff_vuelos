import request from 'supertest';
import { Superficie, TransporteNucleo } from '../src/config/entorno';
import { RUTAS_SUPERFICIE } from '../src/graphql/superficies';
import { CoreFalso, crearCoreFalso } from './utils/core-falso';
import { AppDePrueba, crearApp } from './utils/crear-app';
import { consultar, ENTRADA_BUSQUEDA, HUELLA, Q_ESTADO, Q_SOLO_OFFER_ID } from './utils/graphql';
import { pedirUrl } from './utils/http';

const GENERADO = /^corr-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TRANSPORTES: TransporteNucleo[] = ['grpc', 'rest'];
const SUPERFICIES: Superficie[] = ['web', 'mobile'];
const CASOS = TRANSPORTES.flatMap((t) => SUPERFICIES.map((s) => [t, s] as const));

/** La búsqueda de cada superficie que más llamadas cuesta: en la web, con el mapa de cada segmento. */
const BUSQUEDA_CON_TODO: Record<Superficie, string> = {
  web: `{ searchFlights(input: ${ENTRADA_BUSQUEDA}) { offers { itineraries { segments { seatMap { segmentId } } } } } }`,
  mobile: Q_SOLO_OFFER_ID,
};

describe.each(CASOS)('X-Correlation-Id (core por %s, superficie %s)', (transporte, superficie) => {
  const ruta = RUTAS_SUPERFICIE[superficie];
  let core: CoreFalso;
  let app: AppDePrueba;

  beforeAll(async () => {
    core = await crearCoreFalso(transporte);
    // Su propio app: esta suite lee app.logs (el logger de Nest es global)
    app = await crearApp({ core });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
  });
  beforeEach(() => {
    core.reiniciar();
    app.logs.length = 0;
  });

  it('el core recibe el mismo id que mandó el cliente, y la respuesta lo devuelve', async () => {
    const r = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-correlation-id': 'corr-del-cliente:01.a_b' },
    });

    expect(r.body.errors).toBeUndefined();
    expect(r.headers['x-correlation-id']).toBe('corr-del-cliente:01.a_b');
    expect(core.llamadas).toHaveLength(1);
    expect(core.llamadas[0]!.correlationId).toBe('corr-del-cliente:01.a_b');
  });

  it('sin id del cliente, el core recibe uno generado y la respuesta devuelve ese mismo', async () => {
    const r = await consultar(app.servidor, Q_ESTADO, { ruta });

    expect(r.headers['x-correlation-id']).toMatch(GENERADO);
    expect(core.llamadas[0]!.correlationId).toBe(r.headers['x-correlation-id']);
  });

  it('un id inválido no llega al core: va uno generado', async () => {
    const r = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-correlation-id': 'corr con espacios' },
    });

    expect(r.status).toBe(200);
    expect(r.headers['x-correlation-id']).toMatch(GENERADO);
    expect(core.llamadas[0]!.correlationId).toBe(r.headers['x-correlation-id']);
  });

  it('todas las llamadas al core de una consulta llevan el mismo id', async () => {
    const r = await consultar(app.servidor, BUSQUEDA_CON_TODO[superficie], {
      ruta,
      headers: { 'x-correlation-id': 'corr-una-consulta' },
    });

    expect(r.body.errors).toBeUndefined();
    expect(core.llamadas.length).toBeGreaterThan(superficie === 'web' ? 1 : 0);
    expect(new Set(core.llamadas.map((l) => l.correlationId))).toEqual(
      new Set(['corr-una-consulta']),
    );
    expect(core.llamadas.every((l) => l.huella === undefined || l.huella === HUELLA)).toBe(true);
  });

  it('requestId y correlationId no se confunden: cada uno viaja por su cabecera', async () => {
    const r = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-request-id': 'request-propio-0001', 'x-correlation-id': 'corr-propio-0001' },
    });

    expect(r.headers['x-request-id']).toBe('request-propio-0001');
    expect(r.headers['x-correlation-id']).toBe('corr-propio-0001');
    expect(core.llamadas[0]).toMatchObject({
      requestId: 'request-propio-0001',
      correlationId: 'corr-propio-0001',
    });

    // Sin request id del cliente, el BFF genera el suyo: nunca toma el de correlación
    core.reiniciar();
    const solo = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-correlation-id': 'corr-solo-este-0001' },
    });
    expect(solo.headers['x-request-id']).not.toBe('corr-solo-este-0001');
    expect(core.llamadas[0]!.requestId).toBe(solo.headers['x-request-id']);
    expect(core.llamadas[0]!.correlationId).toBe('corr-solo-este-0001');
  });

  it('un error del core llega con extensions.correlationId, sin quitar lo demás', async () => {
    core.responder('status', {
      tipo: 'error',
      status: 404,
      code: 'FLIGHT_NOT_FOUND',
      detail: 'Flight not found',
    });
    const r = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-correlation-id': 'corr-error-404' },
    });

    expect(r.body.errors![0].extensions).toEqual({
      code: 'NOT_FOUND',
      problemCode: 'FLIGHT_NOT_FOUND',
      status: 404,
      requestId: r.headers['x-request-id'],
      correlationId: 'corr-error-404',
    });
  });

  it('un error que se rechaza antes de Apollo (un lote) también lleva correlationId', async () => {
    const r = await request(app.servidor)
      .post(ruta)
      .set({ 'content-type': 'application/json', 'x-correlation-id': 'corr-lote-0001' })
      .send([{ query: Q_ESTADO }, { query: Q_ESTADO }]);

    expect(r.status).toBe(400);
    expect(r.headers['x-correlation-id']).toBe('corr-lote-0001');
    expect(r.body.errors[0].extensions).toMatchObject({
      code: 'BAD_USER_INPUT',
      requestId: r.headers['x-request-id'],
      correlationId: 'corr-lote-0001',
    });
    expect(core.llamadas).toHaveLength(0);
  });

  it('el log de la petición lleva correlationId (también el log de un error del core)', async () => {
    core.responder('status', { tipo: 'error', status: 500, code: 'INTERNAL_ERROR' });
    const r = await consultar(app.servidor, Q_ESTADO, {
      ruta,
      headers: { 'x-correlation-id': 'corr-para-el-log' },
    });

    const deLaPeticion = app.registros().filter((l) => l.requestId === r.headers['x-request-id']);
    const acceso = deLaPeticion.find((l) => l.msg === 'acceso');
    const error = deLaPeticion.find((l) => l.context === 'Errores');
    expect(acceso).toMatchObject({ correlationId: 'corr-para-el-log', ruta });
    expect(error).toMatchObject({ context: 'Errores', correlationId: 'corr-para-el-log' });
    expect(deLaPeticion.every((l) => l.correlationId === 'corr-para-el-log')).toBe(true);
  });

  it('cabecera repetida: vale el primer valor', async () => {
    const { cabeceras, texto } = await pedirUrl(`${direccion(app)}${ruta}`, {
      metodo: 'POST',
      cabeceras: {
        'content-type': 'application/json',
        'x-correlation-id': ['corr-primero', 'corr-segundo'],
      },
      cuerpo: JSON.stringify({ query: Q_ESTADO }),
    });

    expect(JSON.parse(texto).errors).toBeUndefined();
    expect(cabeceras['x-correlation-id']).toBe('corr-primero');
    expect(core.llamadas[0]!.correlationId).toBe('corr-primero');
  });
});

describe('X-Correlation-Id fuera de GraphQL', () => {
  let core: CoreFalso;
  let app: AppDePrueba;
  beforeAll(async () => {
    core = await crearCoreFalso('grpc');
    app = await crearApp({ core });
  });
  afterAll(async () => {
    await app.cerrar();
    await core.detener();
  });

  it('/health y una ruta desconocida también lo devuelven (como el request id)', async () => {
    const salud = await request(app.servidor).get('/health').set('x-correlation-id', 'corr-salud');
    expect(salud.headers['x-correlation-id']).toBe('corr-salud');
    const nada = await request(app.servidor).get('/no-existe');
    expect(nada.status).toBe(404);
    expect(nada.headers['x-correlation-id']).toMatch(GENERADO);
  });

  it('nunca rechaza la petición: con cualquier valor responde igual', async () => {
    for (const valor of ['', ' ', 'x'.repeat(500), 'a\tb', '"; DROP']) {
      const r = await request(app.servidor)
        .post('/graphql')
        .set({ 'content-type': 'application/json', 'x-correlation-id': valor })
        .send({ query: '{ __typename }' });
      expect({ valor, status: r.status }).toEqual({ valor, status: 200 });
      expect(r.headers['x-correlation-id']).toMatch(GENERADO);
    }
  });
});

function direccion(app: AppDePrueba): string {
  const { port } = app.servidor.address() as { port: number };
  return `http://127.0.0.1:${port}`;
}
