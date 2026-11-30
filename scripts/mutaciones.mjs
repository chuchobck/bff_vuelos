#!/usr/bin/env node
// "Rompe a propósito lo que cada prueba cubre": aplica una mutación al código (no propagar el
// traceparent al core, poner la consulta como atributo de un span, usar el nombre de operación del
// cliente como etiqueta, dejar /metrics en el puerto principal...), corre la prueba que la debería
// detectar y exige que FALLE. Restaura los archivos siempre, también si se corta con Ctrl+C. Una
// prueba que no falla al romper lo que cubre no prueba nada (CLAUDE.md, sección Pruebas).
//
//   npm run test:mutaciones                 (todas; no necesita nada más que Node)
//   npm run test:mutaciones -- huella       (solo las que contienen ese texto en el nombre)
//
// Una mutación cuyo texto ya no está en el código (alguien cambió esa línea) cuenta como fallo del
// script: hay que actualizarla aquí. No corre en CI: tarda un par de minutos.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const NUCLEO_GRPC = 'src/nucleo/grpc/nucleo-grpc.ts';
const PETICION_REST = 'src/nucleo/rest/peticion-rest.ts';
const PLUGIN_OBS = 'src/telemetria/plugin-observabilidad.ts';
const MIDDLEWARE = 'src/telemetria/middleware.ts';
const CONFIGURAR = 'src/configurar-app.ts';
const CONTEXTO = 'src/graphql/contexto.ts';
const TRAZABILIDAD = 'src/graphql/trazabilidad.ts';
const METRICAS_BFF = 'src/telemetria/metricas-bff.ts';

const PROPAGACION = 'test/propagacion-core.spec.ts';
const SPANS = 'test/spans-graphql.spec.ts';
const TRAZAS = 'test/trazas.spec.ts';
const ESCANEO = 'test/escaneo-observabilidad.spec.ts';
const METRICAS_BFF_PRUEBA = 'test/metricas-bff.spec.ts';
const APP_MODULE = 'src/app.module.ts';
const ENTORNO = 'src/config/entorno.ts';
const PLUGIN_LIMITES = 'src/graphql/plugin-limites.ts';
const PROTECCION_HTTP = 'src/graphql/proteccion-http.ts';
const OPCIONES_APOLLO = 'src/graphql/opciones-apollo.ts';
const ESQUEMA_MOVIL = 'src/graphql/schema.movil.graphql';
const RESOLVER_MOVIL = 'src/graphql/movil/consultas-movil.resolver.ts';
const SUPERFICIES_PRUEBA = 'test/superficies.spec.ts';
const CORRELACION = 'src/common/correlation-id.ts';
const ERRORES_GRAPHQL = 'src/graphql/errores-graphql.ts';
const LOGGER_JSON = 'src/telemetria/logger-json.ts';
const CORRELACION_PRUEBA = 'test/correlacion.spec.ts';
const CORRELACION_UNITARIA = 'test/correlation-id.spec.ts';
const VIAJES_REST = 'src/nucleo/rest/viajes-rest.ts';
const CLIENTE_VIAJES = 'src/graphql/cliente-viajes.ts';
const VENTANA = 'src/graphql/movil/ventana-checkin.ts';
const NORMALIZACION = 'src/nucleo/normalizacion.ts';
const VIAJES_PRUEBA = 'test/viajes.spec.ts';
const VENTANA_PRUEBA = 'test/ventana-checkin.spec.ts';

