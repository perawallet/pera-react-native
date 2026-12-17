#!/usr/bin/env bash
set -uo pipefail

# The nightly device run starts only if this call does, so it has to send the right ids, accept
# a single platform when the other build failed, and keep the token out of the output. curl is stubbed.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/qa/dispatch-e2e.sh"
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
# Records the arguments, the body and the header file's content, then answers with $STUB_STATUS.
cat >"$TMP/bin/curl" <<'STUB'
#!/usr/bin/env bash
out=""
while [ $# -gt 0 ]; do
    case "$1" in
        --output) out="$2"; shift ;;
        -H) case "$2" in @*) cat "${2#@}" >>"$STUB_LOG" ;; *) echo "H:$2" >>"$STUB_LOG" ;; esac; shift ;;
        -d) echo "BODY:$2" >>"$STUB_LOG"; shift ;;
        http*) echo "URL:$1" >>"$STUB_LOG" ;;
    esac
    shift
done
[ -n "$out" ] && printf '%s' "${STUB_BODY:-}" >"$out"
printf '%s' "${STUB_STATUS:-204}"
STUB
chmod +x "$TMP/bin/curl"
export STUB_LOG="$TMP/curl.log"

run() { # then env assignments; sets $status and $output (stdout and stderr)
    : >"$STUB_LOG"
    output=$(env -i PATH="$TMP/bin:$PATH" STUB_LOG="$STUB_LOG" E2E_DISPATCH_GITHUB_TOKEN=secret-token "$@" bash "$SCRIPT" 2>&1)
    status=$?
}

run ANDROID_E2E_APP=bs://abc IOS_E2E_APP=bs://def
check "both ids dispatch" 0 "$status"
check "it posts to the workflow's dispatch endpoint" 1 \
    "$(grep -c 'URL:https://api.github.com/repos/perawallet/pera-react-native/actions/workflows/e2e-browserstack.yml/dispatches' "$STUB_LOG")"
check "it sends the token as a bearer header" 1 "$(grep -c '^Authorization: Bearer secret-token$' "$STUB_LOG")"
check "it runs from main" '"ref":"main"' "$(grep -o '"ref":"main"' "$STUB_LOG")"
check "it sends both ids and the full profile" \
    '{"ref":"main","inputs":{"android_app":"bs://abc","ios_app":"bs://def","profile":"full"}}' \
    "$(sed -n 's/^BODY://p' "$STUB_LOG")"
check "the token is not printed" 0 "$(grep -c 'secret-token' <<<"$output")"

run ANDROID_E2E_APP=bs://abc IOS_E2E_APP=
check "one platform is enough" 0 "$status"
check "the other platform is sent empty" '"ios_app":""' "$(grep -o '"ios_app":""' "$STUB_LOG")"

run IOS_E2E_APP=bs://def E2E_DISPATCH_REF=release
check "another ref can be chosen" '"ref":"release"' "$(grep -o '"ref":"release"' "$STUB_LOG")"

run ANDROID_E2E_APP= IOS_E2E_APP=
check "no ids at all fails" 1 "$status"
check "nothing is sent without ids" 0 "$(wc -c <"$STUB_LOG" | tr -d ' ')"

run ANDROID_E2E_APP='bs://abc"}' 
check "a malformed id is refused" 2 "$status"
check "nothing is sent for a malformed id" 0 "$(wc -c <"$STUB_LOG" | tr -d ' ')"

run ANDROID_E2E_APP=bs://abc STUB_STATUS=404 STUB_BODY='{"message":"Not Found"}'
check "a non-204 answer fails" 1 "$status"
check "the answer is reported" 1 "$(grep -c 'HTTP 404' <<<"$output")"
check "a failure doesn't print the token either" 0 "$(grep -c 'secret-token' <<<"$output")"

output=$(env -i PATH="$TMP/bin:$PATH" STUB_LOG="$STUB_LOG" ANDROID_E2E_APP=bs://abc bash "$SCRIPT" 2>&1)
check "a missing token fails" 1 "$?"

if [ "$failures" -gt 0 ]; then
    echo "dispatch-e2e: ${failures} failure(s)"
    exit 1
fi
echo "dispatch-e2e: all checks passed"
