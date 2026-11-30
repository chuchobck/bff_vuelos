#!/usr/bin/env bash
# Smoke del BFF contra un despliegue (o contra uno local):
#
#   scripts/smoke.sh <BASE_URL>            # p. ej. http://localhost:4000
#   SMOKE_ORIGIN=https://app.example.com scripts/smoke.sh <BASE_URL>   # además comprueba CORS
#   SMOKE_SURFACES=web scripts/smoke.sh <BASE_URL>   # solo esas superficies (por defecto web,mobile,
#                                                    # como BFF_SURFACES); las otras deben dar 404
#   SMOKE_TOKEN=<jwt> scripts/smoke.sh <BASE_URL>    # además lee myTrips con ese token (nunca se imprime)
#
# Las comprobaciones de GraphQL corren contra cada superficie: web en /graphql y mobile en
# /graphql/mobile (sin seatMap: en la móvil debe ser un error de validación). En las dos: el eco de
# X-Request-Id y de X-Correlation-Id, y que uno inválido se reemplace sin rechazar la petición.
#
# Solo necesita curl. Las comprobaciones que no dependen del core corren siempre; las que sí
# (estado de un vuelo inexistente, una búsqueda) solo si /health/ready responde 200. Sale con 1
# si falla alguna. La primera llamada a un servicio gratuito de Render puede tardar medio minuto
# en despertarlo (y al core, otro tanto): por eso los plazos son largos.
set -uo pipefail

BASE="${1:-}"
if [ -z "$BASE" ]; then
  echo "uso: scripts/smoke.sh <BASE_URL>" >&2
  exit 2
fi
BASE="${BASE%/}"
FALLOS=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ok()    { printf '  ok     %s\n' "$1"; }
fallo() { printf '  FALLA  %s\n' "$1"; FALLOS=$((FALLOS + 1)); }
info()  { printf '  info   %s\n' "$1"; }
titulo() { printf '\n%s\n' "$1"; }

