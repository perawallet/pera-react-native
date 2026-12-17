#!/usr/bin/env bash
# tools/qa/check-e2e-build.sh
# Fails unless the build's JS bundle has the E2E fixture deeplink compiled in.
#
#   tools/qa/check-e2e-build.sh <artifact.apk|artifact.ipa>
#
# Without E2E_FIXTURES=1 at bundle time Metro swaps the fixture handler for a stub
# (apps/mobile/metro-build-gates.js), and every case then falls through to Home. A restored
# build cache can bring that back silently, so the E2E build checks its own output before upload.
set -euo pipefail

ARTIFACT="${1:-}"
MARKER='perawallet://app/dev/e2e-fixture'

case "$ARTIFACT" in
  *.apk) BUNDLE_GLOB='assets/index.android.bundle' ;;
  *.ipa) BUNDLE_GLOB='Payload/*.app/main.jsbundle' ;;
  *) echo "usage: tools/qa/check-e2e-build.sh <artifact.apk|artifact.ipa>" >&2; exit 2 ;;
esac
[[ -f "$ARTIFACT" ]] || { echo "artifact not found: $ARTIFACT" >&2; exit 2; }

# Piping unzip into `grep -q` would SIGPIPE it under pipefail, so count instead.
COUNT=$(unzip -p "$ARTIFACT" "$BUNDLE_GLOB" 2>/dev/null | grep -a -c -F "$MARKER" || true)
if [[ "${COUNT:-0}" -eq 0 ]]; then
  echo "$ARTIFACT has no E2E fixture deeplink in its JS bundle: it was built without E2E_FIXTURES=1, or the bundle was not found." >&2
  exit 1
fi
echo "--- $(basename "$ARTIFACT") has the E2E fixture deeplink" >&2
