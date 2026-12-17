#!/usr/bin/env bash
set -uo pipefail

# The E2E build's id is handed to the device run, so stdout must carry the bs:// id and
# nothing else, and a failed upload must never look like one. curl is stubbed.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/qa/upload-e2e-build.sh"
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

mkdir -p "$TMP/bin"
# The stub answers the lookup with $STUB_RECENT and the upload with $STUB_UPLOAD (exit $STUB_UPLOAD_EXIT).
cat >"$TMP/bin/curl" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$STUB_LOG"
case "$*" in
    *recent_apps*) printf '%s' "$STUB_RECENT" ;;
    *app-automate/upload*) printf '%s' "$STUB_UPLOAD"; exit "${STUB_UPLOAD_EXIT:-0}" ;;
esac
STUB
chmod +x "$TMP/bin/curl"

printf 'apk' >"$TMP/app.apk"
printf 'ipa' >"$TMP/app.ipa"
export STUB_LOG="$TMP/curl.log"
run() { # then env assignments; sets $out, $err, $status
    : >"$STUB_LOG"
    out=$(env PATH="$TMP/bin:$PATH" BROWSERSTACK_USERNAME=u BROWSERSTACK_ACCESS_KEY=k "$@" 2>"$TMP/err")
    status=$?
    err=$(cat "$TMP/err")
}

run STUB_RECENT='[{"app_url":"bs://reused1"}]' bash "$SCRIPT" android "$TMP/app.apk"
check "a build already on BrowserStack is reused" "bs://reused1" "$out"
check "a reused build is not uploaded again" 0 "$(grep -c 'app-automate/upload' "$STUB_LOG")"
check "it looks the build up under the platform and content id" 1 \
    "$(grep -c 'recent_apps/pera-rn-e2e-android-[0-9a-f]\{16\}' "$STUB_LOG")"

run STUB_RECENT='[{"app_url":"junk"}]' STUB_UPLOAD='{"app_url":"bs://fresh3"}' bash "$SCRIPT" android "$TMP/app.apk"
check "a malformed id in the lookup is not reused" "bs://fresh3" "$out"

run STUB_RECENT='{"error":"none"}' STUB_UPLOAD='{"app_url":"bs://fresh2"}' bash "$SCRIPT" ios "$TMP/app.ipa"
check "a new build is uploaded and its id printed" "bs://fresh2" "$out"
check "stdout is the id alone" 0 "$status"
check "progress goes to stderr" 1 "$(grep -c 'Uploading' <<<"$err")"

run STUB_RECENT='[]' STUB_UPLOAD='{"error":"quota"}' STUB_UPLOAD_EXIT=22 bash "$SCRIPT" android "$TMP/app.apk"
check "an HTTP error fails" 1 "$status"
check "a failed upload prints no id" "" "$out"
check "the failure body reaches stderr" 1 "$(grep -c 'quota' <<<"$err")"

run STUB_RECENT='[]' STUB_UPLOAD='{"message":"ok"}' bash "$SCRIPT" android "$TMP/app.apk"
check "a response with no app_url fails" 1 "$status"

run STUB_RECENT='[]' STUB_UPLOAD='{"app_url":"not-an-id"}' bash "$SCRIPT" android "$TMP/app.apk"
check "a response that isn't a bs:// id fails" 1 "$status"

run STUB_RECENT='[]' bash "$SCRIPT" android "$TMP/app.ipa"
check "an .ipa on android is refused" 2 "$status"
run STUB_RECENT='[]' bash "$SCRIPT" ios "$TMP/app.apk"
check "an .apk on ios is refused" 2 "$status"
run STUB_RECENT='[]' bash "$SCRIPT" android "$TMP/missing.apk"
check "a missing file is refused" 2 "$status"
check "nothing is sent for a refused artifact" 0 "$(wc -l <"$STUB_LOG" | tr -d ' ')"

: >"$STUB_LOG"
out=$(env -u BROWSERSTACK_USERNAME PATH="$TMP/bin:$PATH" BROWSERSTACK_ACCESS_KEY=k bash "$SCRIPT" android "$TMP/app.apk" 2>/dev/null)
check "missing credentials fail" 1 "$?"

if [ "$failures" -gt 0 ]; then
    echo "upload-e2e-build: ${failures} failure(s)"
    exit 1
fi
echo "upload-e2e-build: all checks passed"
