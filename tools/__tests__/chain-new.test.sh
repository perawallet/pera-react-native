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

echo "a refused name"
REFUSING="$(new_root)"
rejects "no name" "$REFUSING" "one family"
rejects "two names" "$REFUSING" "one family" sui near
rejects "a capital" "$REFUSING" "lowercase" Sui
rejects "a hyphen" "$REFUSING" "lowercase" my-chain
rejects "a leading digit" "$REFUSING" "lowercase" 1chain
rejects "a path" "$REFUSING" "lowercase" ../sui
rejects "the skeleton's own name" "$REFUSING" '"skeleton" is' skeleton
rejects "a family in the table" "$REFUSING" "already a family or chain id" evm
rejects "a chain inside another family" "$REFUSING" "already a family or chain id" base
rejects "a types-only package" "$REFUSING" "packages/chain-solana already exists" solana
rejects "a shared package" "$REFUSING" "packages/chain-shared already exists" shared
rejects "an app module" "$REFUSING" "apps/mobile/src/modules/swap already exists" swap

echo "a new family"
OUT="$(new_root)"
output="$(node "$OUT/tools/dev/new-chain-family.mjs" sui 2>&1)"
check "it is created" "0" "$?"
contains "the next steps start with an install" "pnpm install" "$output"
contains "the next steps name what no test checks" "finality" "$output"

PKG="$OUT/packages/chain-sui"
check "the package holds these files" \
    "./chain-package.cjs ./package.json ./src/__tests__/chain-module.contract.spec.ts ./src/__tests__/descriptor.spec.ts ./src/__tests__/keystore-stub.ts ./src/capability-defaults.ts ./src/chain.ts ./src/descriptor.ts ./src/family.ts ./src/index.ts ./src/module.ts ./src/register.ts ./tsconfig.build.json ./tsconfig.json ./vite.config.ts ./vitest.config.ts ./vitest.setup.ts" \
    "$(cd "$PKG" 2>/dev/null && find . -type f | LC_ALL=C sort | paste -sd' ' -)"
check "the generated registry is up to date" "0" \
    "$(node "$OUT/tools/dev/generate-chain-registry.mjs" --check >/dev/null 2>&1; echo $?)"
check "declaration emit is wired" "0" \
    "$(node "$OUT/tools/check-dts-emit.mjs" "$OUT" >/dev/null 2>&1; echo $?)"
check "layer tiers hold" "0" \
    "$(node "$OUT/tools/check-layer-tiers.mjs" "$OUT" >/dev/null 2>&1; echo $?)"
contains "the folder is in CHAIN_PACKAGE_DIRS" "chain-sui" \
    "$(node -p "require('$OUT/tools/dev/chain-packages.cjs').CHAIN_PACKAGE_DIRS.join()")"
check "the app depends on the package" "1" \
    "$(grep -c '"@perawallet/wallet-core-chain-sui": "workspace:\*"' "$OUT/apps/mobile/package.json")"
check "no skeleton or fixture name is left" "" \
    "$(grep -rliE 'skeleton|fixtureScope|chain-fixture' "$PKG" "$OUT/apps/mobile/src/modules/sui" 2>&1)"
check "the contract spec excuses no adapter" "1" \
    "$(grep -c 'without: \[\],' "$PKG/src/__tests__/chain-module.contract.spec.ts")"
check "coverage keeps its thresholds" "1" \
    "$(grep -c 'coverage: coverageConfig,' "$PKG/vitest.config.ts")"

cat >"$WORK/terms.cjs" <<'JS'
const { lintTerms } = require(process.argv[2])
const pattern = new RegExp(lintTerms.sui)
const words = [
    'sui', 'Sui', 'SUI', 'suiAddress', 'isSui', 'useSuiAccount', 'sui_rpc',
    'SUI_RPC', 'RPC_SUI', 'suite', 'Suite', 'SUITE', 'pursuit', 'isSuitable',
]
console.log(words.filter(word => pattern.test(word)).join(' '))
JS
check "lint terms match the family and not a longer word" \
    "sui Sui SUI suiAddress isSui useSuiAccount sui_rpc SUI_RPC RPC_SUI" \
    "$(node "$WORK/terms.cjs" "$PKG/chain-package.cjs")"

rejects "a second run" "$OUT" "already a family or chain id" sui

echo "a write that fails halfway"
BLOCKED="$(new_root)"
mkdir "$BLOCKED/apps/mobile/src/bootstrap/sui-chain-modules.generated.ts"
rejects "a folder where a file goes" "$BLOCKED" "sui-chain-modules.generated.ts" sui

STRAY="$(new_root)"
mkdir "$STRAY/packages/chain-stray"
cp "$STRAY/packages/chain-ethereum/chain-package.cjs" "$STRAY/packages/chain-stray/"
rejects "a table the generator refuses" "$STRAY" "isn't listed in CHAIN_PACKAGE_DIRS" sui

LOCKED="$(new_root)"
chmod a-w "$LOCKED/turbo.json"
# root writes it anyway.
if [ ! -w "$LOCKED/turbo.json" ]; then
    rejects "a read-only file" "$LOCKED" "turbo.json" sui
fi

echo "a fixture the command can no longer copy"
DRIFTED="$(new_root)"
grep -v 'thresholds: undefined' "$DRIFTED/packages/chain-fixture/vitest.config.ts" >"$WORK/drifted"
cp "$WORK/drifted" "$DRIFTED/packages/chain-fixture/vitest.config.ts"
rejects "a changed coverage entry" "$DRIFTED" "packages/chain-fixture/vitest.config.ts" sui

if [ "$failures" -gt 0 ]; then
    echo "chain-new: ${failures} failure(s)"
    exit 1
fi
echo "chain-new: all checks passed"
