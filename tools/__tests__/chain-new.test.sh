#!/usr/bin/env bash
set -uo pipefail

# pnpm chain:new, run on a copy of what it reads and writes. CI Lint runs this
# without installing anything, so it may only need node and git.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/chain-new.XXXXXX") || exit 1
trap 'rm -rf "${WORK:?}"' EXIT
unset CHAIN_PACKAGES_TABLE

failures=0
check() { # $1 label  $2 expected  $3 actual
    if [ "$2" = "$3" ]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: expected '$2', got '$3'"
        failures=$((failures + 1))
    fi
}

contains() { # $1 label  $2 needle  $3 haystack
    if [[ "$3" == *"$2"* ]]; then
        echo "  ok    $1"
    else
        echo "  FAIL  $1: '$2' not in '$3'"
        failures=$((failures + 1))
    fi
}

PRISTINE="$WORK/pristine"
mkdir "$PRISTINE"
(cd "$ROOT_DIR" && git ls-files -z -co --exclude-standard -- \
    tools lanekeep/shared 'packages/chain-*' packages/config/src \
    packages/shared/src/utils packages/site-safety/src \
    turbo.json package.json apps/mobile/package.json \
    apps/mobile/src/bootstrap apps/mobile/src/modules \
    apps/browser/src/content/providers |
    tar -cf - --null -T -) | tar -xf - -C "$PRISTINE"

new_root() {
    local dir
    dir="$(mktemp -d "$WORK/root.XXXXXX")"
    cp -R "$PRISTINE/." "$dir"
    echo "$dir"
}

# Every file and folder, so a leftover empty one shows too.
snapshot() {
    (cd "$1" && find . | LC_ALL=C sort && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 cksum) | cksum
}

# stderr only.
errors_of() { node "$1/tools/dev/new-chain-family.mjs" "${@:2}" 2>&1 >/dev/null; }

# $1 label  $2 root  $3 the reason  $4.. arguments
rejects() {
    local label="$1" root="$2" reason="$3" before output code
    shift 3
    before="$(snapshot "$root")"
    output="$(errors_of "$root" "$@")"
    code=$?
    check "$label exits 1" "1" "$code"
    contains "$label says why" "$reason" "$output"
    check "$label changes nothing" "$before" "$(snapshot "$root")"
}

# Made-up names, so this stays green when a real family joins the table.
echo "a refused name"
REFUSING="$(new_root)"
mkdir "$REFUSING/packages/chain-zorktypes"
rejects "no name" "$REFUSING" "one family"
rejects "two names" "$REFUSING" "one family" zork quux
rejects "a capital" "$REFUSING" "lowercase" Zork
rejects "a hyphen" "$REFUSING" "lowercase" my-chain
rejects "a leading digit" "$REFUSING" "lowercase" 1chain
rejects "a path" "$REFUSING" "lowercase" ../zork
rejects "the skeleton's own name" "$REFUSING" '"skeleton" is' skeleton
rejects "a family in the table" "$REFUSING" "already a family or chain id" evm
rejects "a chain inside another family" "$REFUSING" "already a family or chain id" base
rejects "a types-only package" "$REFUSING" "packages/chain-zorktypes already exists" zorktypes
rejects "a shared package" "$REFUSING" "packages/chain-shared already exists" shared
rejects "an app module" "$REFUSING" "apps/mobile/src/modules/swap already exists" swap

echo "a new family"
OUT="$(new_root)"
output="$(node "$OUT/tools/dev/new-chain-family.mjs" zork 2>&1)"
check "it is created" "0" "$?"
contains "the next steps start with an install" "pnpm install" "$output"
contains "the next steps name what no test checks" "finality" "$output"
contains "the next steps name the timeouts" "request timeouts" "$output"
check "a family with no hand written address row skips that step" "0" \
    "$(grep -c 'redaction.ts' <<<"$output")"

PKG="$OUT/packages/chain-zork"
check "the package holds these files" \
    "./chain-package.cjs ./package.json ./src/__tests__/chain-module.contract.spec.ts ./src/__tests__/descriptor.spec.ts ./src/__tests__/keystore-stub.ts ./src/capability-defaults.ts ./src/chain.ts ./src/descriptor.ts ./src/family.ts ./src/index.ts ./src/module.ts ./src/register.ts ./tsconfig.build.json ./tsconfig.json ./vite.config.ts ./vitest.config.ts ./vitest.setup.ts" \
    "$(cd "$PKG" 2>/dev/null && find . -type f | LC_ALL=C sort | paste -sd' ' -)"
check "the app module holds these files" \
    "./chain-icons.ts ./chain-ui.stub.ts ./chain-ui.ts" \
    "$(cd "$OUT/apps/mobile/src/modules/zork" 2>/dev/null && find . -type f | LC_ALL=C sort | paste -sd' ' -)"
check "the generated registry is up to date" "0" \
    "$(node "$OUT/tools/dev/generate-chain-registry.mjs" --check >/dev/null 2>&1; echo $?)"
check "declaration emit is wired" "0" \
    "$(node "$OUT/tools/check-dts-emit.mjs" "$OUT" >/dev/null 2>&1; echo $?)"
check "layer tiers hold" "0" \
    "$(node "$OUT/tools/check-layer-tiers.mjs" "$OUT" >/dev/null 2>&1; echo $?)"
contains "the folder is in CHAIN_PACKAGE_DIRS" "chain-zork" \
    "$(node -p "require('$OUT/tools/dev/chain-packages.cjs').CHAIN_PACKAGE_DIRS.join()")"
check "the app depends on the package" "1" \
    "$(grep -c '"@perawallet/wallet-core-chain-zork": "workspace:\*"' "$OUT/apps/mobile/package.json")"
