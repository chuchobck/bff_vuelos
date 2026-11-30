# GraphQL · superficie móvil

Endpoint: `POST /graphql/mobile` (JSON). Esquema:
[`src/graphql/schema.movil.graphql`](../src/graphql/schema.movil.graphql). Es el contrato de la app
móvil (React Native) y vive en el mismo proceso que el de la web (`POST /graphql`,
[GRAPHQL.md](GRAPHQL.md)). `BFF_SURFACES` enciende o apaga cada superficie; una apagada responde 404.

## Por qué un esquema aparte

La web se despliega y todos sus usuarios pasan a la versión nueva a la vez. La app no: una versión
publicada en las tiendas se queda instalada en teléfonos que no se actualizan durante meses, y sigue
pidiendo exactamente las consultas con las que se compiló. Si el contrato móvil fuera el mismo de la
web, cada cambio de la web tendría que pensar en apps viejas, y al revés. Con dos esquemas, el de la web
puede crecer a su ritmo y el móvil solo cambia cuando la app lo necesita.

Las dos superficies comparten todo lo demás: el puerto `NucleoVuelos` y su `ClienteNucleo` (DataLoader,
tope de llamadas, plazo, `x-request-id`, huella), la traducción de errores, la telemetría y las
protecciones (`src/graphql/opciones-apollo.ts` es la única configuración de Apollo). Los resolvers
móviles (`src/graphql/movil/`) son delgados: llaman a la misma lógica que los de la web
(`src/graphql/resolvers/consultas.ts`).

## La regla: solo se agrega

Lo que se publica en `schema.movil.graphql` **no se quita nunca**, porque siempre puede haber una app
instalada que lo pide.

| Cambio                                                       | ¿Se puede?                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Agregar un campo, un tipo o una consulta                     | Sí                                                                                            |
| Agregar un argumento **opcional** (o con valor por defecto)  | Sí                                                                                            |
| Agregar un valor a un enum de salida                         | Sí, con cuidado: la app vieja debe tolerar un valor que no conoce (tratarlo como desconocido) |
| Marcar algo `@deprecated(reason: "...")`                     | Sí, y se deja ahí                                                                             |
| Quitar o renombrar un campo, tipo, argumento o valor de enum | **No**                                                                                        |
| Volver nulo un campo que no lo era, o cambiar su tipo        | **No**                                                                                        |
| Volver obligatorio un argumento, o agregar uno obligatorio   | **No**                                                                                        |

`npm run schema:breaking` compara los dos esquemas con los de `main` (`@graphql-inspector/cli`) y falla
en el pull request si alguno rompe a sus clientes; un esquema que no existe en `main` es su primera
versión y no falla. Por eso **se publica lo mínimo**: cada campo que entra es para siempre. El mapa de
asientos (`seatMap` y `FlightSegment.seatMap`) no está: entra con la fase de compra, cuando la app lo
use.

## El esquema (v0.4.0)

Las mismas convenciones y los mismos nombres que la web y el contrato del core: dinero siempre
`String` (`"73.92"`), `Date` es `YYYY-MM-DD`, `DateTime` es ISO 8601 en UTC, enums sin prefijo del
proto (`*_UNSPECIFIED` es `null`), y lo que el contrato permite `null` es nullable.

```graphql
type Query {
  searchFlights(input: SearchInput!): SearchResult! # exige X-Device-Fingerprint
  flightStatus(flightNumber: String!, date: Date!): FlightStatusDetail!
  # Lecturas autenticadas (F3b): exigen Authorization
  myTrips(first: Int, after: String): TripConnection
  trip(bookingId: ID!): Trip
  boardingPasses(bookingId: ID!): [BoardingPass!]
}
```

Los tipos de `searchFlights` (`SearchInput`, `SearchResult`, `FlightOffer`, `ItineraryOption`,
`FlightSegment`, `CabinPricing`, `MoneyAmount`...) y de `flightStatus` (`FlightStatusDetail`,
`FlightStatusEndpoint`) son los mismos que en la web, campo por campo, salvo `FlightSegment.seatMap`.
Los enums son `FlightStatus`, `CabinClass` y `PassengerType` (no `SeatCharacteristic`, que solo usa el
mapa). Los dos esquemas devuelven exactamente la forma del dominio (`src/nucleo/modelo.ts`): lo prueba
`test/superficies.spec.ts` por gRPC y por REST.

```bash
curl -s localhost:4000/graphql/mobile -H 'content-type: application/json' \
  -H 'x-device-fingerprint: id-de-instalacion-0001' -d '{
  "query": "query Buscar($input: SearchInput!) { searchFlights(input: $input) { totalOffers offers { offerId grandTotal { total currency } itineraries { segments { flightNumber departure { iataCode at } } } } } }",
  "variables": { "input": {
    "itineraries": [{ "origin": "UIO", "destination": "GYE", "departureDate": "2026-12-06" }],
    "passengers": { "adults": 1 }
  } }
}'
```

## Lecturas autenticadas: `myTrips`, `trip` y `boardingPasses` (F3b)

