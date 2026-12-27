#!/usr/bin/env bash
# Install the fmc CLI and fmc-agent runtime into an isolated virtualenv.
#
# Usage:
#   scripts/install-agent.sh [--prefix DIR]      # default: ~/.local/share/fmc/venv
#   FMC_VENV=/path/to/venv scripts/install-agent.sh
#   PYTHON=python3.12 scripts/install-agent.sh
#
# The virtualenv never touches the repository tree, so the git working copy
# stays clean. Both packages are installed in editable mode from this checkout.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${PYTHON:-python3}"
VENV="${FMC_VENV:-${HOME}/.local/share/fmc/venv}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix)
      VENV="${2:?--prefix needs a directory}"
      shift 2
      ;;
    --prefix=*)
      VENV="${1#*=}"
      shift
      ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

if ! command -v "${PYTHON}" >/dev/null 2>&1; then
  echo "error: ${PYTHON} not found; set PYTHON to a Python 3.9+ interpreter" >&2
  exit 1
fi

echo "==> Installing fmc and fmc-agent into ${VENV}"
"${PYTHON}" -m venv "${VENV}"
"${VENV}/bin/python" -m pip install --quiet --upgrade pip
"${VENV}/bin/python" -m pip install --quiet -e "${ROOT}/agent" -e "${ROOT}/cli"

echo
echo "Installed:"
echo "  ${VENV}/bin/fmc        ($("${VENV}/bin/fmc" --version))"
echo "  ${VENV}/bin/fmc-agent  ($("${VENV}/bin/fmc-agent" --version))"
echo
echo "Add to PATH (e.g. in ~/.zshrc or ~/.bashrc):"
echo "  export PATH=\"${VENV}/bin:\$PATH\""
echo
echo "Next steps:"
echo "  fmc init --api-url http://localhost:4100"
echo "  fmc login --email you@example.com"
echo "  fmc agent enroll --name my-agent"
echo "  fmc agent run"