check "no skeleton or fixture name is left" "" \
    "$(grep -rliE 'skeleton|fixtureScope|chain-fixture' "$PKG" "$OUT/apps/mobile/src/modules/zork" 2>&1)"
check "the contract spec excuses no adapter" "1" \
    "$(grep -c 'without: \[\],' "$PKG/src/__tests__/chain-module.contract.spec.ts")"
check "coverage keeps its thresholds" "1" \
    "$(grep -c 'coverage: coverageConfig,' "$PKG/vitest.config.ts")"

cat >"$WORK/terms.cjs" <<'JS'
const { lintTerms } = require(process.argv[2])
const pattern = new RegExp(lintTerms.zork)
const words = [
    'zork', 'Zork', 'ZORK', 'zorkAddress', 'isZork', 'useZorkAccount',
    'zork_rpc', 'ZORK_RPC', 'RPC_ZORK', 'zorkite', 'Zorkite', 'ZORKITE',
    'bezork', 'isZorkable',
]
console.log(words.filter(word => pattern.test(word)).join(' '))
JS
check "lint terms match the family and not a longer word" \
    "zork Zork ZORK zorkAddress isZork useZorkAccount zork_rpc ZORK_RPC RPC_ZORK" \
    "$(node "$WORK/terms.cjs" "$PKG/chain-package.cjs")"

rejects "a second run" "$OUT" "already a family or chain id" zork

echo "a name holding the skeleton's"
NESTED="$(new_root)"
node "$NESTED/tools/dev/new-chain-family.mjs" skeletonx >/dev/null 2>&1
check "it is created" "0" "$?"
check "it is renamed once" "1" \
    "$(grep -c "'skeletonx' satisfies ChainId" "$NESTED/packages/chain-skeletonx/src/chain.ts")"

echo "a family with a hand written address row"
ROWED="$(new_root)"
cat >"$ROWED/packages/shared/src/utils/redaction.ts" <<'TS'
const ADDRESS_FORMATS: Readonly<
    Record<ChainFamily | 'quux' | 'zork', RegExp>
> = {}
TS
output="$(node "$ROWED/tools/dev/new-chain-family.mjs" zork 2>&1)"
check "it is created" "0" "$?"
contains "it says to move the row" "packages/shared/src/utils/redaction.ts" "$output"
contains "it says where to" "addressFormats.logged in packages/chain-zork/chain-package.cjs" "$output"
contains "it regenerates before installing" "pnpm generate:chain-registry
  pnpm install" "$output"

echo "a write that fails halfway"
BLOCKED="$(new_root)"
mkdir "$BLOCKED/apps/mobile/src/bootstrap/zork-chain-modules.generated.ts"
rejects "a folder where a file goes" "$BLOCKED" "zork-chain-modules.generated.ts" zork

STRAY="$(new_root)"
mkdir "$STRAY/packages/chain-stray"
cp "$STRAY/packages/chain-ethereum/chain-package.cjs" "$STRAY/packages/chain-stray/"
rejects "a table the generator refuses" "$STRAY" "isn't listed in CHAIN_PACKAGE_DIRS" zork

LOCKED="$(new_root)"
chmod a-w "$LOCKED/turbo.json"
# root writes it anyway.
if [ ! -w "$LOCKED/turbo.json" ]; then
    rejects "a read-only file" "$LOCKED" "turbo.json" zork
fi

echo "an undo that fails"
STUCK="$(new_root)"
mkdir "$STUCK/apps/mobile/src/bootstrap/zork-chain-modules.generated.ts"
# The second write to the table is the rollback restoring it.
cat >"$WORK/break-undo.cjs" <<'JS'
const fs = require('node:fs')
const write = fs.writeFileSync
let tableWrites = 0
fs.writeFileSync = (path, ...rest) => {
    if (String(path).endsWith('chain-packages.cjs') && ++tableWrites === 2) {
        throw new Error('no space left')
    }
    return write(path, ...rest)
}
require('node:module').syncBuiltinESMExports()
JS
output="$(node --require "$WORK/break-undo.cjs" "$STUCK/tools/dev/new-chain-family.mjs" zork 2>&1)"
check "it exits 1" "1" "$?"
contains "it keeps the first reason" "zork-chain-modules.generated.ts" "$output"
contains "it says what it could not undo" "no space left" "$output"
check "the other undos still run" "" \
    "$(cd "$STUCK" && ls -d packages/chain-zork apps/mobile/src/modules/zork 2>/dev/null)"

echo "a fixture the command can no longer copy"
DRIFTED="$(new_root)"
grep -v 'thresholds: undefined' "$DRIFTED/packages/chain-fixture/vitest.config.ts" >"$WORK/drifted"
cp "$WORK/drifted" "$DRIFTED/packages/chain-fixture/vitest.config.ts"
rejects "a changed coverage entry" "$DRIFTED" "packages/chain-fixture/vitest.config.ts" zork

RESHAPED="$(new_root)"
sed 's/const CHAIN_PACKAGE_DIRS = \[/const CHAIN_PACKAGE_DIRS = \/* reshaped *\/ [/' \
    "$RESHAPED/tools/dev/chain-packages.cjs" >"$WORK/reshaped"
cp "$WORK/reshaped" "$RESHAPED/tools/dev/chain-packages.cjs"
rejects "a package list it can't find" "$RESHAPED" "no CHAIN_PACKAGE_DIRS list" zork

if [ "$failures" -gt 0 ]; then
    echo "chain-new: ${failures} failure(s)"
    exit 1
fi
echo "chain-new: all checks passed"
