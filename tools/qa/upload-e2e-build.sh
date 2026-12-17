#!/usr/bin/env bash
# tools/qa/upload-e2e-build.sh
# Uploads an E2E build to BrowserStack and prints its bs:// app id on stdout.
# Progress goes to stderr, so a caller can capture the id directly.
#
#   tools/qa/upload-e2e-build.sh <android|ios> <artifact.apk|artifact.ipa>
#
# The custom id is the one e2e/tools/browserstack.sh derives (content hash), so a build
# uploaded here is reused by a later manual run of the same file, and the other way round.
# An .ipa must already be patched by tools/qa/patch-ipa-for-browserstack.sh.
set -euo pipefail

PLATFORM="${1:-}"
ARTIFACT="${2:-}"
USAGE="usage: tools/qa/upload-e2e-build.sh <android|ios> <artifact.apk|artifact.ipa>"

case "$PLATFORM:$ARTIFACT" in
  android:*.apk | ios:*.ipa) ;;
  *) echo "$USAGE" >&2; exit 2 ;;
esac
[[ -f "$ARTIFACT" ]] || { echo "artifact not found: $ARTIFACT" >&2; exit 2; }
: "${BROWSERSTACK_USERNAME:?BROWSERSTACK_USERNAME is required}"
: "${BROWSERSTACK_ACCESS_KEY:?BROWSERSTACK_ACCESS_KEY is required}"

HASH=$({ sha256sum "$ARTIFACT" 2>/dev/null || shasum -a 256 "$ARTIFACT"; } | cut -c1-16)
CUSTOM_ID="pera-rn-e2e-$PLATFORM-$HASH"

REUSED=$(curl --silent --connect-timeout 30 --max-time 60 -u "$BROWSERSTACK_USERNAME:$BROWSERSTACK_ACCESS_KEY" \
  "https://api-cloud.browserstack.com/app-automate/recent_apps/$CUSTOM_ID" |
  jq -r 'if type == "array" then .[0].app_url // empty else empty end' 2>/dev/null || true)
if [[ "$REUSED" =~ ^bs://[A-Za-z0-9]+$ ]]; then
  echo "--- $(basename "$ARTIFACT") is already on BrowserStack as $REUSED" >&2
  printf '%s\n' "$REUSED"
  exit 0
fi

echo "--- Uploading $(basename "$ARTIFACT") to BrowserStack" >&2
# Inside `if !`: a bare assignment would exit on the HTTP error and drop the body, the only
# text that says why (bad key, app quota, oversized artifact).
if ! RESPONSE=$(curl --silent --show-error --fail-with-body --connect-timeout 30 \
  -u "$BROWSERSTACK_USERNAME:$BROWSERSTACK_ACCESS_KEY" \
  -X POST https://api-cloud.browserstack.com/app-automate/upload \
  -F "file=@$ARTIFACT" -F "custom_id=$CUSTOM_ID"); then
  echo "BrowserStack upload failed: $RESPONSE" >&2
  exit 1
fi
APP=$(printf '%s' "$RESPONSE" | jq -r '.app_url // empty' 2>/dev/null || true)
[[ "$APP" =~ ^bs://[A-Za-z0-9]+$ ]] || { echo "the upload returned no usable app_url: $RESPONSE" >&2; exit 1; }
printf '%s\n' "$APP"
