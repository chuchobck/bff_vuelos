# Arquitectura

```mermaid
flowchart LR
    M([Marketplace<br/>frontend]) -- "GraphQL · POST /graphql<br/>X-Device-Fingerprint, X-Request-Id, X-Correlation-Id" --> B
    APP([App móvil<br/>React Native]) -- "GraphQL · POST /graphql/mobile<br/>X-Device-Fingerprint, X-Request-Id, X-Correlation-Id<br/>Authorization (solo myTrips · trip · boardingPasses)" --> BM

    subgraph BFF["BFF GraphQL (este repo · un proceso · sin estado ni base de datos)"]
        direction TB
        B["Superficie web · schema.graphql<br/>protecciones · límites (contadores web)"] --> R["Resolvers web<br/>searchFlights · seatMap · flightStatus<br/>+ FlightSegment.seatMap (perezoso)"]
        BM["Superficie mobile · schema.movil.graphql<br/>protecciones · límites (contadores mobile)"] --> RM["Resolvers móviles<br/>searchFlights · flightStatus"]
        BM --> RV["Resolvers de viajes (F3b)<br/>myTrips · trip · boardingPasses<br/>+ ventana de check-in (Reloj)"]
        RV --> CV["ClienteViajes por petición<br/>Authorization · DataLoader · tope de llamadas"]
        CV --> PV{{"Puerto NucleoViajes"}}
        PV --> VR["ViajesRest"]
        R --> L["resolvers/consultas.ts<br/>(la lógica de cada lectura, una vez)"]
        RM --> L
        L --> C["ClienteNucleo por petición<br/>DataLoader · tope de llamadas · request id"]
        C --> P{{"Puerto NucleoVuelos"}}
        P --> G["NucleoGrpc"]
        P --> RE["NucleoRest"]
    end

    G -- "gRPC interno<br/>quinde.flights.v1<br/>(CORE_TRANSPORT=grpc)" --> API
    RE -- "REST /flights/v1<br/>(CORE_TRANSPORT=rest)" --> API
    VR -- "REST /flights/v1/bookings…<br/>con el Authorization del usuario<br/>(siempre, CORE_REST_URL)" --> API
    API["Quinde · API de Vuelos<br/>(core · NestJS + PostgreSQL)"] --> DB[(PostgreSQL)]

    M -. "compra autenticada:<br/>hold, reservas, pagos (REST directo)" .-> API
    APP -. "escrituras: check-in, compra (REST directo)" .-> API
```

El marketplace y la app móvil hacen **una** consulta GraphQL al BFF, cada uno en su superficie; el BFF la resuelve contra el core con las
tres lecturas públicas (`SearchFlights`, `GetSeatMap`, `GetFlightStatus`) y, solo en la móvil, las tres
lecturas autenticadas de los viajes del usuario. Toda escritura (compra, check-in) no pasa por aquí:
sigue por REST directo al core (líneas punteadas).

## Lecturas autenticadas de la móvil (F3b)

`myTrips`, `trip` y `boardingPasses` ([GRAPHQL-MOVIL.md](GRAPHQL-MOVIL.md)) son la única excepción a
"solo lecturas públicas", y está acotada: solo lecturas que el core ya expone con token, solo en la
superficie móvil, y por un puerto aparte.

- **Puerto aparte (`NucleoViajes`), solo REST.** El gRPC del core no tiene estas lecturas, así que no
  hay paridad grpc/rest que mantener y `NucleoVuelos` no cambia. Con `CORE_TRANSPORT=grpc`,
  `CORE_REST_URL` pasa a ser obligatoria si la móvil está encendida (sin ella, el BFF no arranca). La
  petición HTTP (plazo, span CLIENT, `traceparent`, errores) es la misma que la de `NucleoRest`
  (`rest/peticion-rest.ts`).
- **El token no es del BFF.** Se lee `Authorization` solo en `/graphql/mobile`, vive solo dentro del
  `ClienteViajes` de la petición y se reenvía tal cual; el core lo verifica y aplica la propiedad de la
  reserva. Sin token no hay llamada (`UNAUTHENTICATED`). Un 404 es siempre el mismo (ajena e
  inexistente no se distinguen).
- **Sin caché entre usuarios.** Los DataLoader son de la petición; no hay ninguna otra caché, y la
  respuesta lleva `Cache-Control: no-store`.
- **Perezoso y con tope.** `myTrips` es una llamada; cada campo de detalle que se pida por viaje
  (`checkIn`, `passengers`, `itineraries`...) cuesta el detalle de ese viaje, por lotes de a lo sumo 4,
  contra el mismo `CORE_MAX_LLAMADAS_POR_CONSULTA`.
