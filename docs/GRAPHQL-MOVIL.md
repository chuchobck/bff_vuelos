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

## El esquema (v0.3.0)

Las mismas convenciones y los mismos nombres que la web y el contrato del core: dinero siempre
`String` (`"73.92"`), `Date` es `YYYY-MM-DD`, `DateTime` es ISO 8601 en UTC, enums sin prefijo del
proto (`*_UNSPECIFIED` es `null`), y lo que el contrato permite `null` es nullable.

```graphql
type Query {
  searchFlights(input: SearchInput!): SearchResult! # exige X-Device-Fingerprint
  flightStatus(flightNumber: String!, date: Date!): FlightStatusDetail!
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
  `flightStatus` 60), pero con **contadores propios**: agotar la móvil no frena a la web desde la misma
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

- **F3b:** autenticación (el BFF solo reenviaría el token, sin guardarlo) y las operaciones de compra;
  el mapa de asientos entra ahí.
- **Gateway:** la ruta `/graphql/mobile` hacia el BFF va en el gateway, en otra fase. Hasta entonces se
  llega al BFF directo.
