#!/usr/bin/env bash
# Checks the role gate against a running server, status codes only.
#   ./scripts/smoke-auth.sh http://localhost:3100
# Demo passwords equal their handles. Optional overrides:
#   SMOKE_OWNER_HANDLE, SMOKE_OWNER_PASSWORD, SMOKE_OPS_HANDLE, SMOKE_OPS_PASSWORD.
set -uo pipefail

BASE=${1:?usage: smoke-auth.sh <base-url>}
OWNER_HANDLE=${SMOKE_OWNER_HANDLE:-owner@shiba.test}
OPS_HANDLE=${SMOKE_OPS_HANDLE:-ops-alice}
OWNER_PASSWORD=${SMOKE_OWNER_PASSWORD:-$OWNER_HANDLE}
OPS_PASSWORD=${SMOKE_OPS_PASSWORD:-$OPS_HANDLE}

failures=0

status() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@"
}

expect() {
  local label=$1 want=$2 got=$3
  if [ "$got" = "$want" ]; then
    echo "ok    $label ($got)"
  else
    echo "FAIL  $label: expected $want, got $got"
    failures=$((failures + 1))
  fi
}

cookie_for() {
  curl -s -o /dev/null -D - --max-time 20 -X POST "$BASE/api/sign-in" \
    --data-urlencode "handle=$1" --data-urlencode "password=$2" |
    tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \(shiba_session=[^;]*\).*/\1/p' | head -1
}

expect "GET /ops, no cookie" 307 "$(status "$BASE/ops")"
expect "GET /app, no cookie" 307 "$(status "$BASE/app")"
expect "GET /ops/anything, no cookie" 307 "$(status "$BASE/ops/anything")"
expect "GET /api/app/summary, no cookie" 401 "$(status "$BASE/api/app/summary")"
expect "GET /api/ops/whoami, no cookie" 401 "$(status "$BASE/api/ops/whoami")"
expect "GET /ops, forged cookie" 307 "$(status -H 'Cookie: shiba_session=forged.value' "$BASE/ops")"
expect "GET /sign-in is open" 200 "$(status "$BASE/sign-in")"
expect "GET /api/health is open" 200 "$(status "$BASE/api/health")"

owner_cookie=$(cookie_for "$OWNER_HANDLE" "$OWNER_PASSWORD")
if [ -z "$owner_cookie" ]; then
  echo "FAIL  owner sign-in returned no session cookie"
  failures=$((failures + 1))
else
  expect "GET /app, owner" 200 "$(status -H "Cookie: $owner_cookie" "$BASE/app")"
  expect "GET /ops, owner" 307 "$(status -H "Cookie: $owner_cookie" "$BASE/ops")"
  expect "GET /api/app/summary, owner" 200 "$(status -H "Cookie: $owner_cookie" "$BASE/api/app/summary")"
  expect "GET /api/ops/whoami, owner" 403 "$(status -H "Cookie: $owner_cookie" "$BASE/api/ops/whoami")"
fi

ops_cookie=$(cookie_for "$OPS_HANDLE" "$OPS_PASSWORD")
if [ -z "$ops_cookie" ]; then
  echo "FAIL  ops sign-in returned no session cookie"
  failures=$((failures + 1))
else
  expect "GET /ops, ops" 200 "$(status -H "Cookie: $ops_cookie" "$BASE/ops")"
  expect "GET /app, ops" 307 "$(status -H "Cookie: $ops_cookie" "$BASE/app")"
  expect "GET /api/app/summary, ops" 403 "$(status -H "Cookie: $ops_cookie" "$BASE/api/app/summary")"
fi

if [ -z "${SMOKE_OPS_HANDLE:-}" ]; then
  bob_cookie=$(cookie_for ops-bob ops-bob)
  if [ -z "$bob_cookie" ]; then
    echo "FAIL  ops-bob sign-in returned no session cookie"
    failures=$((failures + 1))
  else
    expect "GET /ops, ops-bob" 200 "$(status -H "Cookie: $bob_cookie" "$BASE/ops")"
  fi
fi

[ "$failures" -eq 0 ] && echo "auth smoke passed" || { echo "$failures check(s) failed"; exit 1; }
