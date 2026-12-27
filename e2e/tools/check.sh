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

# The three share nothing, so they run at once and report in order, each with its own output.
"$PYTHON" -m pytest "$E2E_DIR/tools" -q >"$OUT/pytest.log" 2>&1 & pytest=$!
dryrun android >"$OUT/android.log" 2>&1 & android=$!
dryrun ios >"$OUT/ios.log" 2>&1 & ios=$!

failed=0
for name in pytest android ios; do
  if wait "${!name}"; then result=passed; else result=FAILED failed=1; fi
  cat "$OUT/$name.log"
  echo "$name $result"
done
exit "$failed"
