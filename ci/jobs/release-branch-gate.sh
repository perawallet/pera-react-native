#!/usr/bin/env bash
set -euo pipefail

# The signing jobs wait for this one, so a tag on a commit that neither main nor
# a support branch on origin contains builds nothing. This script runs from the
# tagged checkout, so a hostile tag can edit it: it stops a mistaken tag, and
# only the daemon checking ancestry itself stops a deliberate one.

COMMIT=$(git rev-parse "${CI_SHA:-HEAD}^{commit}")

SHALLOW=""
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
  SHALLOW=yes
fi
git fetch --quiet --no-tags --prune ${SHALLOW:+--unshallow} origin \
  "+refs/heads/main:refs/remotes/origin/main" \
  "+refs/heads/support/*:refs/remotes/origin/support/*"

if [ -z "$(git for-each-ref --contains "$COMMIT" --format='%(refname)' refs/remotes/origin/main refs/remotes/origin/support/)" ]; then
  echo "$COMMIT is not on main or a support branch; refusing to build it with signing material." >&2
  exit 1
fi
echo "$COMMIT is on a reviewed branch."
