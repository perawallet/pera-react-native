#!/usr/bin/env bash
set -uo pipefail

# Pins that any run that is not an explicit success raises the alert, the
# config check included, and that the alert path never goes quiet.

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/qa/notify-e2e-failure.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/notify-e2e.XXXXXX")"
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
contains() { case "$2" in *"$1"*) echo yes ;; *) echo no ;; esac; }

# run <config> <suite> <event> [extra env...]: stdout of a dry run
run() {
    local config="$1" suite="$2" event="$3"
    shift 3
    env -u SLACK_WEBHOOK_URL E2E_NOTIFY_DRY_RUN=1 E2E_CONFIG_RESULT="$config" E2E_RESULT="$suite" \
        E2E_EVENT="$event" E2E_RUN_URL="https://example.test/run/1" E2E_REF=main "$@" "$SCRIPT"
}

OUT=$(run success success schedule); STATUS=$?
check "a green night prints ok" "ok" "$OUT"
check "a green night exits 0" "0" "$STATUS"

OUT=$(run failure skipped schedule)
check "config failure on schedule says not configured" "yes" "$(contains 'is not configured' "$OUT")"
check "config failure names the app variables" "yes" "$(contains 'E2E_ANDROID_APP' "$OUT")"
check "config failure turns the card red" "yes" "$(contains '#ec0000' "$OUT")"

OUT=$(run failure skipped workflow_dispatch)
check "a rejected dispatch is a config-check failure without the schedule hint" "no" "$(contains 'is not configured' "$OUT")"
check "a rejected dispatch still says no device test ran" "yes" "$(contains 'config check' "$OUT")"

OUT=$(run success failure schedule)
check "suite failure says the suite failed" "yes" "$(contains 'suite failed' "$OUT")"

OUT=$(run success cancelled schedule)
check "cancelled run alerts as cancelled" "yes" "$(contains 'cancelled' "$OUT")"

OUT=$(run success skipped schedule)
check "skipped suite alerts as nothing ran" "yes" "$(contains 'Nothing ran' "$OUT")"

OUT=$(run "" "" schedule)
check "empty results are never green" "no" "$([ "$OUT" = ok ] && echo yes || echo no)"

OUT=$(run success failure schedule E2E_REF='fix/"quoted"')
check "payload stays valid JSON with quotes in the ref" "0" "$(printf '%s' "$OUT" | jq -e . >/dev/null 2>&1; echo $?)"
check "payload links the run" "yes" "$(contains 'https://example.test/run/1' "$OUT")"

# Without a webhook a failing run must not exit 0.
ERR=$(env -u SLACK_WEBHOOK_URL -u E2E_NOTIFY_DRY_RUN E2E_CONFIG_RESULT=failure E2E_RESULT=skipped E2E_EVENT=schedule "$SCRIPT" 2>&1 >/dev/null); STATUS=$?
check "a failing run with no webhook exits 1" "1" "$STATUS"
check "the missing-webhook message names the variable" "yes" "$(contains 'SLACK_WEBHOOK_URL' "$ERR")"

# A stub curl records its arguments: the webhook URL must not appear in output,
# and a failed post must fail the script.
mkdir -p "$TMP/bin"
cat >"$TMP/bin/curl" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >"$TMP/curl-args"
cat >"$TMP/curl-body"
exit \${STUB_CURL_EXIT:-0}
STUB
chmod +x "$TMP/bin/curl"

SECRET="https://hooks.example.test/services/SECRET"
OUT=$(PATH="$TMP/bin:$PATH" E2E_NOTIFY_DRY_RUN=0 SLACK_WEBHOOK_URL="$SECRET" E2E_CONFIG_RESULT=failure E2E_RESULT=skipped E2E_EVENT=schedule "$SCRIPT" 2>&1); STATUS=$?
check "a failing run posts and exits 0" "0" "$STATUS"
check "the webhook is passed to curl" "yes" "$(contains "$SECRET" "$(cat "$TMP/curl-args")")"
check "the posted body is the payload" "yes" "$(contains 'RN E2E failed' "$(cat "$TMP/curl-body")")"
check "the webhook never reaches the output" "no" "$(contains "$SECRET" "$OUT")"

PATH="$TMP/bin:$PATH" E2E_NOTIFY_DRY_RUN=0 STUB_CURL_EXIT=22 SLACK_WEBHOOK_URL="$SECRET" E2E_CONFIG_RESULT=success E2E_RESULT=failure E2E_EVENT=schedule "$SCRIPT" >/dev/null 2>&1
check "a rejected post fails the script" "22" "$?"

rm -f "$TMP/curl-args"
PATH="$TMP/bin:$PATH" E2E_NOTIFY_DRY_RUN=0 SLACK_WEBHOOK_URL="$SECRET" E2E_CONFIG_RESULT=success E2E_RESULT=success "$SCRIPT" >/dev/null 2>&1
check "a green night posts nothing" "no" "$([ -e "$TMP/curl-args" ] && echo yes || echo no)"

[ "$failures" -eq 0 ] || { echo "$failures failed"; exit 1; }
echo "all passed"