/** nombre, cambios por archivo [{ archivo, cambios: [buscar, reemplazar] }], prueba y filtro (-t) que debe fallar. */
const MUTACIONES = [
  // --- las que pide la fase 7b -----------------------------------------------------------------
  {
    nombre: 'no-propagar-grpc: la llamada gRPC al core no manda traceparent',
    archivos: [
      {
        archivo: NUCLEO_GRPC,
        cambios: [
          [
            '    if (llamada.traceparent) metadata.set(METADATA.traceparent, llamada.traceparent);\n',
            '',
          ],
        ],
      },
    ],
    prueba: PROPAGACION,
    filtro: 'por grpc el core recibe un traceparent',
  },
  {
    nombre: 'no-propagar-rest: la llamada REST al core no manda traceparent',
    archivos: [
      {
        archivo: PETICION_REST,
        cambios: [
          ['  if (llamada.traceparent) cabeceras.traceparent = llamada.traceparent;\n', ''],
        ],
      },
    ],
    prueba: PROPAGACION,
    filtro: 'por rest el core recibe un traceparent',
  },
  {
    nombre: 'consulta-como-atributo: el texto de la consulta va en un atributo del span',
    archivos: [
      {
        archivo: PLUGIN_OBS,
        cambios: [
          [
            'attributes: filtrarAtributosBff({',
            "attributes: ({ 'graphql.document': contexto.source,",
          ],
        ],
      },
    ],
    prueba: SPANS,
    filtro: 'no llegan a ningún span',
  },
  {
    nombre: 'operacion-como-etiqueta: el nombre de operación del cliente es la etiqueta del campo',
    archivos: [
      {
        archivo: PLUGIN_OBS,
        cambios: [
          [
            'for (const [campo, veces] of campos) bff.campo(campo, veces);',
            "for (const [, veces] of campos) bff.camposRaiz.inc({ field: contexto.operationName ?? 'anonima' }, veces);",
          ],
        ],
      },
    ],
    prueba: ESCANEO,
    filtro: 'mil variantes dejan exactamente las mismas series',
  },
  {
    nombre: 'metrics-en-principal: /metrics se sirve también por el puerto de la aplicación',
    archivos: [
      {
        archivo: CONFIGURAR,
        cambios: [
          [
            '  app.use(middlewareObservabilidad(observabilidad));\n',
            "  app.use(middlewareObservabilidad(observabilidad));\n  app.use('/metrics', (_req: unknown, res: { end: (texto: string) => void }) => {\n    void observabilidad.metricas.exponer().then((texto) => res.end(texto));\n  });\n",
          ],
        ],
      },
    ],
    prueba: TRAZAS,
    filtro: 'en el puerto principal /metrics no existe',
  },
  // --- las demás del estándar ------------------------------------------------------------------
  {
    nombre: 'ruta-cruda: la ruta pedida (no la plantilla) llega al span y a la métrica',
    archivos: [
      {
        archivo: MIDDLEWARE,
        cambios: [
          ['const ruta = plantillaDeRuta(req.originalUrl);', 'const ruta = req.originalUrl;'],
        ],
      },
    ],
    prueba: TRAZAS,
    filtro: 'lleva la plantilla de la ruta',
  },
  {
    nombre: 'huella-en-log: el log de acceso lleva la X-Device-Fingerprint',
    archivos: [
      {
        archivo: TRAZABILIDAD,
        cambios: [
          [
            '        llamadasAlNucleo: acceso.llamadasAlNucleo(),\n',
            "        llamadasAlNucleo: acceso.llamadasAlNucleo(),\n        huella: req.headers['x-device-fingerprint'],\n",
          ],
        ],
      },
    ],
    prueba: ESCANEO,
    filtro: 'llevan la huella',
  },
  {
    nombre: 'ip-en-log: el log de acceso lleva la IP del cliente',
    archivos: [
      {
        archivo: TRAZABILIDAD,
        cambios: [
          [
            '        llamadasAlNucleo: acceso.llamadasAlNucleo(),\n',
            '        llamadasAlNucleo: acceso.llamadasAlNucleo(),\n        ip: req.ip,\n',
          ],
        ],
      },
    ],
    prueba: ESCANEO,
    filtro: 'llevan la IP del cliente',
  },
  {
    nombre: 'cliente-sin-padre: el span CLIENT no cuelga de la operación sino del SERVER',
    archivos: [
      {
        archivo: CONTEXTO,
        cambios: [
          [
            '      padre: observacion.operacion\n        ? trace.setSpan(observacion.contexto, observacion.operacion)\n        : observacion.contexto,',
            '      padre: observacion.contexto,',
          ],
        ],
      },
    ],
    prueba: PROPAGACION,
    filtro: 'por grpc jerarquía',
  },
  {
    nombre: 'sin-x-trace-id: la respuesta no devuelve X-Trace-Id',
    archivos: [
      {
        archivo: MIDDLEWARE,
        cambios: [['      res.setHeader(CABECERA_TRACE_ID, span.spanContext().traceId);\n', '']],
      },
    ],
    prueba: TRAZAS,
    filtro: 'X-Trace-Id también sale',
  },
  {
    nombre: 'errores-sin-codigo-cerrado: graphql_errors_total usa el code tal cual',
    archivos: [
      {
        archivo: METRICAS_BFF,
        cambios: [
          [
            "code: typeof codigo === 'string' && CODIGOS_DE_ERROR_CONOCIDOS.has(codigo) ? codigo : OTRO,",
            'code: String(codigo),',
          ],
        ],
      },
    ],
    prueba: METRICAS_BFF_PRUEBA,
    filtro: 'mil códigos inventados',
  },
  // --- las de la fase F3a (superficie móvil) ---------------------------------------------------
  {
    nombre: 'orden-superficies: la web se registra antes que la móvil y atiende /graphql/mobile',
    archivos: [
      {
        archivo: APP_MODULE,
        cambios: [
          [
            "        ...(configuracion.superficies.includes('mobile') ? [GraphqlMovilModule] : []),\n        ...(configuracion.superficies.includes('web') ? [GraphqlWebModule] : []),\n",
            "        ...(configuracion.superficies.includes('web') ? [GraphqlWebModule] : []),\n        ...(configuracion.superficies.includes('mobile') ? [GraphqlMovilModule] : []),\n",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'el esquema móvil no tiene seatMap',
  },
  {
    nombre: 'movil-apagada-sin-404: con BFF_SURFACES=web, /graphql/mobile lo atiende la web',
    archivos: [
      {
        archivo: CONFIGURAR,
        cambios: [['    app.use(RUTAS_SUPERFICIE.mobile, noEncontrado);\n', '']],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'BFF_SURFACES=web /graphql/mobile',
  },
  {
    nombre: 'pila-web-en-movil: los middlewares de la web también corren en /graphql/mobile',
    archivos: [
      {
        archivo: CONFIGURAR,
        cambios: [['esSubarbolMovil(req) ? next() : pila(req, res, next)', 'pila(req, res, next)']],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'agotar el límite global en la móvil',
  },
  {
    nombre: 'limite-op-compartido: el contador por operación no lleva la superficie',
    archivos: [
      {
        archivo: PLUGIN_LIMITES,
        cambios: [['clave: `op|${superficie}|${campo}|${ip}`,', 'clave: `op|${campo}|${ip}`,']],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'agotar searchFlights en la web no frena a la móvil',
  },
  {
    nombre: 'limite-global-compartido: el contador global no lleva la superficie',
    archivos: [
      {
        archivo: PROTECCION_HTTP,
        cambios: [
          [
            "`global|${superficie}|${req.ip ?? 'desconocida'}`,",
            "`global|${req.ip ?? 'desconocida'}`,",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'agotar el límite global en la móvil',
  },
  {
    nombre: 'superficie-desconocida-aceptada: BFF_SURFACES ignora los valores que no conoce',
    archivos: [
      {
        archivo: ENTORNO,
        cambios: [
          [
            '  if (!elementos.every((e) => (SUPERFICIES as readonly string[]).includes(e))) return undefined;\n',
            '',
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'no arranca y el mensaje nombra la variable',
  },
  {
    nombre: 'plantilla-movil: /graphql/mobile no es una plantilla de ruta (span __unmatched__)',
    archivos: [
      {
        archivo: MIDDLEWARE,
        cambios: [['[...Object.values(RUTAS_SUPERFICIE), ', '[RUTAS_SUPERFICIE.web, ']],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'nunca la ruta pedida',
  },
  {
    nombre: 'etiqueta-superficie-libre: la etiqueta surface no sale de un conjunto cerrado',
    archivos: [
      {
        archivo: METRICAS_BFF,
        cambios: [
          [
            "typeof superficie === 'string' && (SUPERFICIES as readonly string[]).includes(superficie)\n          ? superficie\n          : OTRO,",
            "'web',",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'separan las superficies',
  },
  {
    nombre: 'introspeccion-movil: la móvil deja la introspección encendida en production',
    archivos: [
      {
        archivo: OPCIONES_APOLLO,
        cambios: [
          [
            '    introspection: configuracion.introspeccion,',
            "    introspection: superficie === 'mobile' || configuracion.introspeccion,",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'la introspección está apagada',
  },
  {
    nombre: 'profundidad-movil: la móvil no limita la profundidad',
    archivos: [
      {
        archivo: OPCIONES_APOLLO,
        cambios: [
          [
            '    validationRules: [reglaProfundidadMaxima()],',
            "    validationRules: superficie === 'mobile' ? [] : [reglaProfundidadMaxima()],",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: '9 niveles es QUERY_TOO_DEEP',
  },
  {
    nombre: 'lotes-movil: la móvil acepta lotes (ni la pila ni Apollo los rechazan)',
    archivos: [
      {
        archivo: CONFIGURAR,
        cambios: [
          ['  pila.use(rechazarLotes);', "  if (superficie === 'web') pila.use(rechazarLotes);"],
        ],
      },
      {
        archivo: OPCIONES_APOLLO,
        cambios: [
          [
            '    allowBatchedHttpRequests: false,',
            "    allowBatchedHttpRequests: superficie === 'mobile',",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'un lote de operaciones',
  },
  {
    nombre: 'csrf-movil: la móvil apaga la protección CSRF de Apollo',
    archivos: [
      {
        archivo: OPCIONES_APOLLO,
        cambios: [['    csrfPrevention: true,', "    csrfPrevention: superficie !== 'mobile',"]],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'protección CSRF',
  },
  {
    nombre: 'seatmap-en-movil: el esquema móvil publica seatMap',
    archivos: [
      {
        archivo: ESQUEMA_MOVIL,
        cambios: [
          [
            '  flightStatus(flightNumber: String!, date: Date!): FlightStatusDetail!\n',
            '  flightStatus(flightNumber: String!, date: Date!): FlightStatusDetail!\n  seatMap(offerId: ID!, segmentId: ID!): FlightStatusDetail\n',
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'el esquema móvil no tiene seatMap',
  },
  {
    nombre: 'huella-movil: la búsqueda móvil va al core sin exigir la huella',
    archivos: [
      {
        archivo: RESOLVER_MOVIL,
        cambios: [
          [
            '    return buscarVuelos(input, contexto);',
            '    return contexto.nucleo.buscarVuelos(input);',
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'exige la huella también en la móvil',
  },
  {
    nombre: 'error-interno-movil: la móvil deja pasar el detalle del core en un 500',
    archivos: [
      {
        archivo: OPCIONES_APOLLO,
        cambios: [
          [
            '    formatError: formatearError,',
            "    formatError: superficie === 'mobile' ? (f) => f : formatearError,",
          ],
        ],
      },
    ],
    prueba: SUPERFICIES_PRUEBA,
    filtro: 'sale genérico, sin el detalle',
  },
  // --- las de la fase B2 (X-Correlation-Id) ------------------------------------------------------
  {
    nombre: 'correlacion-grpc: la llamada gRPC al core no manda x-correlation-id',
    archivos: [
      {
        archivo: NUCLEO_GRPC,
        cambios: [['    metadata.set(METADATA.correlationId, contexto.correlationId);\n', '']],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'core por grpc.*el core recibe el mismo id',
  },
  {
    nombre: 'correlacion-rest: la llamada REST al core no manda X-Correlation-Id',
    archivos: [
      {
        archivo: PETICION_REST,
        cambios: [["    'X-Correlation-Id': contexto.correlationId,\n", '']],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'core por rest.*el core recibe el mismo id',
  },
  {
    nombre: 'correlacion-invalida: se acepta cualquier texto como X-Correlation-Id',
    archivos: [
      {
        archivo: CORRELACION,
        cambios: [
          [
            "typeof primero === 'string' && FORMATO_CORRELATION_ID.test(primero)",
            "typeof primero === 'string'",
          ],
        ],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'un id inválido no llega al core',
  },
  {
    nombre: 'correlacion-invalida-unitaria: correlacionDe deja pasar un id inválido',
    archivos: [
      {
        archivo: CORRELACION,
        cambios: [
          [
            "typeof primero === 'string' && FORMATO_CORRELATION_ID.test(primero)",
            "typeof primero === 'string'",
          ],
        ],
      },
    ],
    prueba: CORRELACION_UNITARIA,
    filtro: 'un corr-<uuid> nuevo',
  },
  {
    nombre: 'correlacion-mezclada: el core recibe el request id como id de correlación',
    archivos: [
      {
        archivo: PETICION_REST,
        cambios: [
          [
            "    'X-Correlation-Id': contexto.correlationId,",
            "    'X-Correlation-Id': contexto.requestId,",
          ],
        ],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'core por rest.*no se confunden',
  },
  {
    nombre: 'correlacion-sin-error: los errores GraphQL no llevan extensions.correlationId',
    archivos: [
      {
        archivo: ERRORES_GRAPHQL,
        cambios: [['      ...(correlationId ? { correlationId } : {}),\n', '']],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'un error del core llega con extensions.correlationId',
  },
  {
    nombre: 'correlacion-sin-log: las líneas de log no llevan correlationId',
    archivos: [{ archivo: LOGGER_JSON, cambios: [['        ...campoCorrelacion(),\n', '']] }],
    prueba: CORRELACION_PRUEBA,
    filtro: 'el log de la petición lleva correlationId',
  },
  {
    nombre: 'correlacion-repetida: con la cabecera repetida se toman los valores juntados con coma',
    archivos: [
      {
        archivo: TRAZABILIDAD,
        cambios: [
          [
            'correlacionDe(req.headersDistinct[CABECERA_CORRELATION_ID])',
            'correlacionDe(req.headers[CABECERA_CORRELATION_ID])',
          ],
        ],
      },
    ],
    prueba: CORRELACION_PRUEBA,
    filtro: 'cabecera repetida: vale el primer valor',
  },
  // --- las de la fase F3b (lecturas autenticadas de la móvil) ------------------------------------
  {
    nombre: 'sin-authorization: las lecturas autenticadas no reenvían el token al core',
    archivos: [
      {
        archivo: VIAJES_REST,
        cambios: [
          [
            '    const cabeceras = { ...cabecerasRest(contexto), Authorization: contexto.autorizacion };',
            '    const cabeceras = { ...cabecerasRest(contexto) };',
          ],
        ],
      },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'core por grpc.*myTrips: el resumen en UNA llamada',
  },
  {
    nombre: 'authorization-en-log: el token se registra en un log',
    archivos: [
      {
        archivo: VIAJES_REST,
        cambios: [
          [
            "import { Inject, Injectable, Optional } from '@nestjs/common';",
            "import { Inject, Injectable, Logger, Optional } from '@nestjs/common';",
          ],
          [
            '    const cabeceras = { ...cabecerasRest(contexto), Authorization: contexto.autorizacion };',
            "    new Logger('Viajes').log(`llamada al core con ${contexto.autorizacion}`);\n    const cabeceras = { ...cabecerasRest(contexto), Authorization: contexto.autorizacion };",
          ],
        ],
      },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'nunca salen en logs ni en errores',
  },
  {
    nombre: '404-distinto: el 404 del core pasa tal cual (ajena e inexistente se distinguen)',
    archivos: [
      { archivo: VIAJES_REST, cambios: [['        ? viajeNoEncontrado()', '        ? error']] },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'una reserva ajena y una inexistente son el MISMO NOT_FOUND',
  },
  {
    nombre: 'cache-entre-usuarios: el detalle de una reserva se guarda para todas las peticiones',
    archivos: [
      {
        archivo: CLIENTE_VIAJES,
        cambios: [
          [
            'export const CONCURRENCIA_DETALLES = 4;',
            'export const CONCURRENCIA_DETALLES = 4;\nconst CACHE_GLOBAL: { detalles?: DataLoader<string, DetalleReserva> } = {};',
          ],
          [
            '    this.detalles = new DataLoader((ids) =>',
            '    this.detalles = CACHE_GLOBAL.detalles ??= new DataLoader((ids) =>',
          ],
        ],
      },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'no le sirve a B',
  },
  {
    nombre: 'ventana-una-hora: la ventana de check-in abre una hora antes de lo debido',
    archivos: [
      {
        archivo: VENTANA,
        cambios: [
          [
            '  const abre = salida - reglas.aperturaHoras * HORA;',
            '  const abre = salida - (reglas.aperturaHoras + 1) * HORA;',
          ],
        ],
      },
    ],
    prueba: VENTANA_PRUEBA,
    filtro: '1 ms antes de abrir',
  },
  {
    nombre: 'ventana-una-hora-integrada: con el reloj del BFF, el check-in abre una hora antes',
    archivos: [
      {
        archivo: VENTANA,
        cambios: [
          [
            '  const abre = salida - reglas.aperturaHoras * HORA;',
            '  const abre = salida - (reglas.aperturaHoras + 1) * HORA;',
          ],
        ],
      },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'NOT_YET_OPEN 1 ms antes de las 48 h',
  },
  {
    nombre: 'documento-expuesto: el pasajero publica su número de documento',
    archivos: [
      {
        archivo: ESQUEMA_MOVIL,
        cambios: [['  lastName: String!\n}', '  lastName: String!\n  documentNumber: String\n}']],
      },
      {
        archivo: NORMALIZACION,
        cambios: [
          [
            "      lastName: this.cadena(crudo, 'lastName', ruta),",
            "      lastName: this.cadena(crudo, 'lastName', ruta),\n      ...{ documentNumber: crudo.documentNumber },",
          ],
        ],
      },
    ],
    prueba: VIAJES_PRUEBA,
    filtro: 'TripPassenger solo publica id, tipo y nombre',
  },
];

const filtroNombre = process.argv[2];
const elegidas = MUTACIONES.filter((m) => !filtroNombre || m.nombre.includes(filtroNombre));
const resultados = [];
const originales = new Map();

function restaurar() {
  for (const [archivo, contenido] of originales) writeFileSync(archivo, contenido);
  originales.clear();
}

// Ctrl+C a mitad de una mutación: se restauran los archivos antes de salir
process.on('SIGINT', () => {
  restaurar();
  process.exit(130);
});

for (const mutacion of elegidas) {
  const mutados = [];
  let aplicable = true;
  for (const { archivo, cambios } of mutacion.archivos) {
    const original = readFileSync(archivo, 'utf8');
    if (cambios.some(([buscar]) => original.split(buscar).length !== 2)) {
      aplicable = false;
      break;
    }
    let mutado = original;
    for (const [buscar, reemplazar] of cambios) mutado = mutado.replace(buscar, () => reemplazar);
    mutados.push({ archivo, original, mutado });
  }
  if (!aplicable) {
    resultados.push({ ...mutacion, estado: 'NO APLICABLE (el texto ya no está una sola vez)' });
    continue;
  }

  try {
    for (const { archivo, original, mutado } of mutados) {
      originales.set(archivo, original);
      writeFileSync(archivo, mutado);
    }
    const corrida = spawnSync(
      'npx',
      ['jest', '--runInBand', '--forceExit', mutacion.prueba, '-t', mutacion.filtro],
      { encoding: 'utf8', timeout: 180_000 },
    );
    const salida = `${corrida.stdout}${corrida.stderr}`;
    const fallidas = salida.match(/Tests:\s+(\d+) failed/)?.[1] ?? '0';
    // Una mutación que no compila no demuestra nada: la suite no corrió ninguna prueba
    const sinCorrer = /Test suite failed to run/.test(salida) || /Tests:\s+0 total/.test(salida);
    resultados.push({
      ...mutacion,
      estado: sinCorrer
        ? 'INVÁLIDA (la mutación no compila o no corrió ninguna prueba: arréglala aquí)'
        : corrida.status !== 0 && fallidas !== '0'
          ? `DETECTADA (${fallidas} prueba(s) fallan)`
          : 'SOBREVIVIÓ',
    });
  } finally {
    restaurar();
  }
}

for (const r of resultados) {
  console.log(
    `${r.estado.startsWith('DETECTADA') ? 'ok ' : 'MAL'}  ${r.nombre}\n     ${r.prueba} -t "${r.filtro}" → ${r.estado}`,
  );
}
const malas = resultados.filter((r) => !r.estado.startsWith('DETECTADA'));
console.log(`\n${resultados.length - malas.length} de ${resultados.length} mutaciones detectadas`);
process.exit(malas.length === 0 ? 0 : 1);
