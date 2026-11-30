import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { ReservaFalsa, reservas, TOKEN_A, TOKEN_B, TOKEN_SIN_ALCANCE } from '../fixtures/viajes';

export type OperacionViajes = 'list' | 'detail' | 'passes';

/** Una respuesta impuesta por la prueba a una operación (la siguiente vez y las demás). */
export type FalloViajes = {
  status: number;
  code: string;
  detail?: string;
  retryAfter?: number;
  /** Cuerpo que no es JSON (un proxy). */
  html?: boolean;
};

export interface LlamadaViajes {
  operacion: OperacionViajes;
  autorizacion?: string;
  requestId?: string;
  correlationId?: string;
  /** La ruta con su query. */
  url: string;
}

export interface CoreViajesFalso {
  readonly llamadas: LlamadaViajes[];
  /** Base para CORE_REST_URL si se usa solo (con CORE_TRANSPORT=grpc). */
  readonly url: string;
  /** Para montarlo dentro del core falso REST: true si la ruta es suya y la atendió. */
  manejar(req: IncomingMessage, res: ServerResponse, url: URL): boolean;
  fallar(operacion: OperacionViajes, fallo: FalloViajes): void;
  /** Cambia una reserva de los datos (por ejemplo, el estado de un vuelo). */
  modificar(bookingId: string, cambio: (r: ReservaFalsa) => void): void;
  contar(operacion?: OperacionViajes): number;
  reiniciar(): void;
  detener(): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USUARIOS: Record<string, 'A' | 'B'> = { [TOKEN_A]: 'A', [TOKEN_B]: 'B' };

/**
 * El core REST para las lecturas autenticadas, con las reglas del core real: el token decide el
 * usuario (401 sin uno conocido, 403 sin scope), solo se ven sus reservas, una ajena es 404 y un
 * bookingId que no es uuid es 400. Para comprobar que el BFF no filtra propiedad, el 404 de una
 * reserva AJENA trae otro código y otro texto que el de una inexistente: el BFF debe igualarlos.
 * Pagina como el core: `limit` y un cursor opaco (`nextCursor`).
 */
export async function crearCoreViajesFalso(): Promise<CoreViajesFalso> {
  let datos = reservas();
  const llamadas: LlamadaViajes[] = [];
  const fallos = new Map<OperacionViajes, FalloViajes>();

  const enviar = (res: ServerResponse, status: number, cuerpo: unknown, extra = {}) => {
    res.writeHead(status, {
      'Content-Type': status < 400 ? 'application/json' : 'application/problem+json',
      'Cache-Control': 'no-store',
      ...extra,
    });
    res.end(JSON.stringify(cuerpo));
  };
  const problema = (res: ServerResponse, status: number, code: string, detail: string) =>
    enviar(res, status, { type: 'about:blank', title: `Error ${status}`, status, code, detail });

  const manejar = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    const ruta = url.pathname;
    const detalle = /^\/flights\/v1\/bookings\/([^/]+)$/.exec(ruta);
    const pases = /^\/flights\/v1\/bookings\/([^/]+)\/boarding-passes$/.exec(ruta);
    let operacion: OperacionViajes;
    if (ruta === '/flights/v1/bookings') operacion = 'list';
    else if (detalle) operacion = 'detail';
    else if (pases) operacion = 'passes';
    else return false;
    if (req.method !== 'GET') return false;

    const autorizacion = req.headers.authorization;
    llamadas.push({
      operacion,
      autorizacion,
      requestId: req.headers['x-request-id'] as string | undefined,
      correlationId: req.headers['x-correlation-id'] as string | undefined,
      url: `${url.pathname}${url.search}`,
    });

    const fallo = fallos.get(operacion);
    if (fallo) {
      if (fallo.html) {
        res.writeHead(fallo.status, { 'Content-Type': 'text/html' });
        res.end('<html>Bad Gateway</html>');
      } else {
        enviar(
          res,
          fallo.status,
          {
            type: 'about:blank',
            title: 'x',
            status: fallo.status,
            code: fallo.code,
            ...(fallo.detail === undefined ? {} : { detail: fallo.detail }),
          },
          fallo.retryAfter === undefined ? {} : { 'Retry-After': String(fallo.retryAfter) },
        );
      }
      return true;
    }

    if (autorizacion === TOKEN_SIN_ALCANCE) {
      problema(res, 403, 'FORBIDDEN', 'Missing scope flights:read');
      return true;
    }
    const usuario = autorizacion ? USUARIOS[autorizacion] : undefined;
    if (!usuario) {
      problema(res, 401, 'UNAUTHENTICATED', 'Invalid or expired token');
      return true;
    }

    if (operacion === 'list') {
      const limite = Number(url.searchParams.get('limit') ?? '10');
      const pnr = url.searchParams.get('pnr');
      const cursor = url.searchParams.get('cursor');
      const propias = datos.filter(
        (r) => r.propietario === usuario && (pnr === null || r.resumen.pnr === pnr),
      );
      const desde = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : 0;
      const items = propias.slice(desde, desde + limite).map((r) => r.resumen);
      const hay = desde + limite < propias.length;
      enviar(res, 200, {
        items,
        ...(hay ? { nextCursor: Buffer.from(String(desde + limite)).toString('base64url') } : {}),
      });
      return true;
    }

    const id = decodeURIComponent((detalle ?? pases)![1]!);
    if (!UUID.test(id)) {
      problema(res, 400, 'VALIDATION_FAILED', 'bookingId must be a UUID');
      return true;
    }
    const reserva = datos.find((r) => r.detalle.bookingId === id);
    if (!reserva) {
      problema(res, 404, 'BOOKING_NOT_FOUND', `Booking ${id} does not exist`);
      return true;
    }
    if (reserva.propietario !== usuario) {
      // Un core "con fuga": distingue lo ajeno de lo inexistente. El BFF no debe dejarlo ver
      problema(res, 404, 'BOOKING_OF_ANOTHER_USER', `Booking ${id} belongs to another customer`);
      return true;
    }
    enviar(
      res,
      200,
      operacion === 'detail' ? reserva.detalle : { bookingId: id, boardingPasses: reserva.pases },
    );
    return true;
  };

  const servidor: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://core.viajes');
    req.resume();
    req.on('end', () => {
      if (!manejar(req, res, url)) problema(res, 404, 'NOT_FOUND', 'No route');
    });
  });
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
  const puerto = (servidor.address() as AddressInfo).port;

  return {
    llamadas,
    url: `http://127.0.0.1:${puerto}`,
    manejar,
    fallar: (operacion, fallo) => void fallos.set(operacion, fallo),
    modificar: (bookingId, cambio) => {
      const r = datos.find((x) => x.detalle.bookingId === bookingId);
      if (r) cambio(r);
    },
    contar: (operacion) =>
      operacion ? llamadas.filter((l) => l.operacion === operacion).length : llamadas.length,
    reiniciar: () => {
      llamadas.length = 0;
      fallos.clear();
      datos = reservas();
    },
    detener: () =>
      new Promise<void>((listo) => {
        servidor.closeAllConnections();
        servidor.close(() => listo());
      }),
  };
}
