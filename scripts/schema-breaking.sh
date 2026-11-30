#!/usr/bin/env bash
# npm run schema:breaking [-- <ref>]
#
# Compara cada esquema GraphQL del BFF (la superficie web, src/graphql/schema.graphql, y la móvil,
# src/graphql/schema.movil.graphql) con el de la rama base (por defecto origin/main) con
# @graphql-inspector/cli: sale con 1 si alguno tiene un cambio que rompe a los clientes (quitar o
# renombrar un campo, tipo o valor de enum; hacer obligatorio un argumento; volver nulo un campo que
# no lo era...). Es el equivalente a `buf breaking` del proto del core. En GraphQL no se versiona la
# URL: se agrega y lo que sobra se marca @deprecated. En la móvil importa todavía más: quedan
# versiones viejas de la app instaladas que siguen pidiendo lo de antes.
#
# Un esquema que no existe en la referencia es su primera versión: no hay con qué compararlo y no
# falla. Se comparan los dos aunque el primero falle, para ver todos los cambios de una vez.
#
# En CI el clon no trae main: `git fetch --no-tags --depth=1 origin main` y
# `npm run schema:breaking -- FETCH_HEAD`.
set -euo pipefail

REF="${1:-origin/main}"
ESQUEMAS=("src/graphql/schema.graphql" "src/graphql/schema.movil.graphql")

cd "$(dirname "$0")/.."

if ! git rev-parse --verify --quiet "$REF^{commit}" >/dev/null; then
  echo "No existe la referencia '$REF'. Trae la rama base: git fetch origin main" >&2
  exit 2
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

ESTADO=0
for ESQUEMA in "${ESQUEMAS[@]}"; do
  if ! git cat-file -e "$REF:$ESQUEMA" 2>/dev/null; then
    echo "$ESQUEMA no existe en $REF: es la primera versión del esquema, no hay con qué compararlo."
    continue
  fi
  if [ ! -f "$ESQUEMA" ]; then
    echo "$ESQUEMA existe en $REF y ya no aquí: quitar un esquema publicado rompe a sus clientes." >&2
    ESTADO=1
    continue
  fi
  ANTERIOR="$TMP/$(basename "$ESQUEMA")"
  git show "$REF:$ESQUEMA" > "$ANTERIOR"
  echo "Comparando $ESQUEMA con el de $REF"
  # diff sale con 1 si encuentra cambios que rompen; los cambios compatibles solo se listan
  npx --no-install graphql-inspector diff "$ANTERIOR" "$ESQUEMA" || ESTADO=1
done

exit "$ESTADO"
