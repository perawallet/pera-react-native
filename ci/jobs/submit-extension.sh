#!/usr/bin/env bash
set -euo pipefail

# Mirrors bitrise.yml's submit-extension pipeline: ask the Chrome Web Store
# whether this stable tag still has to go to review, build and sign it only
# then, and submit that package. A person starts it once mobile ships the
# version; see docs/RELEASE.md.

if [ "${CI_UPLOADS_ENABLED:-false}" != "true" ]; then
  echo "pera-ci: uploads are disabled for this pipeline, so nothing can be submitted" >&2
  exit 1
fi

source ci/jobs/lib/toolchain.sh
use_pinned_node

# main's copy of the tool, not the tag's: a stable tag can be older than a fix to it.
SUBMIT_TOOLS=$(mktemp -d)
git archive origin/main tools/release | tar -x -C "$SUBMIT_TOOLS"

# The tool asks origin for the tag, but origin here is the daemon's private
# mirror, which the job user can't read. Only the tool gets GitHub instead.
submit() {
  local count="${GIT_CONFIG_COUNT:-0}" origin
  origin=$(git remote get-url origin)
  env GIT_CONFIG_COUNT=$((count + 1)) \
    "GIT_CONFIG_KEY_$count=url.${PUBLIC_REPO_URL:-https://github.com/perawallet/pera-react-native.git}.insteadOf" \
    "GIT_CONFIG_VALUE_$count=$origin" \
    node "$SUBMIT_TOOLS/tools/release/submit-chrome-web-store.mjs" "${CI_TAG#v}" "$@"
}

NEEDED=$(submit)
if [ "$NEEDED" != "true" ]; then
  exit 0
fi

# Leaves the signed package in $PACKAGE. It uploads nothing itself: that is for rc tags.
source ci/jobs/web.sh
submit "$PACKAGE"
