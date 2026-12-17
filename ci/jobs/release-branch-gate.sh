#!/usr/bin/env bash
set -euo pipefail

# A tag can rewrite this script, so it stops a mistaken tag only; see ci/README.md.
# No fetch: the job user can't read origin (the daemon's private mirror). The
# clone already brings origin/main and origin/support/*, synced at each poll.

COMMIT=$(git rev-parse "${CI_SHA:-HEAD}^{commit}")

if [ -n "$(git for-each-ref --contains "$COMMIT" --format='%(refname)' refs/remotes/origin/main refs/remotes/origin/support/)" ]; then
  echo "$COMMIT is on a reviewed branch."
  exit 0
fi

if [ "$(git rev-parse --is-shallow-repository)" = true ]; then
  echo "Can't tell whether $COMMIT is on main or a support branch: the clone is shallow and doesn't reach them." >&2
else
  echo "$COMMIT is not on main or a support branch; refusing to build it with signing material." >&2
fi
exit 1
