import { LlamadaCore, RpcDelCore } from '../../telemetria/llamada-core';
import { Observabilidad } from '../../telemetria/observabilidad';
import {
  CategoriaError,
  crearErrorNucleo,
  ErrorNucleo,
  leerProblemDetails,
  leerRetryAfter,
} from '../error-nucleo';
import { ContextoLlamada } from '../nucleo-vuelos';

/** Prefijo de todas las URLs del core (servers del OpenAPI). */
export const PREFIJO_REST = '/flights/v1';

/**
 * Una llamada HTTP al core, la misma para los dos puertos que van por REST (`NucleoRest`, las
 * lecturas públicas con CORE_TRANSPORT=rest, y `ViajesRest`, las autenticadas de la app): plazo,
 * span CLIENT, `traceparent` nuevo, métrica y la traducción de errores a `ErrorNucleo`.
 */
export interface DestinoRest {
  /** `{CORE_REST_URL}/flights/v1`. */
  base: string;
  timeoutMs: number;
  observabilidad?: Observabilidad;
}

/** Las cabeceras de toda llamada al core: los dos ids de la petición (B2). */
export function cabecerasRest(contexto: ContextoLlamada): Record<string, string> {
  return {
    Accept: 'application/json',
    'X-Request-Id': contexto.requestId,
    'X-Correlation-Id': contexto.correlationId,
  };
}

export async function pedirRest(
  destino: DestinoRest,
  rpc: RpcDelCore,
  contexto: ContextoLlamada,
  ruta: string,
  opciones: RequestInit,
  /** Traduce el status de error a una categoría; por defecto, la de las lecturas públicas. */
  categoria: (status: number) => CategoriaError = categoriaDeStatus,
): Promise<unknown> {
  // Un span CLIENT por llamada real, y un traceparent NUEVO en la cabecera (mismo trace-id,
  // parent = ese span); el tracestate del gateway pasa intacto si venía
  const llamada = LlamadaCore.abrir(
    destino.observabilidad,
    'rest',
    rpc,
    contexto.traza,
    contexto.requestId,
  );
  const cabeceras: Record<string, string> = { ...(opciones.headers as Record<string, string>) };
  if (llamada.traceparent) cabeceras.traceparent = llamada.traceparent;
  if (llamada.tracestate) cabeceras.tracestate = llamada.tracestate;
  try {
    // El plazo cubre la respuesta completa: cabeceras y cuerpo
    const respuesta = await fetch(`${destino.base}${ruta}`, {
      ...opciones,
      headers: cabeceras,
      redirect: 'error',
      signal: AbortSignal.timeout(destino.timeoutMs),
    });
    const texto = await respuesta.text();
    llamada.terminar(respuesta.status);
    if (!respuesta.ok) throw aErrorNucleo(respuesta, texto, categoria);
    try {
      return JSON.parse(texto);
    } catch {
      throw crearErrorNucleo('INTERNAL', null, {
        problemCode: 'CORE_BAD_RESPONSE',
        status: 502,
        causa: 'respuesta del core inválida: el cuerpo no es JSON',
      });
    }
  } catch (error) {
    if (error instanceof ErrorNucleo) throw error;
    const errorDeRed = aErrorDeRed(error);
    // Sin respuesta: el plazo vencido es timeout; lo demás, unavailable
    llamada.terminar(
      undefined,
      errorDeRed.categoria === 'DEADLINE_EXCEEDED' ? 'timeout' : 'unavailable',
    );
    throw errorDeRed;
  }
}

/**
 * La categoría de un status HTTP de error en las lecturas PÚBLICAS: un 401 o 403 del core ahí es
 * un BFF mal configurado, no un error del usuario (INTERNAL). Las autenticadas tienen la suya.
 */
export function categoriaDeStatus(status: number): CategoriaError {
  if (status === 400) return 'INVALID_ARGUMENT';
  if (status === 404) return 'NOT_FOUND';
  if (status === 413 || status === 429) return 'RESOURCE_EXHAUSTED';
  if (status === 502 || status === 503) return 'UNAVAILABLE';
  if (status === 504) return 'DEADLINE_EXCEEDED';
  return 'INTERNAL';
}

/** Un status HTTP de error con su ProblemDetails (si el cuerpo lo es) pasa a error de dominio. */
export function aErrorNucleo(
  respuesta: Response,
  cuerpo: string,
  categoria: (status: number) => CategoriaError = categoriaDeStatus,
): ErrorNucleo {
  let problema: ReturnType<typeof leerProblemDetails> | null = null;
  try {
    problema = leerProblemDetails(JSON.parse(cuerpo));
  } catch {
    // Un proxy (Render dormido, 502) responde HTML: se explica solo por el status
  }
  return crearErrorNucleo(categoria(respuesta.status), problema, {
    status: respuesta.status,
    retryAfter: leerRetryAfter(respuesta.headers.get('retry-after')),
    causa: `HTTP ${respuesta.status}`,
  });
}

/** Sin respuesta: plazo vencido (AbortSignal.timeout) o conexión imposible. */
function aErrorDeRed(error: unknown): ErrorNucleo {
  // Se lee `name` sin `instanceof Error`: el DOMException del plazo puede venir de otro realm
  const nombre =
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { name?: unknown }).name === 'string'
      ? (error as { name: string }).name
      : '';
  if (nombre === 'TimeoutError' || nombre === 'AbortError') {
    return crearErrorNucleo('DEADLINE_EXCEEDED', null, { causa: 'plazo vencido' });
  }
  // El mensaje de fetch puede traer la dirección del core: solo se anota el tipo de error
  return crearErrorNucleo('UNAVAILABLE', null, { causa: `sin conexión (${nombre || 'error'})` });
}
