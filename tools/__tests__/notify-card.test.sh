#!/usr/bin/env bash
set -uo pipefail

# The links on the release card ci/jobs/notify.sh posts to Slack.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

# Uploads stay off, so the card is printed and never posted.
card_row() { # $1 row label, then the job's variables
    local label="$1"
    shift
    (cd "$ROOT_DIR" && env CI_TAG=v8.1.0-alpha.1 CARD_ROWS=staging CI_RUN_ID=7 CI_UPLOADS_ENABLED=false "$@" \
        bash ci/jobs/notify.sh) | sed '$d' |
        jq -r '.attachments[0].blocks[0].text.text' | grep -F "*$label*"
}

RUN=CI_RUN_URL=https://console.example.com/#/builds/7
check "an Android build links its Firebase page" \
    "✅  *Android staging*  →  not uploaded  ·  <https://console.example.com/#/builds/7?job=android-staging|Build>  ·  <https://firebase.example/r/1|APK>" \
    "$(card_row "Android staging" "$RUN" CI_JOB_STATUS_ANDROID_STAGING=success CI_OUT_ANDROID_STAGING_INSTALL_URL=https://firebase.example/r/1)"
check "the extension links its zip in the console" \
    "✅  *Web staging*  →  not uploaded  ·  <https://console.example.com/#/builds/7?job=web-staging|Build>  ·  <https://console.example.com/api/builds/7/artifacts/ext.zip|Zip>" \
    "$(card_row "Web staging" "$RUN" CI_JOB_STATUS_WEB_STAGING=success CI_OUT_WEB_STAGING_ARTIFACT=ext.zip)"
check "a masked Firebase page is not linked" \
    "✅  *Android staging*  →  not uploaded  ·  <https://console.example.com/#/builds/7?job=android-staging|Build>" \
    "$(card_row "Android staging" "$RUN" CI_JOB_STATUS_ANDROID_STAGING=success 'CI_OUT_ANDROID_STAGING_INSTALL_URL=https://firebase.example/***/r/1')"
check "a failed build links only its log" \
    "❌  *iOS staging*  →  not uploaded  ·  <https://console.example.com/#/builds/7?job=ios-staging|Build>" \
    "$(card_row "iOS staging" "$RUN" CI_JOB_STATUS_IOS_STAGING=failure)"
check "a build this host skips has no links" \
    "⏭  *iOS staging*  →  not built on this host" \
    "$(card_row "iOS staging" "$RUN" CI_JOB_STATUS_IOS_STAGING=skipped CI_JOB_HOST_SKIPPED_IOS_STAGING=true)"
check "without a console address the row stays as it was" \
    "✅  *Web staging*  →  not uploaded" \
    "$(card_row "Web staging" CI_JOB_STATUS_WEB_STAGING=success CI_OUT_WEB_STAGING_ARTIFACT=ext.zip)"

if [ "$failures" -gt 0 ]; then
    echo "${failures} case(s) failed"
    exit 1
fi
echo "all cases passed"
