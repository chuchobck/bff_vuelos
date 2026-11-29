import { Response } from 'express';
import { Superficie } from '../config/entorno';

export type { Superficie } from '../config/entorno';

/**
 * La ruta de cada superficie GraphQL. Las dos viven en el mismo proceso y comparten el puerto
 * `NucleoVuelos`, los límites (con contadores aparte), los errores, la telemetría y las
 * protecciones; cada una tiene su esquema y sus resolvers.
 */
export const RUTAS_SUPERFICIE: Readonly<Record<Superficie, string>> = {
  web: '/graphql',
  mobile: '/graphql/mobile',
};

/** Ruta de la superficie web; se conserva el nombre de antes de las superficies. */
export const RUTA_GRAPHQL = RUTAS_SUPERFICIE.web;

/** La superficie de la petición en curso; la fija el primer middleware de su ruta. */
export function superficieDe(res: Response): Superficie | undefined {
  return res.locals.superficie as Superficie | undefined;
}