Los viajes del usuario que inició sesión en la app. Es la única parte del BFF con login, y solo en esta
superficie (la web no las tiene). El BFF **no verifica ni guarda** el token: lee el header
`Authorization` y lo reenvía tal cual al core por REST (`GET /flights/v1/bookings`,
`/bookings/{bookingId}` y `/bookings/{bookingId}/boarding-passes`, sea cual sea `CORE_TRANSPORT`), y
el core lo verifica (scope `flights:read`) y solo devuelve reservas del usuario. El check-in, el hold,
la reserva y el pago **no** van por aquí: la app los hace por REST directo al core.

| Consulta                    | Qué devuelve                                                                                                                                                   | Llamadas al core                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `myTrips(first, after)`     | `TripConnection { nodes: [Trip!]!, pageInfo { hasNextPage, endCursor } }`. `first` de 1 a 50 (10 si no viene); `after` es el `endCursor` de la página anterior | 1 (la lista). Cada campo de detalle que se pida en `nodes` cuesta 1 más **por viaje** (abajo)       |
| `trip(bookingId)`           | Un `Trip` con `itineraries` (los mismos `ItineraryOption` y `FlightSegment` de la búsqueda), `passengers`, `createdAt`, `updatedAt` y `checkIn`                | 1 (el detalle); +1 si se pide `origin`, `destination` o `departureDate` (la lista filtrada por PNR) |
| `boardingPasses(bookingId)` | `[BoardingPass!]`: `seat`, `boardingGroup`, `boardingPosition`, `barcode`, `barcodeType` (`AZTEC`, `PDF417`, `QR`), y `passenger` y `segment` cruzados por id  | 1 (los pases); +1 (el detalle) si se pide `passenger` o `segment`, compartido por todos los pases   |

- **`Trip`**: `bookingId`, `pnr`, `status` (`BookingStatus`: `PENDING`, `PENDING_PAYMENT`,
  `TICKET_ISSUING`, `CONFIRMED`, `FAILED`, `CHANGE_PENDING`, `CANCELLATION_PENDING`, `CANCELLED`),
  `origin`, `destination`, `departureDate` (fecha **local** de la primera salida, la calcula el core),
  `grandTotal` y lo de detalle. `myTrips` trae solo el resumen; pedir `itineraries`, `passengers`,
  `createdAt`, `updatedAt` o `checkIn` en la lista cuesta el detalle de cada viaje, perezoso (solo si se
  pide), con un DataLoader de la petición, a lo sumo 4 a la vez, y contra el tope de
  `CORE_MAX_LLAMADAS_POR_CONSULTA` (10): una lista de 10 viajes con `checkIn` son 11 llamadas y la
  última falla con `QUERY_TOO_EXPENSIVE`. La pantalla de la lista no debería pedirlos.
- **`TripPassenger`**: `passengerId`, `passengerType`, `firstName` y `lastName`. Nada más: el documento,
  la fecha de nacimiento, la nacionalidad, el género y el contacto que trae el core se descartan al leer
  la respuesta.
- **Pases**: uno por pasajero con asiento y vuelo con check-in hecho; sin check-in, `[]`. Los infantes no
  tienen pase propio. El pase no trae puerta (el contrato no la tiene): `segment` da la hora de salida y
  la terminal.

### La ventana de check-in (`Trip.checkIn`)

```graphql
type TripCheckIn {
  state: CheckInState! # OPEN | NOT_YET_OPEN | CLOSED
  opensAt: DateTime!
  closesAt: DateTime!
  segments: [SegmentCheckIn!]! # segmentId, flightNumber, state, opensAt, closesAt
}
```

La calcula el BFF con la **misma regla que el core** (`CheckinService`): por vuelo, abre
`CHECKIN_OPENS_HOURS_BEFORE` horas (48) antes de la salida **programada** y cierra
`CHECKIN_CLOSES_MINUTES_BEFORE` minutos (60) antes; en ese instante ya está cerrada. Un vuelo que no
está `SCHEDULED` ni `DELAYED` (salió, se canceló...) está `CLOSED`; si el core no dio el estado, cuenta
solo la hora. Una reserva `CANCELLED`, `CANCELLATION_PENDING` o `FAILED` tiene todo `CLOSED`. El
resumen es el primer vuelo cuyo check-in no cerró; si todos cerraron, el último.

Es **informativa**: quien decide al hacer el check-in es el core. Si las dos variables valen distinto en
el BFF y en el core, la app anunciará una ventana que el core no respeta (riesgo en
[PLAN.md](PLAN.md)). La hora es la del `Reloj` del BFF.

### Errores de las lecturas autenticadas

