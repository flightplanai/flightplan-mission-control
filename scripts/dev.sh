#!/usr/bin/env bash
# Run the API and the web panel locally without Docker.
#
# Usage: ./scripts/dev.sh
# Env overrides: API_PORT (4100), WEB_PORT (3100), FMC_DATA_DIR,
#                DATABASE_URL, PYTHON (python3), FMC_SKIP_INSTALL=1.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API_DIR="$ROOT/api"
WEB_DIR="$ROOT/web"
API_PORT="${API_PORT:-4100}"
WEB_PORT="${WEB_PORT:-3100}"
PYTHON_BIN="${PYTHON:-python3}"
SKIP_INSTALL="${FMC_SKIP_INSTALL:-0}"

say() { printf '==> %s\n' "$*"; }
fail() { printf 'error: %s\n' "$*" >&2; exit 1; }

command -v "$PYTHON_BIN" >/dev/null 2>&1 || fail "'$PYTHON_BIN' not found; install Python 3.12 or set PYTHON=..."
command -v node >/dev/null 2>&1 || fail "'node' not found; install Node.js 20"
command -v npm >/dev/null 2>&1 || fail "'npm' not found; install Node.js 20"
[ -d "$API_DIR" ] || fail "api/ not found under $ROOT"
[ -d "$WEB_DIR" ] || fail "web/ not found under $ROOT"
[ -f "$API_DIR/app/main.py" ] || fail "api/app/main.py not found; the API app is required for local dev"
[ -f "$WEB_DIR/package.json" ] || fail "web/package.json not found"

export FMC_DATA_DIR="${FMC_DATA_DIR:-$ROOT/.dev-data}"
export DATABASE_URL="${DATABASE_URL:-sqlite:///$FMC_DATA_DIR/mc.sqlite3}"
export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-http://localhost:$API_PORT}"
mkdir -p "$FMC_DATA_DIR"

# API: use a repo-root virtualenv so api/ stays clean for Docker builds.
VENV="$ROOT/.venv"
if [ ! -x "$VENV/bin/python" ] && [ "$SKIP_INSTALL" != "1" ]; then
  say "Creating Python virtualenv in .venv"
  "$PYTHON_BIN" -m venv "$VENV"
fi

if [ -x "$VENV/bin/python" ]; then
  PY="$VENV/bin/python"
else
  PY="$PYTHON_BIN"
fi

if ! "$PY" -c "import uvicorn" >/dev/null 2>&1; then
  if [ "$SKIP_INSTALL" = "1" ]; then
    fail "uvicorn is not installed in $PY and FMC_SKIP_INSTALL=1"
  fi
  say "Installing API dependencies into .venv"
  "$PY" -m pip install --upgrade pip >/dev/null
  if [ -f "$API_DIR/requirements.txt" ]; then
    "$PY" -m pip install -r "$API_DIR/requirements.txt"
  elif [ -f "$API_DIR/pyproject.toml" ]; then
    "$PY" -m pip install -e "$API_DIR"
  else
    fail "api/ needs requirements.txt or pyproject.toml"
  fi
fi

# Web: install dependencies only when node_modules is missing.
if [ ! -d "$WEB_DIR/node_modules" ]; then
  if [ "$SKIP_INSTALL" = "1" ]; then
    fail "web/node_modules is missing and FMC_SKIP_INSTALL=1"
  fi
  say "Installing web dependencies"
  (cd "$WEB_DIR" && if [ -f package-lock.json ]; then npm ci; else npm install; fi)
fi

pids=""
cleanup() {
  trap - EXIT INT TERM
  if [ -n "$pids" ]; then
    # shellcheck disable=SC2086
    kill $pids 2>/dev/null || true
    # shellcheck disable=SC2086
    wait $pids 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

say "API  http://localhost:$API_PORT  (FMC_DATA_DIR=$FMC_DATA_DIR)"
( cd "$API_DIR" && exec "$PY" -m uvicorn app.main:app --host 127.0.0.1 --port "$API_PORT" --reload ) &
API_PID=$!
pids="$pids $API_PID"

say "Web  http://localhost:$WEB_PORT"
( cd "$WEB_DIR" && exec env PORT="$WEB_PORT" NEXT_PUBLIC_API_URL="$NEXT_PUBLIC_API_URL" \
    npm run dev -- --port "$WEB_PORT" ) &
WEB_PID=$!
pids="$pids $WEB_PID"

say "Press Ctrl+C to stop."
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 1
done
say "A process exited; shutting down."
