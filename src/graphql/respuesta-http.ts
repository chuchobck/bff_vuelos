import { Response } from 'express';
import { observacionDe } from '../telemetria/observacion';
import { superficieDe } from './superficies';
import { correlationIdDe, requestIdDe } from './trazabilidad';

/**
 * Responde un error HTTP con la forma de un error GraphQL (`{ errors: [...] }`), para lo que se
 * rechaza antes de llegar a Apollo: el límite global, un cuerpo demasiado grande o roto, un lote.
 * Lleva el mismo `extensions` que el resto: code, problemCode, status, requestId y correlationId.
 */
export function responderErrorGraphQL(
  res: Response,
  status: number,
  error: {
    message: string;
    code: string;
    problemCode: string;
    retryAfter?: number;
  },
): void {
  // Lo que se rechaza antes de Apollo también cuenta en graphql_errors_total y en
  // graphql_requests_total, con la superficie que fijó el primer middleware de su ruta
  const bff = observacionDe(res)?.bff;
  bff?.error(error.code);
  bff?.peticion(superficieDe(res), true);
  if (error.retryAfter !== undefined) res.setHeader('Retry-After', String(error.retryAfter));
  res.status(status).json({
    errors: [
      {
        message: error.message,
        extensions: {
          code: error.code,
          problemCode: error.problemCode,
          status,
          requestId: requestIdDe(res),
          correlationId: correlationIdDe(res),
          ...(error.retryAfter === undefined ? {} : { retryAfter: error.retryAfter }),
        },
      },
    ],
  });
}
