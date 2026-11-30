import { trace } from '@opentelemetry/api';
import { Request, Response } from 'express';
import { Configuracion } from '../config/entorno';
import { esHuellaValida } from '../common/huella';
import { NucleoVuelos } from '../nucleo/nucleo-vuelos';
import { NucleoViajes } from '../nucleo/viajes';
import { ClienteNucleo } from './cliente-nucleo';
import { ClienteViajes } from './cliente-viajes';
import { superficieDe } from './superficies';
import { observacionDe } from '../telemetria/observacion';
import { correlationIdDe, datosAccesoDe, requestIdDe } from './trazabilidad';

/**
 * El contexto de una petición GraphQL: se crea al llegar y no sobrevive a la respuesta. Nada
 * aquí se comparte entre peticiones (por eso el DataLoader también es de la petición).
 */
export interface ContextoGraphQL {
  req: Request;
  res: Response;
  requestId: string;
  /** X-Correlation-Id: el del cliente (o el gateway) si es válido; si no, `corr-<uuid>`. */
  correlationId: string;
  /**
   * La cabecera X-Device-Fingerprint tal como llegó: `undefined` si falta; `null` si hay y no
   * cumple el formato. Solo searchFlights la exige. Nunca se registra ni vuelve en un error.
   */
  huella: string | null | undefined;
  /** El core, con el request id de la petición, el tope de llamadas y el DataLoader. */
  nucleo: ClienteNucleo;
  /**
   * Las lecturas autenticadas (solo existen en el esquema móvil). Lleva dentro el Authorization de
   * la petición, que no está en ningún otro lugar del contexto: nada lo puede registrar por error.
   */
  viajes: ClienteViajes;
}

export function crearContexto(
  req: Request,
  res: Response,
  nucleo: NucleoVuelos,
  configuracion: Configuracion,
  viajes: NucleoViajes | null = null,
): ContextoGraphQL {
  // El id lo fijó middlewareRequestId al entrar: es el mismo que va al core y a la respuesta
  const requestId = requestIdDe(res);
  const correlationId = correlationIdDe(res);
  const cabecera = req.headers['x-device-fingerprint'];
  const huella = cabecera === undefined ? undefined : esHuellaValida(cabecera) ? cabecera : null;
  // Cada llamada al core cuelga del span de la operación (que se abre al resolverla, después de
  // crear este contexto), por eso se calcula al llamar
  const traza = () => {
    const observacion = observacionDe(res);
    if (!observacion) return undefined;
    return {
      padre: observacion.operacion
        ? trace.setSpan(observacion.contexto, observacion.operacion)
        : observacion.contexto,
      tracestate: observacion.tracestate,
    };
  };
  const cliente = new ClienteNucleo(
    nucleo,
    configuracion,
    requestId,
    correlationId,
    huella ?? undefined,
    traza,
  );
  datosAccesoDe(res).llamadasAlNucleo = () => cliente.totalLlamadas;
  // El token solo se lee en la superficie móvil (la web no tiene lecturas autenticadas). Una
  // respuesta con token es de un usuario: nadie en el camino la puede guardar
  const autorizacion = superficieDe(res) === 'mobile' ? autorizacionDe(req) : undefined;
  if (autorizacion !== undefined) res.setHeader('Cache-Control', 'no-store');
  const clienteViajes = new ClienteViajes(viajes, cliente, {
    requestId,
    correlationId,
    autorizacion,
    traza,
  });
  return { req, res, requestId, correlationId, huella, nucleo: cliente, viajes: clienteViajes };
}

/**
 * El header Authorization tal cual, si hay uno con algo. No se valida su forma (Bearer u otro):
 * eso lo decide el core. Uno vacío es como no tenerlo.
 */
function autorizacionDe(req: Request): string | undefined {
  const valor = req.headers.authorization;
  return typeof valor === 'string' && valor.trim() !== '' ? valor : undefined;
}
