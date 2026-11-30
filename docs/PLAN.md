# Plan del BFF — Quinde · BFF GraphQL de Vuelos

Actualizado: 2026-11-30 (cierre de la fase F3b, lecturas autenticadas de la móvil) · Este archivo se actualiza al cerrar cada fase.

El BFF es el segundo repositorio del dominio de vuelos de RDA2: el core
([`backend_vuelos`](https://github.com/chuchobck/backend_vuelos)) expone un gRPC interno (fase R2-1)
y este BFF GraphQL lo consume para el marketplace.

## Avance

| Fase                             | Estado                                                                                                 | Verificado                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R2-2. BFF GraphQL (v0.1.0)       | Hecha con un core falso (2026-10-15); falta probarla contra el core real y desplegarla                 | `npm run lint`, `format:check` y `build` limpios en cada commit; `npm test`: 12 suites, 316 pruebas pasan y 1 se omite a propósito (un número como monto solo cabe en REST). Se rompieron a propósito 11 comportamientos y en todos falló al menos una prueba (abajo). `scripts/smoke.sh` pasa contra el BFF compilado sin core y con un core falso por gRPC y por REST. Con solo las dependencias de producción (`npm ci --omit=dev`) arranca `dist/main.js` |
| 7b. Observabilidad (v0.2.0)      | Hecha (2026-10-21); falta el PR fusionado y el span del core (fase 7c)                                 | `lint`, `format:check` y `build` limpios en cada commit; `npm test`: 17 suites, 412 pruebas pasan y 1 se omite a propósito. `npm run test:mutaciones`: 11 de 11 mutaciones detectadas. Verificación real: gateway (`main`) → BFF (esta rama) → core real (`main`, PostgreSQL 16, gRPC) con un recolector OTLP falso: una búsqueda con mapas dio una sola traza de 14 spans (abajo)                                                                            |
| F3a. Superficie móvil (v0.3.0)   | Hecha (2026-11-29) con un core falso; falta el PR fusionado, la ruta del gateway y el core real        | `lint`, `format:check` y `build` limpios en cada commit; `npm test`: 18 suites, 470 pruebas pasan y 1 se omite a propósito (las 413 de antes, sin tocarlas). `npm run test:mutaciones`: **MUT**. `scripts/smoke.sh` pasa contra el BFF compilado sin core, con un core falso por gRPC y por REST, y con `BFF_SURFACES=web` y `=mobile`                                                                                                                        |
| B2. X-Correlation-Id (v0.3.1)    | Hecha (2026-11-30) con un core falso; falta el PR fusionado y probarla con el gateway y el core reales | `lint`, `format:check` y `build` limpios en cada commit; `npm test`: 20 suites, 533 pruebas pasan y 1 se omite a propósito. `npm run test:mutaciones`: 34 de 34 detectadas (8 nuevas). `schema:breaking` limpio en los dos esquemas. `scripts/smoke.sh` pasa contra el BFF compilado sin core y con un core falso por gRPC y por REST                                                                                                                         |
| F3b. Viajes en la móvil (v0.4.0) | Hecha (2026-11-30) con un core falso; falta el PR fusionado y probarla con el core y el gateway reales | `lint`, `format:check` y `build` limpios en cada commit; `npm test`: 22 suites, 606 pruebas pasan y 1 se omite a propósito. `npm run test:mutaciones`: 41 de 41 detectadas (7 nuevas). `schema:breaking`: solo agregados en la móvil, la web sin cambios. `scripts/smoke.sh` pasa contra el BFF compilado sin core y con cores falsos por gRPC y por REST, con y sin `SMOKE_TOKEN`                                                                            |

## Qué se hizo (por paso del encargo)

| Paso               | Qué                                                                                                          | Dónde                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 1. Base            | Proyecto Nest 10, ESLint, Prettier, husky, commitlint, `CLAUDE.md`, README, `.env.example`, entorno validado | `src/config/entorno.ts`                                                                          |
| 2. Contrato        | `flights.proto` copiado del core, `proto:sync` y `proto:check`                                               | `contracts/proto/`, `scripts/proto-*.cjs`                                                        |
| 3. Puerto y gRPC   | `NucleoVuelos`, `ErrorNucleo`, `Normalizador`, `NucleoGrpc`                                                  | `src/nucleo/`                                                                                    |
| 4. REST            | `NucleoRest`; `CORE_TRANSPORT` elige                                                                         | `src/nucleo/rest/`, `nucleo.module.ts`                                                           |
| 5. Esquema         | schema-first, escalares `Date` y `DateTime`                                                                  | `src/graphql/schema.graphql`, `escalares.ts`                                                     |
| 6. Resolvers       | contexto por petición, DataLoader, tope de llamadas, `seatMap` perezoso                                      | `src/graphql/cliente-nucleo.ts`, `resolvers/`                                                    |
| 7. Trazabilidad    | request id, huella, log de acceso                                                                            | `trazabilidad.ts`, `plugin-acceso.ts`                                                            |
| 8. Errores         | del core a `extensions { code, problemCode, status, requestId, ... }`                                        | `errores-graphql.ts`                                                                             |
| 9. Protecciones    | helmet, CORS, cuerpo, límites, profundidad, lotes, introspección                                             | `configurar-app.ts`, `proteccion-http.ts`, `plugin-limites.ts`, `profundidad.ts`, `src/limites/` |
| 10. Salud          | `/health` y `/health/ready`                                                                                  | `src/salud/`                                                                                     |
| 11. Pruebas        | un juego parametrizado, core falso gRPC y REST                                                               | `test/`                                                                                          |
| 12. Compatibilidad | `schema:breaking` con `@graphql-inspector/cli`                                                               | `scripts/schema-breaking.sh`                                                                     |
| 13. Entrega        | Dockerfile, CI, `render.yaml`, `smoke.sh`, `DEPLOY.md`                                                       | raíz, `.github/`, `scripts/`                                                                     |
| 14. Docs           | README, ARQUITECTURA, GRAPHQL, VERIFICACION-LOCAL, PLAN, CHANGELOG                                           | `docs/`                                                                                          |

## Fase F3b — Lecturas autenticadas de la móvil (`myTrips`, `trip`, `boardingPasses`)

La app muestra los viajes del usuario, su ventana de check-in y sus pases de abordar. CLAUDE.md decía
"solo lecturas públicas": esta fase lo cambia con una excepción acotada (solo lecturas que el core ya
expone con token, solo en `/graphql/mobile`, por un puerto aparte y solo REST). El check-in y la compra
siguen por REST directo al core.

| Paso                   | Qué                                                                                                                                                    | Dónde                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 1. Configuración       | `CHECKIN_OPENS_HOURS_BEFORE`/`CHECKIN_CLOSES_MINUTES_BEFORE` (48/60, rangos del core); `CORE_REST_URL` obligatoria con grpc si la móvil está encendida | `src/config/entorno.ts`, `.env.example`, `docs/DEPLOY.md`                                   |
| 2. Puerto y adaptador  | `NucleoViajes` + `ViajesRest`: Authorization reenviado, 401/403/404 propios; petición REST compartida; normalizador que descarta datos personales      | `src/nucleo/viajes.ts`, `rest/viajes-rest.ts`, `rest/peticion-rest.ts`, `normalizacion.ts`  |
| 3. Esquema y resolvers | Tres consultas, `ClienteViajes` por petición (DataLoader, tope 4, contador común), ventana de check-in, límites y telemetría                           | `schema.movil.graphql`, `cliente-viajes.ts`, `movil/viajes*.ts`, `movil/ventana-checkin.ts` |
| 4. Pruebas             | Core REST falso de reservas, 43 + 22 pruebas, 7 mutaciones, smoke                                                                                      | `test/`, `scripts/`                                                                         |
| 5. Docs                | CLAUDE.md (alcance), GRAPHQL-MOVIL, ARQUITECTURA, README, GRAPHQL, CHANGELOG 0.4.0 y este plan                                                         | `docs/`                                                                                     |

### Lo que dice el core (backend_vuelos 942b619) frente al encargo

Se leyeron los DTO (`reserva/dto/respuesta-reserva.dto.ts`, `consulta-reservas.dto.ts`,
`pase-abordar/dto/pase-abordar.dto.ts`, `busqueda/dto/respuesta-busqueda.dto.ts`), los controladores,
`checkin.service.ts`, `config/entorno.ts` y `contracts/vuelos-openapi.yaml`. Coincide con el encargo
salvo:

1. **`barcodeType`** puede ser `AZTEC`, `PDF417` o `QR` (el encargo decía solo `PDF417`). El esquema
   publica los tres.
2. **Los itinerarios del detalle son `ItineraryOption`** completos (`stopsCount`, `pricingOptions` con
   solo la familia vendida y `pricePerPassengerType` vacío; segmentos con `layoverMinutes`, aerolíneas,
   `aircraft` y `status`). Se reutilizan los tipos de la búsqueda tal cual.
3. **`PassengerItem` trae mucho más** (`associatedAdultId`, documento, vencimiento, nacimiento,
   nacionalidad, género, contacto, asientos, equipaje). Solo salen id, tipo y nombre.
4. **El detalle trae `tickets` y `changes`**: no se publican (no hacen falta para mostrar el viaje).
5. **El OpenAPI no marca como obligatorios los campos de `BookingListResponse.items`** y su `status` es
   texto libre; el DTO del core los manda siempre y con el enum. El BFF sigue al DTO.
6. **El check-in del core exige además la reserva `CONFIRMED`** (si no, 409). El BFF marca `CLOSED` las
   reservas `CANCELLED`, `CANCELLATION_PENDING` y `FAILED`; las pendientes muestran la ventana del vuelo.
7. **Los rangos de las variables** en el core son 2-168 horas y 15-90 minutos; el BFF valida los mismos.
8. **Sin check-in, la lista de pases es vacía** y los infantes no tienen pase propio.
9. **`departureDate` del resumen es la fecha local** de la primera salida, que el core calcula con la
   zona del aeropuerto; el detalle solo trae instantes UTC. Por eso `trip` completa `origin`,
   `destination` y `departureDate` con `GET /bookings?pnr=` (una llamada más, solo si se piden).
10. **El core ya responde el mismo 404** para una reserva ajena y una inexistente; el BFF lo iguala de
    todos modos (mensaje y código fijos) para no depender de eso.

### Qué se verificó

- `npm test`: 22 suites, 606 pasan. Nuevas: `test/viajes.spec.ts` (43) y `test/ventana-checkin.spec.ts`
  (22), con un core REST falso de reservas que reproduce las reglas del core (y, a propósito, distingue
  en su 404 lo ajeno de lo inexistente). Camino feliz y paginación por gRPC y por REST; sin token
  (`UNAUTHENTICATED`, el core falso sin llamadas); 401/403/404/400/429/500/502/503/504 y core caído;
  Authorization idéntico en el core y nunca en logs, errores, métricas ni spans; A y B a la vez sin
  cruzarse; sin caché entre peticiones; la ventana en 48 h y 60 min exactos y con un vuelo cancelado;
  el esquema web sin las consultas; grpc + `CORE_REST_URL` funciona y sin ella no arranca.
- Mutaciones (41 de 41): no reenviar Authorization, loguearlo, 404 distinto según exista o no, caché
  del detalle entre usuarios, ventana corrida una hora (unitaria e integrada) y exponer el documento.
- `schema:breaking`: 13 agregados en la móvil, ningún cambio que rompa; la web, sin cambios.
- Smoke contra `dist/main.js`: sin core; con cores falsos por gRPC (reservas aparte) y por REST (un solo
  `CORE_REST_URL`), con `SMOKE_TOKEN`. curl a mano: `trip` + `boardingPasses` en una consulta; el
  usuario B pidiendo una reserva de A recibe `Trip not found`; ni el token, ni el PNR, ni el barcode en
  los logs de los tres BFF; sin `CORE_REST_URL` con grpc, el BFF no arranca y lo explica.

### Decisiones tomadas sin consultar

1. **`TOO_MANY_REQUESTS` y no `RATE_LIMITED`** para un 429 del core: es el `code` que ya usa todo el BFF
   (también la web); dos códigos para lo mismo confundirían a la app. Lleva `retryAfter`.
2. **`first` fuera de 1-50 es `BAD_USER_INPUT`**, no se recorta en silencio; `after` se valida con el
   formato de cursor del core y `bookingId` como uuid, sin llamar al core.
3. **`TripConnection { nodes, pageInfo }`** sin `edges`: el core pagina por página y no da un cursor por
   elemento. Las tres raíces son nullables, como pidió el encargo (volverlas `!` después no rompe).
4. **401/403 solo se traducen en las lecturas autenticadas.** En las públicas siguen siendo
   `INTERNAL_SERVER_ERROR` (allí son un BFF mal configurado), y sus pruebas no cambiaron.
5. **`CORE_REST_URL` es obligatoria con grpc solo si la móvil está encendida**: con `BFF_SURFACES=web`
   no hace falta.
6. **`RATE_LIMIT_TRIPS_MAX`** (60, nueva): un contador por operación y por IP para cada una de las tres.
7. **Concurrencia 4** para los detalles de varios viajes en una consulta.
8. **CORS no cambia:** `Authorization` sigue sin estar permitido desde un navegador (la app es nativa y
   no usa CORS; una web con token sería otra decisión).
9. **`Cache-Control: no-store`** lo pone el BFF con token; Apollo 4 ya lo manda en toda respuesta sin
   pistas de caché, así que no se pudo probar que sin token falte.
10. **Un commit sin subir se corrigió** (`commit --amend`): tenía un error de lint en el script de
    mutaciones; nada subido se reescribió.
11. **Rama `feat/bff-movil-viajes`**, la del encargo.

### Qué no se pudo verificar

- **Con el core real**: los DTO se leyeron, pero no se llamó a un core con tokens reales (los tokens
  los emite otro servicio). Tampoco por el gateway.
- **CI de GitHub** hasta que corra en el pull request.

## Fase B2 — X-Correlation-Id

El gateway ya usa `X-Correlation-Id` (el valor del cliente si cumple `^[A-Za-z0-9._:-]{1,100}$`; si no,
`corr-<uuid>`; nunca rechaza). El BFF solo manejaba `x-request-id`. Ahora el mismo id viaja cliente →
gateway → BFF → core y sale en las respuestas, los errores y los logs, en `/graphql` y
`/graphql/mobile`, por gRPC y por REST. La tabla de los tres ids (quién lo genera, formato, por dónde
viaja) está en [GRAPHQL.md](GRAPHQL.md#observabilidad).

| Qué              | Dónde                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| Resolver el id   | `src/common/correlation-id.ts` (`correlacionDe`), `middlewareRequestId` en `trazabilidad.ts`        |
| Contexto         | `ContextoGraphQL`, `ContextoLlamada`, `ClienteNucleo`, contexto asíncrono                           |
| Hacia el core    | `nucleo-grpc.ts` (metadata `x-correlation-id`), `nucleo-rest.ts` (cabecera `X-Correlation-Id`)      |
| Hacia el cliente | cabecera de respuesta, `extensions.correlationId` (`errores-graphql.ts`, `respuesta-http.ts`), CORS |
| Logs             | `LoggerJson` lee el id del contexto de OpenTelemetry (`CLAVE_CORRELATION_ID`)                       |
| Pruebas          | `test/correlation-id.spec.ts`, `test/correlacion.spec.ts`, 8 mutaciones, `smoke.sh`                 |

### Qué se verificó

- `npm test`: 20 suites, 533 pasan (25 unitarias de `correlacionDe` y 38 de punta a punta, por cada
  combinación de transporte y superficie). El core falso registra el id que recibe por metadata o
  cabecera: es el del cliente; sin él o con uno inválido, uno generado que es el mismo de la respuesta;
  todas las llamadas de una consulta (búsqueda con mapas) llevan el mismo; el request id va aparte.
- Mutaciones nuevas, todas detectadas: quitar la propagación en gRPC y en REST, aceptar un id inválido
  (dos pruebas distintas lo atrapan), mandar el request id como id de correlación, quitarlo de los
  errores, de los logs, y leer la cabecera repetida juntada con coma.
- `schema:breaking`: sin cambios en los dos esquemas.
- `smoke.sh` contra `dist/main.js` sin core y con un core falso por gRPC y por REST; curl a mano a los
  dos endpoints (eco del id, `extensions.correlationId` en un `NOT_FOUND`, `correlationId` en el log).

### Decisiones tomadas sin consultar

1. **`quinde.correlation_id` no entró en los spans.** La lista cerrada del estándar
   (`src/observabilidad/atributos.ts`) no lo tiene, y el encargo dice no agregarlo. Tampoco se abrió por
   `atributos-bff.ts`: es un valor del cliente (aunque validado) y eso lo decide el estándar. Propuesta
   para el gateway: agregarlo a `ATRIBUTOS_PERMITIDOS`; entonces va en el span SERVER (y el CLIENT).
2. **Los logs lo leen del contexto de OpenTelemetry**, con una clave propia en `src/telemetria/` (la de
   `requestId` está en `observabilidad/trazas.ts`, que no se edita). La clave es `correlationId` en todas
   las líneas, también en las de error de Nest y del BFF.
3. **Se resuelve en todas las rutas**, no solo en GraphQL: `/health` y los 404 también devuelven
   `X-Correlation-Id`, igual que el request id.
4. **Cabecera repetida:** se lee de `req.headersDistinct` (Node junta las repeticiones con coma en
   `req.headers`). Si el primer valor no es válido se genera uno; nunca se usa el segundo.
5. **`correlationId` es obligatorio en `ContextoLlamada`**: hubo que pasarlo en tres llamadas directas a
   los adaptadores en las pruebas (`paridad-adaptadores.spec.ts`, `superficies.spec.ts`).
6. **Cambiaron tres pruebas de antes** porque cambió lo que fijan: las listas de cabeceras CORS
   (`seguridad-http.spec.ts`) y las dos que comparan un error de la móvil con el de la web, que ahora
   descuentan también el `correlationId` (cada petición tiene el suyo).
7. **Versión 0.3.1.**
8. **Rama `feat/correlation-id`**, la del encargo.

### Qué no se pudo verificar

- **Con el gateway y el core reales**: que el core registre el `x-correlation-id` depende de que lo lea
  (aquí solo se comprobó que le llega). No se verificó contra el código del gateway (`gateway_vuelos` no
  está en esta sesión): las reglas se tomaron del encargo.
- **CI de GitHub** hasta que corra en el pull request.

## Fase F3a — Superficie móvil (`POST /graphql/mobile`)

Decisión de partida (del encargo): el BFF móvil no es un repositorio nuevo sino una segunda superficie
de este servicio, con endpoint y esquema propios, porque la app no se actualiza al instante y su
contrato tiene que evolucionar sin tocar el de la web. Esta fase es solo la base: sin autenticación ni
operaciones nuevas.

| Paso                        | Qué                                                                                                                                                                         | Dónde                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1. `BFF_SURFACES`           | `web,mobile` por defecto; vacía o desconocida no arranca y nombra la variable; una apagada da 404                                                                           | `src/config/entorno.ts`, `.env.example`, `docs/DEPLOY.md`                      |
| 2. Un módulo por superficie | `GraphqlWebModule` (lo de antes) y `GraphqlMovilModule`, cada uno con su `forRootAsync`; las protecciones salen de `opcionesApollo`; una pila de middlewares por superficie | `src/graphql/opciones-apollo.ts`, `graphql-web.module.ts`, `configurar-app.ts` |
| 3. Esquema móvil            | `searchFlights` y `flightStatus` con los tipos de la web, sin `seatMap`; resolvers delgados sobre `resolvers/consultas.ts`                                                  | `src/graphql/schema.movil.graphql`, `src/graphql/movil/`                       |
| 4. Límites                  | Contadores por superficie (`global\|mobile\|<ip>`, `op\|mobile\|<campo>\|<ip>`), mismos topes; riesgo de CGNAT anotado abajo                                                | `plugin-limites.ts`, `proteccion-http.ts`                                      |
| 5. Telemetría               | Plantilla fija `POST /graphql/mobile`; `graphql_requests_total{surface,outcome}`                                                                                            | `src/telemetria/middleware.ts`, `metricas-bff.ts`                              |
| 6. `schema:breaking`        | Recorre los dos esquemas; uno que no existe en `main` sale 0                                                                                                                | `scripts/schema-breaking.sh`                                                   |
| 7. Pruebas                  | `test/superficies.spec.ts` (58 pruebas, por gRPC y REST donde depende del adaptador), 15 mutaciones nuevas, smoke de las dos superficies                                    | `test/`, `scripts/mutaciones.mjs`, `scripts/smoke.sh`                          |
| 8. Docs                     | CLAUDE.md, ARQUITECTURA, GRAPHQL-MOVIL (nuevo), GRAPHQL, README, DEPLOY, CHANGELOG 0.3.0 y este plan                                                                        | `docs/`                                                                        |

### Qué se verificó

- `npm run lint`, `format:check` y `build` limpios en cada uno de los 8 commits; `npm test` (18 suites,
  470 pasan, 1 omitida). Las 17 suites de antes pasan **sin tocar ningún archivo `*.spec.ts`**; solo se
  agregó una opción `ruta` a `consultar()` en `test/utils/graphql.ts` (por defecto `/graphql`).
- **Se rompió a propósito cada comportamiento nuevo** (15 mutaciones en `scripts/mutaciones.mjs`): el
  orden de los módulos, el 404 de la móvil apagada, la pila web corriendo en la móvil, los contadores
  compartidos (global y por operación), un valor desconocido de `BFF_SURFACES` aceptado, la plantilla de
  ruta, la etiqueta `surface` libre, la introspección, la profundidad, los lotes, CSRF y el 500 genérico
  en la móvil, `seatMap` en el esquema móvil y la huella sin exigir. Todas detectadas. Dos sobrevivieron
  al principio y se arreglaron antes de cerrar: una mutación apuntaba al archivo equivocado, y la prueba
  del 500 no veía que faltara `formatearError` (solo miraba el mensaje); ahora compara el error entero con
  el de la web.
- **`schema:breaking`**: 0 contra `main` (la web sin cambios; la móvil, primera versión). Quitando
  `SearchResult.totalOffers` del esquema móvil y comparando contra el commit que lo publicó, sale 1 y
  nombra el campo; borrando el archivo, también sale 1.
- **Smoke** contra `dist/main.js`: sin core (como en CI, `production`, REST a un puerto cerrado); con el
  core falso de las pruebas compilado y levantado aparte, por gRPC (`development`) y por REST
  (`production`); y con `BFF_SURFACES=web` y `=mobile` (la otra superficie da 404).
- **curl a mano** a los dos endpoints: la misma búsqueda da las mismas ofertas en los dos; en la móvil,
  `seatMap` (en la raíz o en el segmento) es `GRAPHQL_VALIDATION_FAILED`; un vuelo inexistente da
  `NOT_FOUND` con `requestId`; el log de acceso dice `ruta: "/graphql/mobile"`; `/metrics` separa las
  series por `route` y por `surface`.
- **Si Nest permite dos endpoints Apollo:** sí. `@nestjs/graphql` 12 crea un `GraphQLModule` por
  `forRootAsync` (cada uno con su id) y `@nestjs/apollo` monta un `ApolloServer` por módulo. Hubo que
  resolver dos cosas (abajo, decisiones 2 y 3), sin cambiar de versión ni de librería.

### Decisiones tomadas sin consultar

1. **Rama `claude/bff-mobile-surface-lendxi`** y no `feat/bff-movil-superficie`: el entorno de esta
   sesión solo permite empujar esa rama. Es una sola rama para la fase, como pide CLAUDE.md.
2. **`AppModule` deja de ser global.** El `include` de cada servidor Apollo toma los resolvers de su
   módulo y de lo que este importa, recursivamente, y Nest pone los módulos globales en los imports de
   todos: con `AppModule` global (que importa las dos superficies), el esquema móvil recibía los
   resolvers web y no arrancaba (`Query.seatMap defined in resolvers, but not in schema`). La
   configuración y la observabilidad pasan a `GlobalesModule`, global y sin imports.
3. **El módulo móvil se importa antes que el web.** `@nestjs/apollo` monta cada servidor con
   `app.use(path)`, que en Express es por prefijo: si el de `/graphql` queda primero, atiende también
   `/graphql/mobile` con el esquema web (se comprobó). No hay opción para montarlo exacto sin tocar el
   driver, así que el orden queda fijo en `app.module.ts`, comentado, y una prueba falla si se invierte
   (mutación `orden-superficies`). Con la móvil apagada, un 404 propio en `/graphql/mobile` va antes
   que el Apollo web.
4. **Qué ve la web de `/graphql/...`.** La pila web se salta solo el subárbol `/graphql/mobile` (sin
   distinguir mayúsculas y por prefijo, igual que Express). Lo demás debajo de `/graphql` (`/graphql/x`)
   sigue como antes: lo atiende la web. No se tocó para no cambiar su comportamiento.
5. **La etiqueta de superficie es una métrica nueva, no una etiqueta en las de antes.** Agregar `surface`
   a `graphql_root_fields_total`, `graphql_errors_total` o `bff_core_calls_per_query`, o un atributo
   `quinde.surface` a los spans, cambiaba series y atributos que ya fijan las pruebas de la fase 7b (y la
   lista cerrada de atributos que escanea `escaneo-observabilidad.spec.ts`). Se dejaron como están
   (suman las dos superficies) y se agregó `graphql_requests_total{surface,outcome}`. En los spans, la
   superficie es la plantilla de `http.route` (dos valores); el span INTERNAL cuelga del SERVER.
6. **Los mismos topes para la móvil** (`RATE_LIMIT_*`), con contadores aparte. Variables propias de la
   móvil serían otro paso (y otra decisión): no se agregaron.
7. **`BFF_SURFACES`:** acepta espacios alrededor de cada valor y repetidos, y normaliza el orden
   (`mobile,web` = `web,mobile`); rechaza mayúsculas, elementos vacíos (`web,`) y otros separadores.
8. **El 404 de una superficie apagada:** la web apagada cae en el 404 de Nest; la móvil apagada responde
   `{"message":"Not Found","statusCode":404}`, sin repetir la ruta. Las dos cuentan con su plantilla de
   ruta en las métricas.
9. **El esquema móvil tampoco publica `SeatCharacteristic`** (solo lo usa el mapa) ni los tipos del mapa.
10. **Las claves internas del limitador de la web cambiaron** (`global|web|<ip>`); no se ven desde afuera.
11. **`scripts/smoke.sh` tiene `SMOKE_SURFACES`** (por defecto `web,mobile`): una superficie fuera de la
    lista debe dar 404. En CI corre igual que antes (las dos encendidas por defecto).
12. **`schema:breaking` falla si un esquema que está en `main` desaparece** del árbol.
13. **Versión 0.3.0** en `package.json` y en la raíz de `package-lock.json` (que se había quedado en
    0.1.0); ninguna dependencia cambió.

### Qué no se pudo verificar

- **Contra el core real**, ni por gRPC ni por REST: solo con el core falso de las pruebas.
- **Por el gateway**: la ruta `/graphql/mobile` del gateway es de otra fase; sin ella, el gateway no
  llega a la móvil.
- **CI de GitHub** (no se abrió pull request) ni **el despliegue en Render**.
- **Con una app React Native de verdad**: se probó con curl y supertest.

## Fase 7b — Observabilidad (estándar del gateway)

Qué se copió y qué se adaptó:

| Del gateway (`docs/OBSERVABILIDAD.md` y `src/observabilidad/`) | En el BFF                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `traceparent.ts`, `atributos.ts`, `trazas.ts`, `metricas.ts`   | Copiados **byte a byte** a `src/observabilidad/` (se comprobó con `cmp`). Mismas dependencias y rangos: `@opentelemetry/api` ^1.9.0, `exporter-trace-otlp-http` ^0.223.0, `resources` ^2.12.0, `sdk-trace-node` ^2.12.0 y `prom-client` ^15.1.3. Ninguna otra |
| `fastify.ts` (gancho de Fastify)                               | `src/telemetria/middleware.ts`: middleware de Express, el PRIMERO de la app                                                                                                                                                                                   |
| Variables `OTEL_*`, `TRACE_TRUST_INCOMING`, `METRICS_PORT`     | Validadas en `entorno.ts`; `TRACE_TRUST_INCOMING` vale `true` (al BFF solo lo llama el gateway)                                                                                                                                                               |
| Spans SERVER / CLIENT / INTERNAL                               | SERVER por petición; INTERNAL por operación GraphQL; CLIENT por cada llamada real al core                                                                                                                                                                     |
| Métricas comunes                                               | Las mismas, en `METRICS_PORT` (aparte); más `graphql_root_fields_total`, `graphql_errors_total` y `bff_core_calls_per_query`                                                                                                                                  |

Decisiones tomadas sin consultar:

1. **Atributos fuera de la lista del estándar.** El encargo pide `graphql.operation.type`, los campos
   raíz y `rpc.*`, que `filtrarAtributos` (la última barrera, y archivo copiado sin editar) descartaría.
   En vez de editarlo, `src/telemetria/atributos-bff.ts` los abre con su propia lista cerrada y un
   conjunto cerrado de valores por atributo. Debería subir al estándar; queda como propuesta para el
   gateway.
2. **`http_client_request_duration_seconds` se observa directo.** `registrarCliente` normaliza `method` a
   un verbo HTTP y la RPC saldría como `_OTHER`. Con `method` = la RPC (tres valores) y `status` = el
   código gRPC; con REST, el status HTTP.
3. **La plantilla de ruta es un conjunto cerrado** (`/graphql`, `/health`, `/health/ready`,
   `__unmatched__`), no `req.route`: el BFF no tiene rutas con parámetros y así ni siquiera las
   peticiones que Express resuelve de otra forma (barra final, mayúsculas, `%`) generan series.
4. **El span de operación solo existe si la operación se resolvió.** Un error de sintaxis o de validación
   no abre INTERNAL (no hay operación); sí cuenta en `graphql_errors_total` y en `bff_core_calls_per_query`
   (con 0), y el SERVER lo cubre.
5. **Qué marca un span como error:** en INTERNAL y CLIENT, solo un fallo del servicio (`timeout`,
   `unavailable`, `500`), nunca un `NOT_FOUND` o `BAD_USER_INPUT`; y el SERVER solo con un 5xx HTTP
   (GraphQL devuelve los errores con 200).
6. **El nombre de la operación del cliente** no va a spans ni a métricas. Sí al log de acceso, que ya lo
   llevaba (validado como identificador GraphQL): no está en la lista de lo prohibido.
7. **Logs en JSON.** El log del BFF era texto de Nest; ahora es una línea JSON (estándar, sección 3) y
   el log de acceso es estructurado. Cambia el formato de los logs, no las respuestas.
8. **`METRICS_PORT` por defecto 9464** (el de un contenedor, como dice el estándar); `.env.example` usa
   9465 (la tabla para correr los cinco en una máquina). No puede ser igual a `PORT`; 0 lo apaga.
9. **`render.yaml`** fija `OTEL_SERVICE_NAME`, `TRACE_TRUST_INCOMING` y `METRICS_PORT`, pero no
   `OTEL_EXPORTER_OTLP_ENDPOINT` (sin recolector no hay a dónde exportar; `docs/DEPLOY.md` dice cómo).
10. **Versión 0.2.0** del paquete (el `service.version` de las trazas sale de ahí).
11. **`tracestate`** solo se reenvía al core si se continuó una traza válida del gateway.
12. **Jest** necesita `test/utils/transformar-a-commonjs.js` (copiado del gateway) por el `import()`
    dinámico del exportador OTLP; en Node real no hace falta.

Hallazgos de las pruebas de esta fase, ya corregidos: dos mutaciones sobrevivieron al principio, una
porque no compilaba (el script la contaba como "sobrevivió" sin correr pruebas: ahora una mutación
inválida es un fallo) y otra porque ninguna prueba fijaba las etiquetas de `graphql_errors_total`.

### Verificación real local (2026-10-21)

Gateway (`main`), BFF (esta rama) y core (`main`, PostgreSQL 16 local con las semillas, gRPC encendido),
los tres exportando a un recolector OTLP falso (`scripts/e2e/recolector-otlp.mjs` del gateway). Una
búsqueda `UIO→GYE` con `seatMap` en cada segmento, solo por el gateway (8080):

```text
trace-id 6acca627b2e80717f883fe4119823ea7: 14 spans, 1 traza
[quinde-gateway] SERVER "POST /graphql"
└─ [quinde-gateway] CLIENT "POST /graphql"                           quinde.upstream=bff
   └─ [quinde-bff] SERVER "POST /graphql"                            (parent = el CLIENT del gateway)
      └─ [quinde-bff] INTERNAL "graphql query searchFlights"         graphql.root_fields=searchFlights
         ├─ [quinde-bff] CLIENT ".../SearchFlights"                  rpc.grpc.status_code=0
         └─ [quinde-bff] CLIENT ".../GetSeatMap"  (×8, uno por oferta) rpc.grpc.status_code=0
```

`X-Trace-Id: 6acca627b2e80717f883fe4119823ea7` en la respuesta; los logs del gateway y del BFF llevan ese
`traceId`; el core registra las 9 llamadas con el mismo `x-request-id`. El span del core aparecerá cuando
termine la fase 7c (hoy el core no lee `traceparent`). Un `flightStatus` inexistente: CLIENT con
`rpc.grpc.status_code=5` sin marcar como error. Ni en los spans de los tres servicios, ni en los logs, ni
en las métricas aparecen la huella, los uuid de la respuesta, la IP de `X-Forwarded-For`, el alias, el
nombre de la operación ni el texto de la consulta (32 marcadores, 0 hallazgos). `/metrics` da 404 en el
puerto del BFF (4000) y del gateway (8080) y responde en 9465 y 9464.

## Cómo se comprobó que las pruebas detectan fallos

Se rompió a propósito cada comportamiento (en el código, no en la prueba), se corrió toda la suite y
se restauró. En todos los casos falló al menos una prueba:

| Se rompió                                                   | Pruebas que fallaron |
| ----------------------------------------------------------- | -------------------- |
| gRPC no quita el prefijo de los enums                       | 53                   |
| Un enum desconocido pasa tal cual en vez de `null`          | 9                    |
| Un monto numérico se convierte a texto en vez de rechazarse | 3                    |
| El DataLoader no junta los pedidos iguales                  | 4                    |
| La huella sale en el log de acceso                          | 2                    |
| El detalle interno del core llega al cliente en un 5xx      | 14                   |
| El límite cuenta un alias como una sola operación           | 3                    |
| El tope de llamadas por consulta no se aplica               | 2                    |
| El `x-request-id` del cliente no llega al core              | 2                    |
| `searchFlights` pide por adelantado todos los mapas         | 5                    |
| La huella deja de ser obligatoria                           | 10                   |

Las pruebas nuevas también destaparon dos errores reales del código, corregidos antes de cerrar:
el limitador no normalizaba sus contadores tras un retroceso del reloj (un bloqueo podía durar más de
una ventana) y el escalar `Date` rechazaba los años menores a 100 (`Date.UTC` los toma como 19xx).

## Decisiones tomadas sin consultar

1. **Proto desde `feat/r2-grpc`.** La fase R2-1 aún no está fusionada: `flights.proto` es una copia
   de esa rama. `proto:check` contra `main` del core responde 2 ("no se pudo bajar") hasta que se
   fusione; en CI es informativo y no bloquea.
2. **Los scripts del proto no usan `GITHUB_TOKEN`.** Un token ajeno al core hace que GitHub responda
   404 aunque el repositorio sea público (pasó en el entorno de desarrollo). Para un repositorio
   privado existe `CORE_PROTO_TOKEN`.
3. **`NODE_ENV` es obligatoria**, como en el core: de ella depende que la introspección quede apagada.
4. **Enums obligatorios sin valor conocido = error, no `null`.** `FlightSegment.status` (nullable)
   toma `null` con `UNSPECIFIED` o un valor nuevo; `cabinClass`, `passengerType` y `FlightStatusDetail.status`
   son obligatorios en el contrato, así que un valor desconocido es `INTERNAL_SERVER_ERROR` y queda
   en el log con el campo (no el valor). Una característica de asiento desconocida se descarta.
5. **Landing con `playground`.** `@nestjs/apollo` 12 agrega siempre su propio plugin de landing:
   con `playground: true` es el GraphQL Playground, no Apollo Sandbox. Solo existe con la
   introspección encendida; en production no hay landing.
6. **Con el landing encendido, helmet va sin CSP** (el Playground carga scripts de un CDN); sin
   landing, helmet queda con su política estricta.
7. **Limitador propio y no `@nestjs/throttler`.** Hay que contar por operación raíz (los alias son
   varias operaciones), todo o nada, con el `Reloj`; el almacén del throttler usa `Date.now()`. Es
   por proceso (hoy hay una instancia). Una consulta que pide `searchFlights` 21 veces con alias se
   rechaza entera y no consume cupo. Los 100 globales cuentan toda petición a `/graphql`, también
   las rechazadas por un límite de operación.
8. **Profundidad = campos con sub-selección anidados** (las hojas y `__schema`/`__type` no cuentan).
   La consulta legítima más honda del esquema (búsqueda con el mapa de cada segmento) llega
   justo a 8, así que con este esquema ninguna consulta válida puede pasar de 8: el límite protege de
   futuros ciclos en el esquema y se prueba con un esquema recursivo.
9. **Códigos del BFF** cuando el core no manda `problem-*`: `problemCode` `CORE_UNAVAILABLE` (503),
   `CORE_TIMEOUT` (504), `CORE_ERROR` (500) y `CORE_BAD_RESPONSE` (502); `QUERY_TOO_EXPENSIVE` y
   `QUERY_TOO_DEEP` con `status` 400; un cuerpo grande, `PAYLOAD_TOO_LARGE` (413). Si el core no
   dice cuándo reintentar un `UNAVAILABLE`, `retryAfter` es 5 (lo que usa el core con la base caída).
10. **Solo el `detail` del core en 400 y 404** pasa al mensaje GraphQL (el core asegura que no lleva
    datos del pasajero ni la huella); en lo demás el mensaje es fijo del BFF.
11. **`/health` no mira el core** (que el core duerma no debe reiniciar el BFF); `/health/ready` sí.
12. **`render.yaml` no fija `CORE_TIMEOUT_MS`**: se dejó el valor por defecto (8 s) porque el
    encargo no lo pedía. Con el core gratuito dormido, la primera consulta da `GATEWAY_TIMEOUT`;
    `docs/DEPLOY.md` explica cómo subirlo a 45 s.
13. **Parser del cuerpo propio** (`bodyParser: false` en Nest) para ponerle el tope de 100 kB y
    responder sus errores (413, JSON roto) con la forma de un error GraphQL y el request id.
14. **Pruebas de protecciones contra un solo transporte (gRPC):** el límite, la profundidad, CORS y
    los logs no dependen del adaptador. Lo que sí depende (datos, errores, request id, huella, plazo,
    tope de llamadas, salud) corre contra los dos.
15. **CI arranca el BFF compilado** y le pasa `smoke.sh` sin core; `schema:breaking` corre en los
    pull requests y sale con 0 si `main` aún no tiene esquema.
16. **Rama `feat/r2-bff`** (la del encargo) en lugar de la rama de sesión que sugería el entorno.

## Pendiente y riesgos

- **Probar contra el core real** por gRPC y por REST: `docs/VERIFICACION-LOCAL.md`.
- **Compra en la móvil**: el mapa de asientos entra con ella; las escrituras siguen por REST directo.
  **La ruta `/graphql/mobile` en el gateway**, en su propia fase (con `Authorization` intacto).
- **Desfase de la ventana de check-in.** `Trip.checkIn` se calcula en el BFF con
  `CHECKIN_OPENS_HOURS_BEFORE` y `CHECKIN_CLOSES_MINUTES_BEFORE`; el core decide con las suyas. Si no
  valen lo mismo en los dos despliegues, la app dirá "abierto" y el core responderá 409 (o al revés).
  También depende de los relojes: el del BFF y el del core deben estar sincronizados (NTP); un
  desfase de segundos solo se nota en los bordes. Lo ideal, en otra fase: que el core publique la
  ventana (un campo en `BookingDetail`, o el `GET` del estado de check-in del kiosko para la app).
- **Una lista con detalle por viaje es cara.** `myTrips { nodes { checkIn } }` cuesta 1 + N llamadas;
  con el tope de 10 por consulta, una página de 10 viajes con detalle falla con `QUERY_TOO_EXPENSIVE`.
  La lista de la app debe pedir solo el resumen y el detalle al abrir un viaje.
- **El orden de los módulos GraphQL importa** (decisión 3 de F3a): quien agregue una superficie debe
  registrar antes la de ruta más larga. Una prueba lo vigila para la móvil.
- **Desplegar en Render** y correr `scripts/smoke.sh` contra el despliegue (`docs/DEPLOY.md`).
- **gRPC sin TLS** (`createInsecure`), igual que el core: solo en red privada; la fase Azure pide TLS o mTLS.
- **El límite de peticiones es por proceso.** Con varias instancias del BFF se multiplica.
- **Varios usuarios móviles detrás de una IP de operadora (CGNAT).** Las operadoras móviles suelen
  sacar a muchos clientes por la misma IP pública, y el límite de `/graphql/mobile` es por IP (global
  100/min, `searchFlights` 20/min, `flightStatus` 60/min): unos pocos usuarios activos en la misma
  antena pueden agotar el cupo de todos. Los contadores de la superficie móvil son aparte de los de
  la web (`global|mobile|<ip>`, `op|mobile|<campo>|<ip>`), así que un abuso en una no agota la otra,
  pero dentro de la móvil la IP sigue siendo la única clave. Qué haría falta, en otra fase: limitar
  por identidad (el token de F3b) o por huella de dispositivo además de la IP, o subir los topes de
  la móvil con variables propias. Hasta entonces, si se ve `TOO_MANY_REQUESTS` legítimo en la app,
  la palanca es `RATE_LIMIT_*` (que hoy sube los topes de las dos superficies).
- **`npm audit` (dependencias de producción): 21 avisos, 15 altos.** Vienen de las versiones que fija el
  encargo (Nest 10, `@apollo/server` 4, `@nestjs/graphql` 12) y su corrección está en versiones mayores
  (Nest 11/12, Apollo Server 5, `@nestjs/graphql` 14). Qué importa aquí: `@nestjs/microservices`
  (DoS en el transporte TCP; el BFF solo usa gRPC de `@grpc/grpc-js`, no el transporte de Nest) y
  `multer` (no hay subida de archivos) no se ejercen. `@apollo/server` 4 tiene un aviso de CSRF de solo lectura entre sitios
  (XS-Search) con `GET`: el BFF no usa cookies ni credenciales y solo sirve datos públicos, así que no
  expone nada que no sea público. Subir de versión mayor es una decisión de otra fase.
- No se probó en Windows (los scripts son de bash).

## Historial

Un commit por paso (o por grupo pequeño), cada uno con `lint`, `format:check` y `build` limpios:
`git log --oneline` en la rama `feat/r2-bff` (R2-2), en la de la fase 7b y en
`claude/bff-mobile-surface-lendxi` (F3a) `feat/correlation-id` (B2) y `feat/bff-movil-viajes` (F3b).
