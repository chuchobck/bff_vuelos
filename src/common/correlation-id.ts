import { randomUUID } from 'node:crypto';

/** La cabecera del id de correlación, igual que en el gateway (en minúsculas, como la lee Node). */
export const CABECERA_CORRELATION_ID = 'x-correlation-id';

/**
 * Formato aceptado para un X-Correlation-Id que manda el cliente: el mismo del gateway, de 1 a 100
 * letras, dígitos, punto, guion bajo, dos puntos o guion. Lo demás (espacios, saltos de línea,
 * comillas) podría falsear una línea de log.
 */
export const FORMATO_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,100}$/;

/**
 * El id de correlación de la petición, calcado del gateway: el del cliente si cumple el formato; si
 * falta o no cumple, uno nuevo `corr-<uuid>`. Si la cabecera llega repetida (un arreglo, como en
 * `req.headersDistinct`), vale el primer valor. Nunca lanza ni rechaza la petición.
 *
 * Es distinto del X-Request-Id: este lo fija cada servicio para su petición (reglas del core), el de
 * correlación viaja igual de punta a punta (cliente → gateway → BFF → core). No se mezclan.
 */
export function correlacionDe(valor: unknown): string {
  const primero = Array.isArray(valor) ? valor[0] : valor;
  return typeof primero === 'string' && FORMATO_CORRELATION_ID.test(primero)
    ? primero
    : `corr-${randomUUID()}`;
}
