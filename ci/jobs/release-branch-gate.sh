#!/usr/bin/env bash
set -euo pipefail

# A tag can rewrite this script, so it stops a mistaken tag only; see ci/README.md.

COMMIT=$(git rev-parse "${CI_SHA:-HEAD}^{commit}")

SHALLOW=""
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
  SHALLOW=yes
fi
git fetch --quiet --no-tags --prune ${SHALLOW:+--unshallow} origin \
  "+refs/heads/main:refs/remotes/origin/main" \
  "+refs/heads/support/*:refs/remotes/origin/support/*" || {
  echo "Could not fetch main and the support branches from origin to check the commit against." >&2
  exit 1
}

if [ -z "$(git for-each-ref --contains "$COMMIT" --format='%(refname)' refs/remotes/origin/main refs/remotes/origin/support/)" ]; then
  echo "$COMMIT is not on main or a support branch; refusing to build it with signing material." >&2
  exit 1
fi
echo "$COMMIT is on a reviewed branch."