| Situación                                                   | `code`                  | `status` | Mensaje                                                       |
| ----------------------------------------------------------- | ----------------------- | -------- | ------------------------------------------------------------- |
| Sin `Authorization` (o vacío); **no se llama al core**      | `UNAUTHENTICATED`       | 401      | `Authentication required: sign in to read your trips`         |
| El core rechaza el token (401)                              | `UNAUTHENTICATED`       | 401      | el mismo                                                      |
| El token no tiene el scope (403)                            | `FORBIDDEN`             | 403      | `This session is not allowed to read trips`                   |
| La reserva no existe **o es de otro usuario** (404)         | `NOT_FOUND`             | 404      | `Trip not found` (`problemCode` `BOOKING_NOT_FOUND`), siempre |
| `bookingId` no es uuid, `first` fuera de 1-50, `after` raro | `BAD_USER_INPUT`        | 400      | nombra el argumento; sin llamar al core                       |
| Un 400 del core                                             | `BAD_USER_INPUT`        | 400      | el `detail` del core                                          |
| 429 del core                                                | `TOO_MANY_REQUESTS`     | 429      | con `retryAfter` si el core manda `Retry-After`               |
| Core caído, 502, 503                                        | `SERVICE_UNAVAILABLE`   | 503      | con `retryAfter`                                              |
| Plazo vencido, 504                                          | `GATEWAY_TIMEOUT`       | 504      |                                                               |
| Otro 5xx                                                    | `INTERNAL_SERVER_ERROR` | el suyo  | `Internal server error`                                       |

El 404 es el mismo, mensaje y código, exista o no la reserva: así no se puede averiguar si un
`bookingId` es de otra persona. Ningún error lleva el token, el PNR ni nada del `detail` del core
fuera de los 400.

### Lo que el BFF nunca hace con el token

No lo valida, no lo decodifica, no lo guarda entre peticiones, no lo pone en logs, spans, métricas ni
`extensions`, y no lo lee en `/graphql` (web). Vive solo en el cliente de la petición en curso. No hay
caché entre peticiones (los DataLoader mueren con la respuesta) y la respuesta lleva
`Cache-Control: no-store`. El PNR y el barcode tampoco van a logs ni spans.

```bash
curl -s localhost:4000/graphql/mobile -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" -d '{
  "query": "query Viaje($id: ID!) { trip(bookingId: $id) { pnr status origin destination departureDate passengers { firstName lastName passengerType } checkIn { state opensAt closesAt segments { flightNumber state } } } boardingPasses(bookingId: $id) { seat boardingGroup barcode barcodeType passenger { firstName } segment { flightNumber departure { iataCode at terminal } } } }",
  "variables": { "id": "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a51" }
}'
```

```bash
# Primera página de 5 y la siguiente
curl -s localhost:4000/graphql/mobile -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"query":"{ myTrips(first: 5) { nodes { bookingId pnr status origin destination departureDate grandTotal { total currency } } pageInfo { hasNextPage endCursor } } }"}'
# ... myTrips(first: 5, after: "<endCursor>")
```

## Cabeceras, errores y límites

- **Cabeceras:** las de la web. `X-Device-Fingerprint` (8 a 128 letras, dígitos o `. _ : + / = -`) es
  obligatoria en `searchFlights`; en la app conviene un id de instalación estable. `X-Request-Id`
  y `X-Correlation-Id` opcionales (los dos vuelven en la respuesta y en cada error; el de correlación
  llega igual al core, ver [GRAPHQL.md](GRAPHQL.md#observabilidad)); la respuesta trae también
  `X-Trace-Id`.
- **Errores:** la misma forma que la web (`extensions { code, problemCode, status, requestId, correlationId, ... }`,
  ver [GRAPHQL.md](GRAPHQL.md#errores)). Pedir `seatMap` es `GRAPHQL_VALIDATION_FAILED` (400).
- **Protecciones:** las mismas: profundidad máxima 8, sin lotes, cuerpo de hasta 100 kB, protección
  CSRF de Apollo, introspección y landing apagados en `production` salvo `GRAPHQL_INTROSPECTION=true`.
- **Límites por IP:** los mismos topes (`RATE_LIMIT_*`: 100 por minuto en total, `searchFlights` 20,
  `flightStatus` 60, y `myTrips`, `trip` y `boardingPasses` 60 cada una con `RATE_LIMIT_TRIPS_MAX`),
  pero con **contadores propios**: agotar la móvil no frena a la web desde la misma
  IP, ni al revés. Riesgo conocido: varios usuarios detrás de la IP de una operadora (CGNAT) comparten
  cupo ([PLAN.md](PLAN.md), Pendiente y riesgos).

## Observabilidad

- El span SERVER se llama siempre `POST /graphql/mobile` y su `http.route` es `/graphql/mobile`, se pida
  como se pida (`/graphql/MOBILE`, con barra final o con query): nunca la ruta pedida. Debajo, los mismos
  spans que la web (INTERNAL por operación y CLIENT por llamada al core).
- `http_server_requests_total{route="/graphql/mobile"}` y `graphql_requests_total{surface="mobile",outcome}`
  (`outcome` = `ok` o `error`, también lo que se rechaza antes de Apollo). `graphql_root_fields_total`,
  `graphql_errors_total` y `bff_core_calls_per_query` suman las dos superficies.
- El log de acceso lleva `ruta: "/graphql/mobile"`.

## Qué falta (otras fases)

- **Compra:** el mapa de asientos (`seatMap`) entra con la fase de compra. Las escrituras (hold,
  reserva, pago, check-in) siguen por REST directo al core.
- **Gateway:** la ruta `/graphql/mobile` hacia el BFF va en el gateway, en otra fase. Hasta entonces se
  llega al BFF directo.