- **La ventana de check-in la calcula el BFF** con la regla del core y las mismas variables
  (`CHECKIN_OPENS_HOURS_BEFORE`, `CHECKIN_CLOSES_MINUTES_BEFORE`) y el `Reloj`; es informativa: el core
  decide al hacer el check-in, por REST directo.

## Por qué un BFF

- **Una consulta, varias lecturas.** Sin él, el frontend hace `POST /search` y luego un
  `GET /offers/{id}/seatmap?segmentId=` por cada segmento que quiere mostrar, cada uno un viaje de
  red; con él pide el árbol que necesita (ofertas, segmentos y mapas de asientos) en una sola
  petición y recibe solo esos campos.
- **Aísla al frontend del transporte del core.** El contrato público del core es REST/OpenAPI y
  gRPC es interno. El marketplace ve un esquema GraphQL estable y no sabe si detrás hay gRPC, REST
  o las dos cosas.
- **Es donde van las protecciones que el core no pone en gRPC.** El core no limita peticiones por
  gRPC (su único cliente es el BFF y un límite por IP lo frenaría entero). Este BFF sí ve a cada
  usuario final y limita por IP y por operación, acota la profundidad y el costo de una consulta
  (tope de llamadas al core) y exige la huella del dispositivo en la búsqueda.
- **Sin estado ni base de datos.** Puede reiniciarse o replicarse sin migrar nada; todo lo que sabe
  vive en la petición en curso (request id, contador de llamadas, DataLoader).

## Por qué dos adaptadores (gRPC y REST)

El core desplegado en Render **no expone gRPC**: el tráfico público de un servicio web de Render
llega solo al puerto HTTP. El despliegue de gRPC es la fase de Azure (red privada). Hasta entonces,
el BFF desplegado tiene que hablarle por REST; en local y en Azure usa gRPC, que es el transporte
pensado para esta llamada interna (contrato tipado en Protobuf, una conexión HTTP/2 multiplexada,
plazos y códigos de estado propios).

La solución es un **puerto** (`NucleoVuelos`: `buscarVuelos`, `mapaAsientos`, `estadoVuelo`) con dos
adaptadores. Se elige con `CORE_TRANSPORT` al arrancar y **ninguna otra parte del BFF** conoce gRPC
ni `fetch`. Para que cambiar de transporte sea invisible:

- Los dos arman el tipo de dominio con el **mismo** `Normalizador`
  ([`normalizacion.ts`](../src/nucleo/normalizacion.ts)): la misma forma campo por campo, con los
  enums sin prefijo, lo que falta como `null` y el dinero siempre como texto. Lo único que cambia es
  de dónde sale cada valor (el mensaje del proto o el JSON del contrato).
- Los dos producen el mismo `ErrorNucleo` ([`error-nucleo.ts`](../src/nucleo/error-nucleo.ts)):
  gRPC lo lee de `problem-code`, `problem-status`, `problem-details-bin` y `retry-after` (y de los
  códigos que agrega grpc-js: `UNAVAILABLE`, `DEADLINE_EXCEEDED`, `UNIMPLEMENTED`); REST, del
  ProblemDetails y de `Retry-After`.
- Un solo juego de pruebas corre contra los dos y exige el mismo resultado GraphQL
  (`test/*.spec.ts`), y hay una prueba que compara directamente lo que devuelve cada adaptador.

## Dos superficies en un proceso

La app móvil no se actualiza al instante: quedan versiones viejas instaladas que siguen pidiendo el
contrato con el que se compilaron. Por eso tiene su propio endpoint y su propio esquema
(`POST /graphql/mobile`, [GRAPHQL-MOVIL.md](GRAPHQL-MOVIL.md)), que evoluciona sin tocar el de la web.
No es un repositorio ni un servicio aparte: sería duplicar el adaptador del core, los errores, la
telemetría y las protecciones, y tener dos despliegues que se desincronizan.

| Compartido (una sola vez)                                                                 | Propio de cada superficie                                               |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Puerto `NucleoVuelos`, adaptadores, `ClienteNucleo` (DataLoader, tope, plazo)             | Ruta (`/graphql`, `/graphql/mobile`) y esquema                          |
| `opcionesApollo`: introspección, sin lotes, CSRF, errores, plugins, profundidad, contexto | Módulo GraphQL (`GraphqlWebModule`, `GraphqlMovilModule`) con `include` |
| Lógica de cada lectura (`resolvers/consultas.ts`) y escalares                             | Resolvers delgados                                                      |
| Middlewares (acceso, límite global, cuerpo, lotes, contexto) y telemetría                 | Contadores de límites y etiqueta `surface` (`web` \| `mobile`)          |

