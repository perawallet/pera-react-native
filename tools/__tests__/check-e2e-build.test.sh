#!/usr/bin/env bash
set -uo pipefail

# An E2E build bundled without E2E_FIXTURES=1 stubs the fixture deeplink and every case then
# lands on Home, so the build checks its own bundle before it is uploaded.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/qa/check-e2e-build.sh"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

archive() { # $1 output  $2 path inside  $3 content
    local dir="$TMP/work-$RANDOM"
    mkdir -p "$dir/$(dirname "$2")"
    printf '\x00\x01%s\x02' "$3" >"$dir/$2"
    (cd "$dir" && zip -qr "$1" .)
}

archive "$TMP/with.apk" assets/index.android.bundle 'x perawallet://app/dev/e2e-fixture y'
archive "$TMP/without.apk" assets/index.android.bundle 'x perawallet://app/other y'
archive "$TMP/nobundle.apk" assets/other.bin 'perawallet://app/dev/e2e-fixture'
archive "$TMP/with.ipa" Payload/Pera.app/main.jsbundle 'x perawallet://app/dev/e2e-fixture y'
archive "$TMP/without.ipa" Payload/Pera.app/main.jsbundle 'nothing here'

bash "$SCRIPT" "$TMP/with.apk" 2>/dev/null
check "an apk whose bundle has the fixture deeplink passes" 0 "$?"
bash "$SCRIPT" "$TMP/without.apk" 2>/dev/null
check "an apk with a stubbed bundle fails" 1 "$?"
bash "$SCRIPT" "$TMP/nobundle.apk" 2>/dev/null
check "an apk with no bundle at the expected path fails" 1 "$?"
bash "$SCRIPT" "$TMP/with.ipa" 2>/dev/null
check "an ipa whose bundle has the fixture deeplink passes" 0 "$?"
bash "$SCRIPT" "$TMP/without.ipa" 2>/dev/null
check "an ipa with a stubbed bundle fails" 1 "$?"
bash "$SCRIPT" "$TMP/missing.apk" 2>/dev/null
check "a missing file is refused" 2 "$?"
bash "$SCRIPT" "$TMP/with.zip" 2>/dev/null
check "another artifact type is refused" 2 "$?"

if [ "$failures" -gt 0 ]; then
    echo "check-e2e-build: ${failures} failure(s)"
    exit 1
fi
echo "check-e2e-build: all checks passed"
