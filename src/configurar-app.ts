import { NestExpressApplication } from '@nestjs/platform-express';
import { json, NextFunction, Request, Response, Router } from 'express';
import helmet from 'helmet';
import { Configuracion, CONFIGURACION, Superficie } from './config/entorno';
import {
  manejarErrorDeCuerpo,
  middlewareLimiteGlobal,
  rechazarLotes,
} from './graphql/proteccion-http';
import { RUTAS_SUPERFICIE } from './graphql/superficies';
import { middlewareAcceso, middlewareContexto } from './graphql/trazabilidad';
import { LimitadorPeticiones } from './limites/limitador';
import { middlewareObservabilidad } from './telemetria/middleware';
import { Observabilidad, OBSERVABILIDAD } from './telemetria/observabilidad';

/** Tope del cuerpo de una petición, como en el core: más grande no se lee. */
export const LIMITE_CUERPO = '100kb';

/** Cabeceras que un navegador puede enviar al BFF desde un origen permitido. */
export const CABECERAS_PERMITIDAS = [
  'content-type',
  'x-request-id',
  'x-correlation-id',
  'x-device-fingerprint',
];

/** Cabeceras de la respuesta que el navegador deja leer al código del origen permitido. */
export const CABECERAS_EXPUESTAS = [
  'x-request-id',
  'x-correlation-id',
  'x-trace-id',
  'retry-after',
];

/**
 * Todo lo que se configura sobre la app de Nest además de sus módulos. Lo usan `main.ts` y las
 * pruebas, para que probar el BFF sea probar el que de verdad se despliega.
 *
 * El orden de los middlewares importa:
 *   1. observabilidad: request id, span SERVER y X-Trace-Id antes que todo, para que hasta un error
 *      de CORS o del parser los lleve
 *   2. helmet y CORS
 *   3. (en la ruta de cada superficie encendida) log de acceso, límite global por IP de esa
 *      superficie, parser del cuerpo con su manejador de errores, rechazo de lotes y contexto
 *      asíncrono, que va después del parser porque este perdería el contexto si se abriera antes
 */
export function configurarApp(app: NestExpressApplication): void {
  const configuracion = app.get<Configuracion>(CONFIGURACION);
  const limitador = app.get(LimitadorPeticiones);
  const observabilidad = app.get<Observabilidad>(OBSERVABILIDAD);

  // Antes del primer middleware: de esto depende que `req.ip` sea la IP del cliente
  app.set('trust proxy', configuracion.trustProxy);
  app.disable('x-powered-by');

  // Primero de todos: request id, span SERVER, X-Trace-Id y métrica del servidor (estándar, sección 5)
  app.use(middlewareObservabilidad(observabilidad));
  app.use(
    helmet({
      // El landing del sandbox (solo si la introspección está encendida) carga scripts de un CDN
      // y se rompe con la CSP por defecto; el BFF solo responde JSON, así que sin landing se queda
      // con la política estricta de helmet.
      contentSecurityPolicy: configuracion.introspeccion ? false : undefined,
    }),
  );
  // Sin cookies ni `credentials`: una lista vacía no deja pasar ningún origen de navegador
  app.enableCors({
    origin: configuracion.corsOrigenes,
    methods: ['GET', 'POST'],
    allowedHeaders: CABECERAS_PERMITIDAS,
    exposedHeaders: CABECERAS_EXPUESTAS,
    maxAge: 600,
  });

  for (const superficie of configuracion.superficies) {
    const pila = pilaDeSuperficie(superficie, limitador, configuracion);
    // Express monta por prefijo: lo de /graphql también vería /graphql/mobile. La pila web se salta
    // ese subárbol, que es de la superficie móvil (o un 404 si está apagada)
    app.use(
      RUTAS_SUPERFICIE[superficie],
      superficie === 'web'
        ? (req: Request, res: Response, next: NextFunction) =>
            esSubarbolMovil(req) ? next() : pila(req, res, next)
        : pila,
    );
  }
  if (!configuracion.superficies.includes('mobile')) {
    // Sin esto, el servidor Apollo de /graphql (que también monta por prefijo) la atendería
    app.use(RUTAS_SUPERFICIE.mobile, noEncontrado);
  }
}

/** Los middlewares de una superficie, en orden; los mismos para todas salvo sus contadores. */
function pilaDeSuperficie(
  superficie: Superficie,
  limitador: LimitadorPeticiones,
  configuracion: Configuracion,
): Router {
  const pila = Router();
  pila.use((_req: Request, res: Response, next: NextFunction) => {
    res.locals.superficie = superficie;
    next();
  });
  pila.use(middlewareAcceso);
  pila.use(middlewareLimiteGlobal(limitador, configuracion, superficie));
  pila.use(json({ limit: LIMITE_CUERPO }), manejarErrorDeCuerpo);
  pila.use(rechazarLotes);
  pila.use(middlewareContexto);
  return pila;
}

/** Ruta de la móvil relativa a la web (`/mobile`), con las mismas reglas de Express: sin mayúsculas y por prefijo. */
const SUBRUTA_MOVIL = RUTAS_SUPERFICIE.mobile.slice(RUTAS_SUPERFICIE.web.length);

/** ¿La petición (vista desde /graphql) es de /graphql/mobile o de algo debajo? */
function esSubarbolMovil(req: Request): boolean {
  const ruta = req.path.toLowerCase();
  return ruta === SUBRUTA_MOVIL || ruta.startsWith(`${SUBRUTA_MOVIL}/`);
}

/** 404 de una superficie apagada, con la misma forma que el 404 de Nest y sin repetir la ruta. */
function noEncontrado(_req: Request, res: Response): void {
  res.status(404).json({ message: 'Not Found', statusCode: 404 });
}