# curl con plazo largo; deja el cuerpo en $TMP/cuerpo, las cabeceras en $TMP/cabeceras y
# el estado HTTP en $ESTADO
pedir() {
  ESTADO="$(curl -sS --max-time 90 -o "$TMP/cuerpo" -D "$TMP/cabeceras" -w '%{http_code}' "$@" 2>"$TMP/error")" || ESTADO="000"
}
cuerpo()    { cat "$TMP/cuerpo"; }
cabecera()  { grep -i "^$1:" "$TMP/cabeceras" | head -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

# POST a la ruta GraphQL de la superficie en curso ($RUTA) con JSON; los argumentos extra van a curl
graphql() {
  local consulta="$1"; shift
  pedir -X POST "$BASE$RUTA" -H 'content-type: application/json' "$@" --data "$consulta"
}

SUPERFICIES="${SMOKE_SURFACES:-web,mobile}"
ruta_de() { if [ "$1" = "mobile" ]; then echo "/graphql/mobile"; else echo "/graphql"; fi; }
encendida() { case ",$SUPERFICIES," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }

FECHA="$( (date -d '+7 days' +%F 2>/dev/null) || (date -v+7d +%F 2>/dev/null) || echo 2026-12-01 )"
HUELLA="smoke-$(date +%s)-huella"

titulo "Salud ($BASE)"
pedir "$BASE/health"
if [ "$ESTADO" = "200" ] && cuerpo | grep -q '"status":"UP"'; then ok "GET /health 200 UP"; else fallo "GET /health: HTTP $ESTADO"; fi

pedir "$BASE/health/ready"
LISTO=0
if [ "$ESTADO" = "200" ]; then LISTO=1; ok "GET /health/ready 200: el core responde"
elif [ "$ESTADO" = "503" ]; then info "GET /health/ready 503: el core no responde (se omiten las comprobaciones con core)"
else fallo "GET /health/ready: HTTP $ESTADO (se esperaba 200 o 503)"; fi

comprobar_superficie() {
  NOMBRE="$1"
  RUTA="$(ruta_de "$1")"
  titulo "GraphQL sin el core ($NOMBRE, POST $RUTA)"
  graphql '{"query":"{ __typename }"}' -H 'x-request-id: smoke-traza-0001'
  if [ "$ESTADO" = "200" ] && cuerpo | grep -q '"__typename":"Query"'; then ok "{ __typename } responde Query"; else fallo "{ __typename }: HTTP $ESTADO"; fi
  if [ "$(cabecera x-request-id)" = "smoke-traza-0001" ]; then ok "X-Request-Id del cliente vuelve en la respuesta"; else fallo "X-Request-Id no vuelve ('$(cabecera x-request-id)')"; fi

  graphql '{"query":"{ __typename }"}' -H 'x-request-id: mal id con espacios'
  if cabecera x-request-id | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then ok "un X-Request-Id inválido se cambia por un UUID"; else fallo "X-Request-Id inválido no se reemplazó por un UUID"; fi

  graphql '{"query":"{ __typename }"}' -H "x-correlation-id: smoke-corr:$NOMBRE.0001" -H 'x-request-id: smoke-traza-0002'
  if [ "$(cabecera x-correlation-id)" = "smoke-corr:$NOMBRE.0001" ]; then ok "X-Correlation-Id del cliente vuelve en la respuesta"; else fallo "X-Correlation-Id no vuelve ('$(cabecera x-correlation-id)')"; fi
  if [ "$(cabecera x-request-id)" = "smoke-traza-0002" ]; then ok "X-Request-Id y X-Correlation-Id viajan cada uno por su cabecera"; else fallo "X-Request-Id cambió al mandar X-Correlation-Id ('$(cabecera x-request-id)')"; fi

  graphql '{"query":"{ __typename }"}' -H 'x-correlation-id: mal id con espacios'
  if [ "$ESTADO" = "200" ] && cabecera x-correlation-id | grep -Eq '^corr-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then ok "un X-Correlation-Id inválido se cambia por corr-<uuid> (sin rechazar)"; else fallo "X-Correlation-Id inválido: HTTP $ESTADO, '$(cabecera x-correlation-id)'"; fi

  BUSQUEDA="{ searchFlights(input: { itineraries: [{ origin: \\\"UIO\\\", destination: \\\"GYE\\\", departureDate: \\\"$FECHA\\\" }], passengers: { adults: 1 } }) { totalOffers offers { offerId } } }"
  graphql "{\"query\":\"$BUSQUEDA\"}"
  if cuerpo | grep -q '"code":"BAD_USER_INPUT"' && cuerpo | grep -q '"requestId"'; then ok "searchFlights sin X-Device-Fingerprint: BAD_USER_INPUT con requestId"; else fallo "searchFlights sin huella no dio BAD_USER_INPUT: $(cuerpo | head -c 200)"; fi

  graphql '{"query":"{ nada }"}'
  if [ "$ESTADO" = "400" ] && cuerpo | grep -q 'GRAPHQL_VALIDATION_FAILED' && cuerpo | grep -q '"requestId"'; then ok "una consulta inválida: 400 GRAPHQL_VALIDATION_FAILED con requestId"; else fallo "consulta inválida: HTTP $ESTADO"; fi

  graphql '[{"query":"{ __typename }"},{"query":"{ __typename }"}]'
  if [ "$ESTADO" = "400" ]; then ok "un lote de operaciones se rechaza (400)"; else fallo "un lote debía dar 400 y dio $ESTADO"; fi

  if [ "$NOMBRE" = "mobile" ]; then
    graphql '{"query":"{ seatMap(offerId: \"x\", segmentId: \"y\") { segmentId } }"}'
    if [ "$ESTADO" = "400" ] && cuerpo | grep -q 'GRAPHQL_VALIDATION_FAILED'; then ok "seatMap no existe en la móvil (400 GRAPHQL_VALIDATION_FAILED)"; else fallo "seatMap en la móvil: HTTP $ESTADO"; fi

    # Lecturas autenticadas (F3b): sin token, UNAUTHENTICATED sin llegar al core
    graphql '{"query":"{ myTrips { nodes { bookingId } } }"}'
    if cuerpo | grep -q '"code":"UNAUTHENTICATED"' && cuerpo | grep -q '"correlationId"'; then ok "myTrips sin Authorization: UNAUTHENTICATED"; else fallo "myTrips sin Authorization: $(cuerpo | head -c 200)"; fi
    graphql '{"query":"{ trip(bookingId: \"no-es-uuid\") { pnr } }"}' -H 'authorization: Bearer smoke-token-falso'
    if cuerpo | grep -q '"code":"BAD_USER_INPUT"'; then ok "trip con un bookingId que no es uuid: BAD_USER_INPUT"; else fallo "trip con bookingId inválido: $(cuerpo | head -c 200)"; fi
    graphql '{"query":"{ __typename }"}' -H 'authorization: Bearer smoke-token-falso'
    if cabecera cache-control | grep -q 'no-store'; then ok "una respuesta con Authorization lleva Cache-Control: no-store"; else fallo "con Authorization falta Cache-Control: no-store ('$(cabecera cache-control)')"; fi
  fi

  graphql '{"query":"{ __schema { queryType { name } } }"}'
  if cuerpo | grep -q '"queryType"'; then info "introspección: ENCENDIDA (esperado fuera de production)"; else info "introspección: apagada (esperado en production)"; fi

  if [ -n "${SMOKE_ORIGIN:-}" ]; then
    titulo "CORS ($SMOKE_ORIGIN, $RUTA)"
    pedir -X OPTIONS "$BASE$RUTA" -H "Origin: $SMOKE_ORIGIN" -H 'Access-Control-Request-Method: POST' \
      -H 'Access-Control-Request-Headers: content-type,x-device-fingerprint,x-request-id'
    if [ "$(cabecera access-control-allow-origin)" = "$SMOKE_ORIGIN" ]; then ok "el preflight permite el origen"; else fallo "el preflight no permite $SMOKE_ORIGIN"; fi
  fi

  if [ "$LISTO" = "1" ]; then
    titulo "GraphQL con el core ($NOMBRE, POST $RUTA)"
    graphql '{"query":"{ flightStatus(flightNumber: \"ZZ9999\", date: \"'"$FECHA"'\") { status } }"}'
    if cuerpo | grep -q '"code":"NOT_FOUND"'; then ok "flightStatus de un vuelo inexistente: NOT_FOUND"; else fallo "flightStatus ZZ9999: $(cuerpo | head -c 200)"; fi

    graphql "{\"query\":\"$BUSQUEDA\"}" -H "x-device-fingerprint: $HUELLA"
    if [ "$ESTADO" = "200" ] && cuerpo | grep -Eq '"totalOffers":[0-9]+' && ! cuerpo | grep -q '"errors"'; then
      ok "searchFlights UIO-GYE $FECHA: $(cuerpo | grep -Eo '"totalOffers":[0-9]+')"
    else
      fallo "searchFlights: HTTP $ESTADO $(cuerpo | head -c 200)"
    fi

    if [ "$NOMBRE" = "mobile" ]; then
      # El core verifica el token: uno inventado es UNAUTHENTICATED (401 del core). Con SMOKE_TOKEN
      # (un token real de flights:read) se leen de verdad los viajes de ese usuario
      graphql '{"query":"{ myTrips(first: 1) { nodes { bookingId } pageInfo { hasNextPage } } }"}' -H 'authorization: Bearer smoke-token-inventado'
      if cuerpo | grep -q '"code":"UNAUTHENTICATED"'; then ok "myTrips con un token que el core rechaza: UNAUTHENTICATED"; else fallo "myTrips con token inventado: $(cuerpo | head -c 200)"; fi
      if [ -n "${SMOKE_TOKEN:-}" ]; then
        graphql '{"query":"{ myTrips(first: 1) { nodes { bookingId } pageInfo { hasNextPage } } }"}' -H "authorization: Bearer $SMOKE_TOKEN"
        if [ "$ESTADO" = "200" ] && cuerpo | grep -q '"pageInfo"' && ! cuerpo | grep -q '"errors"'; then ok "myTrips con SMOKE_TOKEN responde"; else fallo "myTrips con SMOKE_TOKEN: HTTP $ESTADO $(cuerpo | head -c 120)"; fi
      else
        info "sin SMOKE_TOKEN: no se lee ningún viaje real"
      fi
    fi
  fi
}

for NOMBRE in web mobile; do
  if encendida "$NOMBRE"; then
    comprobar_superficie "$NOMBRE"
  else
    RUTA="$(ruta_de "$NOMBRE")"
    titulo "Superficie $NOMBRE apagada (POST $RUTA)"
    graphql '{"query":"{ __typename }"}'
    if [ "$ESTADO" = "404" ]; then ok "POST $RUTA responde 404"; else fallo "POST $RUTA debía dar 404 y dio $ESTADO"; fi
  fi
done

echo
if [ "$FALLOS" -eq 0 ]; then echo "Smoke OK"; else echo "Smoke con $FALLOS fallo(s)"; exit 1; fi
