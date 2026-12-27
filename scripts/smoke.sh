#!/usr/bin/env bash
# Smoke-test a running Mission Control stack (local or Docker).
#
# Checks:
#   1. GET /api/health            -> 200
#   2. GET /api/auth/status       -> 200 and JSON has setup_required + local_enabled
#   3. GET /api/mc/overview       -> 401 without a bearer token
#   4. GET / (web)                -> 200 and HTML
#
# Env: API_URL (http://localhost:4100), WEB_URL (http://localhost:3100),
#      SMOKE_RETRIES (20), SMOKE_SLEEP (1 second).
set -euo pipefail

API_URL="${API_URL:-http://localhost:4100}"
WEB_URL="${WEB_URL:-http://localhost:3100}"
RETRIES="${SMOKE_RETRIES:-20}"
SLEEP="${SMOKE_SLEEP:-1}"

command -v curl >/dev/null 2>&1 || { echo "error: curl is required" >&2; exit 1; }

fail() { printf 'FAIL %s\n' "$*" >&2; exit 1; }
pass() { printf 'ok   %s\n' "$*"; }

# wait_for <url> <label> [follow_redirects]
wait_for() {
  url="$1"
  label="$2"
  follow="${3:-}"
  i=0
  while [ "$i" -lt "$RETRIES" ]; do
    if [ "$follow" = "follow" ]; then
      if curl -fsSL --max-time 5 -o /dev/null "$url" 2>/dev/null; then
        return 0
      fi
    else
      if curl -fsS --max-time 5 -o /dev/null "$url" 2>/dev/null; then
        return 0
      fi
    fi
    i=$((i + 1))
    if [ "$i" -ge "$RETRIES" ]; then
      fail "$label not reachable at $url after $RETRIES attempts"
    fi
    sleep "$SLEEP"
  done
}

printf '==> API %s\n' "$API_URL"
wait_for "$API_URL/api/health" "API health"
pass "API health (GET /api/health)"

AUTH_BODY="$(curl -fsS --max-time 5 "$API_URL/api/auth/status")"
case "$AUTH_BODY" in
  *'"setup_required"'*) : ;;
  *) fail "GET /api/auth/status is missing setup_required: $AUTH_BODY" ;;
esac
case "$AUTH_BODY" in
  *'"local_enabled"'*) : ;;
  *) fail "GET /api/auth/status is missing local_enabled: $AUTH_BODY" ;;
esac
pass "API auth status (local auth + setup state)"

STATUS="$(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' "$API_URL/api/mc/overview" || true)"
if [ "$STATUS" != "401" ]; then
  fail "GET /api/mc/overview without a token returned HTTP $STATUS (expected 401)"
fi
pass "API auth guard (GET /api/mc/overview without token -> 401)"

printf '==> Web %s\n' "$WEB_URL"
wait_for "$WEB_URL/" "Web root" follow
HTML="$(curl -fsSL --max-time 5 "$WEB_URL/" || true)"
if printf '%s' "$HTML" | grep -qi '<html'; then
  pass "Web shell (GET /)"
else
  fail "GET / returned no HTML"
fi

printf 'Smoke checks passed (API %s, web %s).\n' "$API_URL" "$WEB_URL"