`BFF_SURFACES` (por defecto `web,mobile`) elige cuáles sirve el proceso; una apagada responde 404.

Tres detalles de Nest/Express que no son obvios:

- **Express y Apollo montan por prefijo.** Lo que se monta en `/graphql` también ve `/graphql/mobile`.
  La pila de middlewares web se salta ese subárbol; con la móvil apagada, `/graphql/mobile` responde 404
  antes de llegar al Apollo web; y `GraphqlMovilModule` se importa **antes** que `GraphqlWebModule`
  para que su Apollo quede primero (si no, el web atendería `/graphql/mobile` con su esquema; una prueba
  lo vigila).
- **`include` recorre los imports.** Cada servidor Apollo solo toma los resolvers de su módulo y de lo
  que este importa, y los módulos globales están en los imports de todos. Por eso `AppModule` ya no es
  global: la configuración y la observabilidad viven en `GlobalesModule`, global y sin imports.
- **Los escalares** (`Date`, `DateTime`) son las mismas clases en los dos módulos; cada servidor Apollo
  tiene su instancia.

## Qué pasa con una consulta

1. `X-Request-Id` se fija (el del cliente si es válido; si no, un UUID) y `X-Correlation-Id` también
   (el del cliente o el gateway si es válido; si no, `corr-<uuid>`); los dos vuelven en la respuesta.
2. helmet, CORS, **límite global por IP y superficie** (100/min) y cuerpo de hasta 100 kB.
3. Apollo parsea y valida: **profundidad máxima 8**, sin lotes, sin introspección en production.
4. **Límite por operación raíz**, por IP y por superficie (`searchFlights` 20/min, `seatMap` 60,
   `flightStatus` 60), contando también los alias.
5. Se crea el contexto de la petición: request id, huella, contador de llamadas y DataLoader.
6. Los resolvers piden al core solo lo que la consulta selecciona. `FlightSegment.seatMap` es
   **perezoso**: si la consulta no lo pide, no hay llamada a `GetSeatMap`.
7. Cada llamada al core lleva plazo (`CORE_TIMEOUT_MS`), `x-request-id`, `x-correlation-id` y, en la
   búsqueda, la huella;
   al pasar `CORE_MAX_LLAMADAS_POR_CONSULTA`, la siguiente falla con `QUERY_TOO_EXPENSIVE` sin
   llegar al core.
8. Un error pasa a `extensions { code, problemCode, status, requestId, correlationId, ... }` sin stack ni mensajes
   internos; una línea de log de acceso cierra la petición.

## Decisiones

| Decisión                                                          | Por qué                                                                                                                                                                                                                |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Limitador propio (~50 líneas) y no `@nestjs/throttler`            | Hace falta contar por operación raíz (los alias son varias operaciones), todo o nada, y con el `Reloj` inyectable; el almacén del throttler usa `Date.now()`. Detalle en [`limitador.ts`](../src/limites/limitador.ts) |
| El límite es por proceso, en memoria                              | Hoy hay una instancia (Render free). Con varias haría falta un almacén compartido                                                                                                                                      |
| Schema-first                                                      | `schema.graphql` y `schema.movil.graphql` son los contratos: se revisan en el diff y `schema:breaking` los compara con `main`                                                                                          |
| Lecturas autenticadas por un puerto aparte, solo REST             | El gRPC del core no las tiene; mezclarlas con `NucleoVuelos` rompería su paridad grpc/rest. El BFF reenvía el token y no lo verifica: una sola fuente de verdad (el core)                                              |
| Dos superficies en un proceso, no un BFF móvil aparte             | La app necesita su propio contrato, no su propio servicio: lo demás (core, errores, telemetría, protecciones) es igual y se comparte                                                                                   |
| `/health` no mira el core                                         | Que el core duerma no debe reiniciar el BFF; `/health/ready` sí lo mira                                                                                                                                                |
| Los enums obligatorios sin valor conocido son un error, no `null` | Un `null` en un campo `!` rompería a los clientes sin decir por qué; el error nombra el campo y queda en el log                                                                                                        |
| Sin TLS hacia el gRPC del core                                    | Igual que el core (`createInsecure`): solo en red privada                                                                                                                                                              |
