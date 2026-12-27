#!/usr/bin/env bash
# Device-free checks shared by local development and pre-merge CI.
set -euo pipefail
E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="${E2E_VENV:-$E2E_DIR/.venv}/bin/python"
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

dryrun() {
  "$PYTHON" -m robot --dryrun --variable "PLATFORM:$1" \
    --console quiet --log NONE --report NONE --outputdir "$OUT/$1" "$E2E_DIR/tests"
}

# The three share nothing, so they run at once. Each prints its lines as they come, under its name:
# a job that hangs until the CI timeout has still shown how far it and the others got.
job() {
  local name=$1
  shift
  { if "$@" 2>&1; then echo passed; else echo FAILED; false; fi; } |
    while IFS= read -r line; do printf '[%s] %s\n' "$name" "$line"; done
}
export PYTHONUNBUFFERED=1
job pytest "$PYTHON" -m pytest "$E2E_DIR/tools" -q & pytest=$!
job android dryrun android & android=$!
job ios dryrun ios & ios=$!

failed=0
for pid in "$pytest" "$android" "$ios"; do
  wait "$pid" || failed=1
done
exit "$failed"
