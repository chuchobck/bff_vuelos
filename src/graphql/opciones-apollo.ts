import { ApolloDriverConfig } from '@nestjs/apollo';
import { Type } from '@nestjs/common';
import { Request, Response } from 'express';
import { join } from 'node:path';
import { Configuracion } from '../config/entorno';
import { LimitadorPeticiones } from '../limites/limitador';
import { NucleoVuelos } from '../nucleo/nucleo-vuelos';
import { NucleoViajes } from '../nucleo/viajes';
import { Observabilidad } from '../telemetria/observabilidad';
import { PluginObservabilidad } from '../telemetria/plugin-observabilidad';
import { crearContexto } from './contexto';
import { formatearError } from './errores-graphql';
import { PluginAcceso } from './plugin-acceso';
import { PluginLimites } from './plugin-limites';
import { reglaProfundidadMaxima } from './profundidad';
import { RUTAS_SUPERFICIE, Superficie } from './superficies';

/** Lo que cada superficie necesita para armar su servidor Apollo; lo inyecta Nest. */
export interface DependenciasApollo {
  configuracion: Configuracion;
  nucleo: NucleoVuelos;
  /** Las lecturas autenticadas (null con la superficie móvil apagada). */
  viajes: NucleoViajes | null;
  limitador: LimitadorPeticiones;
  observabilidad: Observabilidad;
}

/** Qué cambia de una superficie a otra: su nombre, su esquema y el módulo de sus resolvers. */
export interface DefinicionSuperficie {
  superficie: Superficie;
  /** Archivo del esquema, junto a este (`schema.graphql`, `schema.movil.graphql`). */
  esquema: string;
  /** El módulo cuyos resolvers usa esta superficie (y solo esos: `include`). */
  modulo: Type<unknown>;
}

/**
 * La configuración de Apollo de TODAS las superficies: lo único propio de cada una es la ruta, el
 * esquema y sus resolvers. Las protecciones salen de aquí y de ningún otro lado:
 *
 * - Introspección y landing del sandbox: según `Configuracion.introspeccion` (apagados en
 *   production salvo GRAPHQL_INTROSPECTION=true).
 * - Sin stacktrace en las respuestas de error, nunca, ni en desarrollo.
 * - Sin consultas en lote (`allowBatchedHttpRequests: false`) y con la protección CSRF de Apollo.
 * - Los errores con la forma única de `formatearError`.
 * - Log de acceso, observabilidad y límites por operación (con contadores de la superficie).
 * - Profundidad máxima 8.
 * - Un contexto nuevo por petición.
 */
export function opcionesApollo(
  definicion: DefinicionSuperficie,
  { configuracion, nucleo, viajes, limitador, observabilidad }: DependenciasApollo,
): ApolloDriverConfig {
  const { superficie } = definicion;
  return {
    typePaths: [join(__dirname, definicion.esquema)],
    path: RUTAS_SUPERFICIE[superficie],
    // Solo los resolvers de su módulo: un resolver de otra superficie no se cuela en este esquema
    include: [definicion.modulo],
    introspection: configuracion.introspeccion,
    // El landing del sandbox va con la introspección: ambos solo cuando el esquema es público
    playground: configuracion.introspeccion,
    includeStacktraceInErrorResponses: false,
    allowBatchedHttpRequests: false,
    csrfPrevention: true,
    formatError: formatearError,
    plugins: [
      new PluginAcceso(),
      // Antes del límite: el span de la operación cubre también lo que el límite rechaza
      new PluginObservabilidad(observabilidad, superficie),
      new PluginLimites(limitador, configuracion, superficie),
    ],
    // Profundidad máxima 8 (ver profundidad.ts)
    validationRules: [reglaProfundidadMaxima()],
    // Un contexto nuevo por petición: request id, huella, llamadas al core y DataLoader
    context: ({ req, res }: { req: Request; res: Response }) =>
      crearContexto(req, res, nucleo, configuracion, viajes),
  };
}
