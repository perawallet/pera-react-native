#!/usr/bin/env bash
# tools/qa/dispatch-e2e.sh
# Starts the "E2E / BrowserStack" GitHub workflow against freshly uploaded E2E builds.
#
# Env:
#   ANDROID_E2E_APP, IOS_E2E_APP   bs:// ids; either may be empty (that platform is skipped)
#   E2E_DISPATCH_GITHUB_TOKEN      fine-grained token with Actions write on this repository
#   E2E_DISPATCH_REF               branch the workflow runs from (default main)
#   GITHUB_API_URL                 default https://api.github.com
#
# No `set -x` here, and the token only ever goes in a header file, never on a command line.
set -euo pipefail

ANDROID_APP="${ANDROID_E2E_APP:-}"
IOS_APP="${IOS_E2E_APP:-}"
: "${E2E_DISPATCH_GITHUB_TOKEN:?E2E_DISPATCH_GITHUB_TOKEN is required}"
REF="${E2E_DISPATCH_REF:-main}"
API="${GITHUB_API_URL:-https://api.github.com}"

if [[ -z "$ANDROID_APP$IOS_APP" ]]; then
  echo "No E2E build was uploaded for either platform, so there is nothing to run." >&2
  exit 1
fi
for app in "$ANDROID_APP" "$IOS_APP"; do
  if [[ -n "$app" && ! "$app" =~ ^bs://[A-Za-z0-9]+$ ]]; then
    echo "Expected a bs:// app id, got: $app" >&2
    exit 2
  fi
done

WORK_DIR=$(mktemp -d)
trap 'rm -rf "$WORK_DIR"' EXIT
printf 'Authorization: Bearer %s\n' "$E2E_DISPATCH_GITHUB_TOKEN" >"$WORK_DIR/headers"

BODY=$(jq -cn --arg ref "$REF" --arg android "$ANDROID_APP" --arg ios "$IOS_APP" \
  '{ref: $ref, inputs: {android_app: $android, ios_app: $ios, profile: "full"}}')

STATUS=$(curl --silent --show-error --connect-timeout 30 --max-time 60 --output "$WORK_DIR/response" --write-out '%{http_code}' \
  -X POST "$API/repos/perawallet/pera-react-native/actions/workflows/e2e-browserstack.yml/dispatches" \
  -H @"$WORK_DIR/headers" \
  -H 'Accept: application/vnd.github+json' \
  -H 'X-GitHub-Api-Version: 2022-11-28' \
  -d "$BODY") || STATUS=000
if [[ "$STATUS" != 204 ]]; then
  echo "Dispatching the E2E workflow failed (HTTP $STATUS): $(cat "$WORK_DIR/response" 2>/dev/null)" >&2
  exit 1
fi
echo "--- Dispatched E2E / BrowserStack on $REF (android: ${ANDROID_APP:-none}, ios: ${IOS_APP:-none})" >&2
