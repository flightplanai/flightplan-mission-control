#!/usr/bin/env bash
# Offline end-to-end demo of the fmc CLI + agent runtime + MCP proxy.
#
# Spins up scripts/fmc_mock_server.py on a free local port, then runs:
#   fmc init -> fmc login -> fmc agent enroll -> fmc agent run --once
#   -> fmc integration test flightplan -> fmc mcp serve (initialize, tools/list)
# and prints the resulting Mission Control state.
#
# Uses $FMC_BIN if set, otherwise `fmc` on PATH, otherwise creates a demo
# virtualenv at $FMC_DEMO_VENV (default: $TMPDIR/fmc-demo-venv) and installs
# ./agent and ./cli into it. All config files live in a throwaway workdir.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${PYTHON:-python3}"

if [[ -n "${FMC_BIN:-}" ]]; then
  FMC="${FMC_BIN}"
elif command -v fmc >/dev/null 2>&1; then
  FMC="$(command -v fmc)"
else
  VENV="${FMC_DEMO_VENV:-${TMPDIR:-/tmp}/fmc-demo-venv}"
  if [[ ! -x "${VENV}/bin/fmc" ]]; then
    echo "==> Creating demo virtualenv at ${VENV} (installs ./agent and ./cli)"
    "${PYTHON}" -m venv "${VENV}"
    "${VENV}/bin/python" -m pip install --quiet --upgrade pip
    "${VENV}/bin/python" -m pip install --quiet -e "${ROOT}/agent" -e "${ROOT}/cli"
  fi
  FMC="${VENV}/bin/fmc"
fi

if [[ -z "${FMC_MOCK_PORT:-}" ]]; then
  PORT="$("${PYTHON}" -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')"
else
  PORT="${FMC_MOCK_PORT}"
fi
API="http://127.0.0.1:${PORT}"

WORK="${FMC_DEMO_WORKDIR:-$(mktemp -d "${TMPDIR:-/tmp}/fmc-demo.XXXXXX")}"
mkdir -p "${WORK}"
CFG="${WORK}/config.json"
AGENT_CFG="${WORK}/agent.json"
MOCK_LOG="${WORK}/mock.log"
MOCK_PID=""

cleanup() {
  if [[ -n "${MOCK_PID}" ]] && kill -0 "${MOCK_PID}" 2>/dev/null; then
    kill "${MOCK_PID}" 2>/dev/null || true
    wait "${MOCK_PID}" 2>/dev/null || true
  fi
}
trap cleanup EXIT

echo "==> Starting mock Mission Control on ${API}"
"${PYTHON}" "${ROOT}/scripts/fmc_mock_server.py" --port "${PORT}" >"${MOCK_LOG}" 2>&1 &
MOCK_PID=$!

healthy=0
for _ in $(seq 1 50); do
  if "${PYTHON}" - "${API}" >/dev/null 2>&1 <<'PY'
import json
import sys
import urllib.request

with urllib.request.urlopen(sys.argv[1] + "/api/health", timeout=1) as resp:
    assert json.load(resp)["status"] == "ok"
PY
  then
    healthy=1
    break
  fi
  sleep 0.1
done
if [[ "${healthy}" -ne 1 ]]; then
  echo "error: mock server did not become healthy; see ${MOCK_LOG}" >&2
  cat "${MOCK_LOG}" >&2 || true
  exit 1
fi

echo "==> fmc init"
"${FMC}" init --config "${CFG}" --api-url "${API}" --force

echo "==> fmc login (demo credentials; the mock accepts any password)"
"${FMC}" login --config "${CFG}" --email demo@example.com --password demo

echo "==> fmc agent enroll"
"${FMC}" agent enroll --config "${CFG}" --name demo-agent --role demo --handler echo --output "${AGENT_CFG}"

echo "==> fmc agent run --once (FMC_PROCESS_BACKLOG=true answers the seeded chat message)"
FMC_PROCESS_BACKLOG=true "${FMC}" agent run --config "${AGENT_CFG}" --once

echo "==> fmc integration test flightplan"
"${FMC}" integration test flightplan --config "${CFG}"

echo "==> fmc mcp serve (initialize + tools/list)"
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | "${FMC}" mcp serve --config "${CFG}"

echo "==> Resulting Mission Control state"
"${PYTHON}" - "${API}" <<'PY'
import json
import sys
import urllib.request

with urllib.request.urlopen(sys.argv[1] + "/__state", timeout=2) as resp:
    state = json.load(resp)
print("agents:", [(a["name"], a["status"]) for a in state["agents"]])
print("tasks:", [(t["title"], t["status"], (t.get("result") or "")[:60]) for t in state["tasks"]])
print("messages:", [(m["sender_type"], m["body"][:70]) for m in state["messages"]])
print("approvals:", len(state["approvals"]))
PY

echo
echo "==> Config file permissions (tokens are 0600)"
"${PYTHON}" - "${CFG}" "${AGENT_CFG}" <<'PY'
import os
import stat
import sys

for path in sys.argv[1:]:
    print("%s  %s" % (stat.filemode(os.stat(path).st_mode), path))
PY

echo
echo "==> Demo complete (workdir: ${WORK})"
