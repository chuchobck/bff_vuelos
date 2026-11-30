# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/); versiones con
[SemVer](https://semver.org/lang/es/). El detalle de cada fase (decisiones, hallazgos y commits)
está en [docs/PLAN.md](docs/PLAN.md).

## [0.4.0] - 2026-11-30

Fase F3b: la superficie móvil suma tres lecturas **autenticadas** de los viajes del usuario. Es la
única excepción a "solo lecturas públicas" y está acotada: solo lecturas que el core ya expone con
token, solo en `/graphql/mobile` y por un puerto aparte. El esquema web no cambia.

### Fase F3b · Lecturas autenticadas de la móvil

- **`myTrips(first, after)`**, **`trip(bookingId)`** y **`boardingPasses(bookingId)`** en
  `schema.movil.graphql` (solo agregados: `schema:breaking` limpio). `Trip` con itinerarios, pasajeros
  (id, tipo y nombre) y `checkIn { state, opensAt, closesAt, segments }`; `BoardingPass` con el
  pasajero y el vuelo cruzados con el detalle. Ver [docs/GRAPHQL-MOVIL.md](docs/GRAPHQL-MOVIL.md).
- **Token:** el BFF reenvía `Authorization` tal cual al core por REST, sin verificarlo ni guardarlo.
  Sin él, `UNAUTHENTICATED` sin llamar al core. Nunca va a logs, spans, métricas ni errores, y la
  respuesta lleva `Cache-Control: no-store`.
- **Puerto `NucleoViajes`** (solo REST: `GET /bookings`, `/bookings/{id}`,
  `/bookings/{id}/boarding-passes`). `NucleoVuelos` y su paridad grpc/rest no cambian; la petición
  HTTP al core pasa a `rest/peticion-rest.ts`, compartida.
- **Errores:** 401 → `UNAUTHENTICATED`, 403 → `FORBIDDEN` (solo en estas lecturas), 404 → siempre
  `Trip not found` (`BOOKING_NOT_FOUND`), exista o no la reserva; 400/429/5xx como el resto.
- **Ventana de check-in** calculada con la regla del core y las variables nuevas
  `CHECKIN_OPENS_HOURS_BEFORE` (48) y `CHECKIN_CLOSES_MINUTES_BEFORE` (60), con el `Reloj`.
- **Sin N+1 por defecto:** `myTrips` es una llamada; los campos de detalle por viaje se cargan solo si
  se piden, por lotes de a lo sumo 4 y contra `CORE_MAX_LLAMADAS_POR_CONSULTA`.
- **Configuración:** `CORE_REST_URL` también es obligatoria con `CORE_TRANSPORT=grpc` si la superficie
  móvil está encendida; nuevo `RATE_LIMIT_TRIPS_MAX` (60) por operación.
- **Telemetría:** `myTrips`, `trip` y `boardingPasses` en `graphql_root_fields_total`; `ListBookings`,
  `GetBooking` y `GetBoardingPasses` en la métrica del cliente. Nada de ids, PNR ni usuarios.
- **Pruebas:** `test/viajes.spec.ts`, `test/ventana-checkin.spec.ts` y un core REST falso de reservas;
  7 mutaciones nuevas (41 de 41 detectadas); `smoke.sh` comprueba las lecturas autenticadas.

## [0.3.1] - 2026-11-30

Fase B2: el BFF propaga `X-Correlation-Id`, el id que el gateway ya maneja, para que el mismo id viaje
cliente → gateway → BFF → core y salga en logs y errores, en las dos superficies y con los dos
transportes. Sin cambios en los esquemas GraphQL.

### Fase B2 · X-Correlation-Id

- **`src/common/correlation-id.ts`**, calcado del gateway: el valor del cliente si cumple
  `^[A-Za-z0-9._:-]{1,100}$`; si falta o no cumple, `corr-<uuid>`; repetido, el primer valor. Nunca
  rechaza la petición.
- **Hacia el core:** metadata gRPC `x-correlation-id` y cabecera REST `X-Correlation-Id`, junto al
  request id, en cada llamada. `ContextoLlamada` y `ContextoGraphQL` llevan `correlationId`; el
  `requestId` sigue aparte.
- **Hacia el cliente:** cabecera `X-Correlation-Id` en toda respuesta (también `/health` y los 404) y
  `extensions.correlationId` en cada error GraphQL, sin quitar nada de lo que había. CORS la permite en
  la petición y la expone en la respuesta.
- **Logs:** `correlationId` en cada línea JSON de una petición.
- **Trazas:** `quinde.correlation_id` **no** entra en los spans: no está en la lista cerrada del estándar
  (`src/observabilidad/atributos.ts`). Queda como propuesta para el gateway.
- **Pruebas:** `test/correlation-id.spec.ts` (unitarias) y `test/correlacion.spec.ts` (por transporte y
  superficie); 8 mutaciones nuevas en `npm run test:mutaciones`; `scripts/smoke.sh` comprueba el eco
  en `/graphql` y `/graphql/mobile`.

## [0.3.0] - 2026-11-29

Fase F3a: la base de la superficie móvil. El BFF sirve dos superficies GraphQL en el mismo proceso,
cada una con su endpoint y su esquema. `/graphql` (web) no cambia: ni su esquema ni sus respuestas.
Sin autenticación ni operaciones nuevas (eso es F3b).

### Fase F3a · Superficie móvil

- **`POST /graphql/mobile`** con su propio esquema, `src/graphql/schema.movil.graphql`: solo
  `searchFlights` y `flightStatus`, con los mismos tipos y convenciones que la web y sin `seatMap` ni
  `FlightSegment.seatMap` (entran con la compra). La regla del esquema móvil es solo agregar
  ([docs/GRAPHQL-MOVIL.md](docs/GRAPHQL-MOVIL.md)).
- **`BFF_SURFACES`** (opcional, `web,mobile` por defecto) elige qué superficies sirve el proceso. Vacía
  o con un valor desconocido, el BFF no arranca y el mensaje nombra la variable, no su valor. Una
  superficie apagada responde 404 en su ruta.
- **Una sola configuración de Apollo** (`src/graphql/opciones-apollo.ts`) para las dos: introspección,
  sin lotes, CSRF, `formatError`, plugins, profundidad máxima 8 y contexto. `GraphqlModule` pasa a
  `GraphqlWebModule` y se agrega `GraphqlMovilModule`; los resolvers móviles son delgados y la lógica
  de cada lectura está una sola vez (`src/graphql/resolvers/consultas.ts`).
- **Límites independientes:** los contadores globales y por operación llevan la superficie, con los
  mismos topes; un abuso en una no agota la otra.
- **Telemetría:** `POST /graphql/mobile` es una plantilla de ruta fija (span SERVER y
  `http_server_requests_total`), nunca la ruta pedida; nueva `graphql_requests_total{surface,outcome}`.
  Las métricas y los atributos de antes no cambian. `src/observabilidad/` sin tocar.
- **`schema:breaking`** compara los dos esquemas contra `main`; uno que no existe en `main` es su
  primera versión y no falla.
- **Interno:** `AppModule` deja de ser global; la configuración y la observabilidad viven en
  `GlobalesModule` (global y sin imports), porque el `include` de cada superficie recorre los imports.
- **Pruebas:** `test/superficies.spec.ts` (por gRPC y por REST) y 15 mutaciones nuevas en
  `npm run test:mutaciones`; `scripts/smoke.sh` comprueba las dos superficies (`SMOKE_SURFACES`).

## [0.2.0] - 2026-10-21

El BFF adopta el estándar de observabilidad que definió el gateway (fase 7b del Reto 2). Sin cambios
en el esquema GraphQL ni en las respuestas; los logs pasan a ser una línea JSON.

### Fase 7b · Observabilidad

- **Módulo del estándar:** `src/observabilidad/{traceparent,atributos,trazas,metricas}.ts` copiados
  tal cual del gateway, con las mismas dependencias (`@opentelemetry/api`, `sdk-trace-node`,
  `exporter-trace-otlp-http`, `resources` y `prom-client`) y sin instrumentaciones automáticas.
- **Variables:** `OTEL_SERVICE_NAME` (`quinde-bff`), `OTEL_EXPORTER_OTLP_ENDPOINT` (opcional),
  `OTEL_TRACES_SAMPLER_ARG` (1 en desarrollo, 0.1 en production), `TRACE_TRUST_INCOMING` (`true`) y
  `METRICS_PORT` (9464; 0 lo apaga), validadas al arrancar sin mostrar su valor.
- **Spans:** SERVER por petición (`POST /graphql`, hijo del `traceparent` del gateway), INTERNAL por
  operación GraphQL (tipo y nombres de los campos raíz del esquema) y CLIENT por cada llamada real al
  core, después del DataLoader (`rpc.system`, `rpc.service`, `rpc.method`, `rpc.grpc.status_code`).
- **Propagación al core:** `traceparent` nuevo (mismo trace-id, parent = el span CLIENT) en la metadata
  gRPC, o en la cabecera con REST, junto a `x-request-id`; `tracestate` intacto si cabe. Se propaga
  aunque no haya exportador o la traza no se muestree.
- **Logs y respuesta:** JSON con `requestId`, `traceId` y `spanId` en cada línea; `X-Trace-Id` en la
  respuesta (también en los errores de CORS y del parser) y expuesta por CORS.
- **Métricas** en `METRICS_PORT`, aparte del puerto público: las comunes del estándar,
  `http_client_request_duration_seconds{upstream="core"}` con la RPC y el código gRPC, y las propias
  `graphql_root_fields_total{field}`, `graphql_errors_total{code}` y `bff_core_calls_per_query`.
- **Prohibido y probado:** ni el texto de la consulta, las variables, un `offerId`, la huella ni una IP
  salen en un span, un log o una métrica; mil nombres de operación, alias o rutas inventados no crean
  series nuevas.
- **Pruebas:** `test/trazas.spec.ts`, `spans-graphql.spec.ts`, `propagacion-core.spec.ts` y
  `escaneo-observabilidad.spec.ts`, con un recolector OTLP falso, y `npm run test:mutaciones`.

## [0.1.0] - 2026-10-15

Primera versión: el BFF GraphQL de la fase R2-2. Resuelve las tres lecturas públicas del core de
vuelos (búsqueda, mapa de asientos y estado de vuelo) por gRPC, con REST de respaldo. Sin
autenticación; la compra autenticada sigue por REST directo al core.

### Fase R2-2 · BFF GraphQL

- **Base:** proyecto NestJS 10 + TypeScript, ESLint, Prettier, husky y commitlint (Conventional
  Commits en español) como el core; `CLAUDE.md` con las reglas. El entorno se valida al arrancar y el
  error nombra la variable, nunca su valor (`CORE_TRANSPORT`, `CORE_GRPC_URL`, `CORE_REST_URL`,
  `CORE_TIMEOUT_MS`, `CORE_MAX_LLAMADAS_POR_CONSULTA`, `CORS_ORIGINS`, `TRUST_PROXY`,
  `GRAPHQL_INTROSPECTION`, `RATE_LIMIT_*`).
- **Contrato:** `contracts/proto/flights/v1/flights.proto` copiado del core, con `npm run proto:sync`
  y `npm run proto:check`.
- **Puerto y adaptadores:** `NucleoVuelos` con `buscarVuelos`, `mapaAsientos` y `estadoVuelo`.
  `NucleoGrpc` (mismas opciones de carga que el core, un canal, plazo por llamada, `x-request-id` y
  `x-device-fingerprint` como metadata) y `NucleoRest` (fetch nativo, `X-Request-Id` y
  `X-Device-Fingerprint`), con la misma forma de salida y los mismos errores de dominio.
- **GraphQL schema-first:** `searchFlights`, `seatMap` y `flightStatus`; escalares `Date` y
  `DateTime` validados; dinero como `String`; enums sin prefijo; `FlightSegment.seatMap` perezoso.
- **Contexto por petición:** request id, huella, contador de llamadas al core (`QUERY_TOO_EXPENSIVE`)
  y DataLoader de mapas de asientos.
- **Errores:** `extensions { code, problemCode, status, requestId, retryAfter?, invalidParams? }`
  con `NOT_FOUND`, `BAD_USER_INPUT`, `SERVICE_UNAVAILABLE`, `GATEWAY_TIMEOUT`, `TOO_MANY_REQUESTS` e
  `INTERNAL_SERVER_ERROR` genérico, sin stack ni mensajes internos del core.
- **Trazabilidad:** `X-Request-Id` al core, a la respuesta, a los errores y a una línea de log de
  acceso por petición. `X-Device-Fingerprint` obligatoria en `searchFlights`, nunca en logs ni errores.
- **Protecciones:** helmet, CORS por lista, cuerpo de hasta 100 kB, límite de peticiones por IP y por
  operación raíz (100 global; `searchFlights` 20, `seatMap` 60, `flightStatus` 60 por minuto) con un
  limitador propio que usa el `Reloj`, profundidad máxima 8, sin lotes, e introspección y landing del
  sandbox apagados en `production` salvo `GRAPHQL_INTROSPECTION=true`.
- **Salud:** `GET /health` (liveness) y `GET /health/ready` (503 si el core no responde).
- **Pruebas:** un solo juego parametrizado contra los dos adaptadores con un core falso por gRPC
  (construido desde el mismo proto) y por REST.
- **Compatibilidad:** `npm run schema:breaking` con `@graphql-inspector/cli`.
- **Entrega:** `Dockerfile` multi-etapa, `.github/workflows/ci.yml`, `render.yaml`
  (`quinde-vuelos-bff`, plan free, `CORE_TRANSPORT=rest`), `scripts/smoke.sh` y la documentación
  (`docs/ARQUITECTURA.md`, `GRAPHQL.md`, `DEPLOY.md`, `VERIFICACION-LOCAL.md`, `PLAN.md`).
