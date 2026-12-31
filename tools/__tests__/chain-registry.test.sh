#!/usr/bin/env bash
set -uo pipefail

# The committed registry files match the chain package table, and
# generate-chain-registry.mjs --check names whatever drifts. CI Lint runs this
# without installing anything, so it may only need node.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$ROOT_DIR/tools/dev/generate-chain-registry.mjs"
TABLE="$ROOT_DIR/tools/dev/chain-packages.cjs"
EXTRA_FAMILY="$ROOT_DIR/tools/dev/__tests__/fixtures/extra-family-chain-packages.cjs"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/chain-registry.XXXXXX") || exit 1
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

# A new --out root holding only the two files the generator shares with hand
# edits.
new_root() {
    local dir
    dir="$(mktemp -d "$WORK/root.XXXXXX")"
    mkdir -p "$dir/apps/mobile"
    cp "$ROOT_DIR/turbo.json" "$dir/turbo.json"
    cp "$ROOT_DIR/apps/mobile/package.json" "$dir/apps/mobile/package.json"
    echo "$dir"
}

generate() { node "$SCRIPT" --out "$1" >/dev/null 2>&1; echo $?; }
# The files --check names, one "<reason>: <path>" per line.
drift() { node "$SCRIPT" --check --out "$1" 2>/dev/null; }
status() { node "$SCRIPT" --check --out "$1" >/dev/null 2>&1; echo $?; }
snapshot() { (cd "$1" && find . -type f | LC_ALL=C sort | xargs cksum); }

echo "the committed tree"
check "--check passes" "" "$(node "$SCRIPT" --check 2>&1)"

echo "a fresh --out"
OUT="$(new_root)"
check "write succeeds" "0" "$(generate "$OUT")"
check "check passes after writing" "0" "$(status "$OUT")"
before="$(snapshot "$OUT")"
generate "$OUT" >/dev/null
check "a second write changes nothing" "$before" "$(snapshot "$OUT")"

echo "run through a symlinked path"
ln -s "$ROOT_DIR" "$WORK/linked"
UNWRITTEN="$(new_root)"
node "$WORK/linked/tools/dev/generate-chain-registry.mjs" --check --out "$UNWRITTEN" >/dev/null 2>&1
check "--check still checks" "1" "$?"

IDS_FILE="packages/chain-contract/src/models/chain-ids.generated.ts"
MODULES_FILE="apps/mobile/src/bootstrap/chain-modules.generated.ts"

cp "$OUT/$IDS_FILE" "$WORK/saved"
echo "// edited by hand" >>"$OUT/$IDS_FILE"
check "a hand edit fails the check" "1" "$(status "$OUT")"
check "a hand edit names only that file" "out of date: $IDS_FILE" "$(drift "$OUT")"
cp "$WORK/saved" "$OUT/$IDS_FILE"

mv "$OUT/$MODULES_FILE" "$WORK/moved"
check "a deleted file fails the check" "1" "$(status "$OUT")"
check "a deleted file is named as missing" "missing: $MODULES_FILE" "$(drift "$OUT")"
generate "$OUT" >/dev/null

grep -v '"BASE_\*"' "$ROOT_DIR/turbo.json" >"$OUT/turbo.json"
check "a removed globalEnv entry fails the check" "1" "$(status "$OUT")"
check "a removed globalEnv entry names turbo.json" "out of date: turbo.json" "$(drift "$OUT")"
generate "$OUT" >/dev/null
check "writing adds the globalEnv entry back" "0" "$(status "$OUT")"
cp "$ROOT_DIR/turbo.json" "$OUT/turbo.json"

grep -v '"@perawallet/wallet-core-chain-ethereum"' "$ROOT_DIR/apps/mobile/package.json" >"$OUT/apps/mobile/package.json"
check "a removed dependency fails the check" "1" "$(status "$OUT")"
check "a removed dependency names the manifest" "out of date: apps/mobile/package.json" "$(drift "$OUT")"
contains "writing says to install" "pnpm install" "$(node "$SCRIPT" --out "$OUT" 2>&1)"
check "the dependency goes back where it was" \
    "$(cksum <"$ROOT_DIR/apps/mobile/package.json")" "$(cksum <"$OUT/apps/mobile/package.json")"

list_of() { # $1 file  $2 export name -> comma list of its quoted entries
    awk -v start="export const $2 " 'index($0, start) == 1 { on = 1 } on { print } on && /as const/ { exit }' "$1" |
        grep -o "'[^']*'" | tr -d "'" | paste -sd, -
}
SHIPPED_IDS="$(list_of "$ROOT_DIR/$IDS_FILE" CHAIN_IDS)"
SHIPPED_FAMILIES="$(list_of "$ROOT_DIR/$IDS_FILE" CHAIN_FAMILIES)"

echo "with another family in the table"
EXTRA="$(new_root)"
CHAIN_PACKAGES_TABLE="$EXTRA_FAMILY" node "$SCRIPT" --out "$EXTRA" >/dev/null 2>&1
check "the chain keeps every id in place and lands last" \
    "$SHIPPED_IDS,fixturehex" "$(list_of "$EXTRA/$IDS_FILE" CHAIN_IDS)"
check "the family lands last" \
    "$SHIPPED_FAMILIES,fixture" "$(list_of "$EXTRA/$IDS_FILE" CHAIN_FAMILIES)"
while read -r file needle; do
    contains "$(basename "$file") gains the family" "$needle" "$(cat "$EXTRA/$file" 2>/dev/null)"
done <<'ROWS'
lanekeep/shared/chains.generated.ts fixturehex|Fixturehex
lanekeep/shared/chains.generated.ts @perawallet/wallet-core-chain-fixture
packages/config/src/chain-request-timeouts.generated.ts fixturehex:
packages/chain-contract/src/models/chain-networks.generated.ts fixturehex:
packages/config/src/scope-configs/scope-configs.generated.ts fixturehexMainRpcUrl:
packages/config/src/scope-configs/scope-configs.generated.ts field: 'fixturehexTestRpcUrl'
packages/config/src/scope-configs/scope-configs.generated.ts fixturehex: {
packages/shared/src/utils/address-formats.generated.ts fixture: /fx
packages/site-safety/src/address-formats.generated.ts fixture: {
apps/mobile/src/bootstrap/chain-modules.generated.ts ...fixtureChainModules
apps/mobile/src/bootstrap/fixture-chain-modules.generated.ts fixturehex: chainModule
apps/mobile/src/bootstrap/fixture-chain-modules.generated.stub.ts = {}
apps/mobile/src/modules/chain-ui/registry.generated.ts fixture: fixtureChainUi
apps/mobile/src/modules/chain-ui/icons.generated.ts fixture: fixtureNativeAssetGlyph
turbo.json "FIXTUREHEX_*"
apps/mobile/package.json "@perawallet/wallet-core-chain-fixture": "workspace:*"
ROWS

check "turbo.json gets no entry for env globalEnv already hashes" \
    "0" "$(grep -c '"ALGORAND_\*"' "$EXTRA/turbo.json")"
check "the network list carries no config" \
    "0" "$(grep -c 'config' "$EXTRA/packages/chain-contract/src/models/chain-networks.generated.ts")"

# $1 name, $2 function body returning the table's entries, with the descriptors,
# the extra-family table, chainIdsOf and toChainPackage in scope, plus
# withNetworks(descriptor, chainId, edit), a package whose chain has each network
# config passed through edit. Prints the table's path.
table() {
    cat >"$WORK/$1.cjs" <<JS
const { chainIdsOf, toChainPackage } = require('$TABLE')
const table = require('$EXTRA_FAMILY').CHAIN_PACKAGES
const ethereum = require('$ROOT_DIR/packages/chain-ethereum/chain-package.cjs')
const algorand = require('$ROOT_DIR/packages/chain-algorand/chain-package.cjs')
const withNetworks = (dir, descriptor, chainId, edit) => {
    const chain = descriptor.chains[chainId]
    const networks = chain.networks.map((network, index) => ({
        ...network,
        config: edit(network.config, index),
    }))
    return toChainPackage(dir, {
        ...descriptor,
        chains: { ...descriptor.chains, [chainId]: { ...chain, networks } },
    })
}
module.exports = { CHAIN_PACKAGES: (() => { $2 })() }
JS
    echo "$WORK/$1.cjs"
}

echo "an EVM chain added after another family"
later="$(table later "
    const position = table.flatMap(chainIdsOf).length + 1
    const fixturelater = { ...ethereum.chains.base, position }
    const grown = toChainPackage('chain-ethereum', {
        ...ethereum,
        chains: { ...ethereum.chains, fixturelater },
    })
    return table.map(entry => (entry.dir === grown.dir ? grown : entry))")"
LATER="$(new_root)"
CHAIN_PACKAGES_TABLE="$later" node "$SCRIPT" --out "$LATER" >/dev/null 2>&1
check "lands last, not beside the other EVM chains" \
    "$SHIPPED_IDS,fixturehex,fixturelater" "$(list_of "$LATER/$IDS_FILE" CHAIN_IDS)"

# $1 label  $2 table  $3.. words the error must hold
rejects() {
    local label="$1" dir seeded output code
    dir="$(new_root)"
    seeded="$(snapshot "$dir")"
    output="$(CHAIN_PACKAGES_TABLE="$2" node "$SCRIPT" --out "$dir" 2>&1)"
    code=$?
    check "$label fails" "1" "$code"
    check "$label writes nothing" "$seeded" "$(snapshot "$dir")"
    shift 2
    for word in "$@"; do
        contains "$label names $word" "$word" "$output"
    done
}

echo "a table the generator refuses"
rejects "a shared position" "$(table same "
    return [
        table[0],
        toChainPackage('chain-ethereum', {
            ...ethereum,
            chains: { ...ethereum.chains, base: { ...ethereum.chains.base, position: 2 } },
        }),
    ]")" ethereum base
rejects "a gap" "$(table gap "
    return [
        table[0],
        toChainPackage('chain-ethereum', {
            ...ethereum,
            chains: { ...ethereum.chains, base: { ...ethereum.chains.base, position: 30 } },
        }),
    ]")" base=30
rejects "a missing position" "$(table unplaced "
    return [
        table[0],
        toChainPackage('chain-ethereum', {
            ...ethereum,
            chains: { ...ethereum.chains, base: { networks: ethereum.chains.base.networks } },
        }),
    ]")" chain-ethereum base position
rejects "a missing field" "$(table fieldless "
    const { uriSchemes, ...rest } = ethereum
    return [table[0], toChainPackage('chain-ethereum', rest)]")" chain-ethereum uriSchemes
rejects "a package with no chains" "$(table chainless "
    const { chains, ...rest } = ethereum
    return [table[0], toChainPackage('chain-ethereum', rest)]")" chain-ethereum chains
rejects "several chains without a modulesExport" "$(table unexported "
    const { modulesExport, ...rest } = ethereum
    return [table[0], toChainPackage('chain-ethereum', rest)]")" chain-ethereum modulesExport
rejects "a duplicate family" "$(table twice "
    return [table[0], toChainPackage('chain-ethereum', { ...ethereum, family: 'algorand' })]")" \
    chain-algorand chain-ethereum
rejects "a repeated provider" "$(table sharedprovider "
    return [table[0], toChainPackage('chain-ethereum', { ...ethereum, dappProvider: 'pera' })]")" \
    pera chain-algorand chain-ethereum
rejects "a badly formed provider" "$(table badprovider "
    return [table[0], toChainPackage('chain-ethereum', { ...ethereum, dappProvider: '../pera' })]")" \
    chain-ethereum dappProvider
rejects "a provider with no script" "$(table scriptless "
    return [table[0], toChainPackage('chain-ethereum', { ...ethereum, dappProvider: 'nobody' })]")" \
    chain-ethereum apps/browser/src/content/providers/nobody.ts
# Which unlisted folder gets named depends on the folder order.
rejects "an unlisted package" "$(table unlisted "return [table[0]]")" \
    packages/chain- "/chain-package.cjs isn't listed in CHAIN_PACKAGE_DIRS"

rejects "no home chain" "$(table homeless "
    const { isHome, ...chain } = algorand.chains.algorand
    return [
        toChainPackage('chain-algorand', { ...algorand, chains: { algorand: chain } }),
        table[1],
    ]")" isHome
rejects "two home chains" "$(table twohomes "
    return [
        table[0],
        toChainPackage('chain-ethereum', {
            ...ethereum,
            chains: { ...ethereum.chains, base: { ...ethereum.chains.base, isHome: true } },
        }),
    ]")" isHome algorand base
rejects "networks with different endpoint names" "$(table endpoints "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', (config, index) =>
            index === 0 ? config : { ...config, endpoints: { other: {} } }),
    ]")" base endpoint
rejects "networks with different param names" "$(table params "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', (config, index) =>
            index === 0 ? { ...config, params: { extra: 'x' } } : config),
    ]")" base param
rejects "a url with no fallback" "$(table fallbackless "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            explorerUrl: {},
        })),
    ]")" baseMainnetExplorerUrl fallback
rejects "one key with two definitions" "$(table redefined "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', (config, index) => ({
            ...config,
            explorerUrl: { env: 'SHARED_URL', key: 'sharedUrl', fallback: 'https://a.example/' + index },
        })),
    ]")" sharedUrl
rejects "several endpoints without a custom node" "$(table manyendpoints "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            endpoints: { ...config.endpoints, second: {} },
        })),
    ]")" base customNode

rejects "Pera services without a deployment" "$(table undeployed "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            deployment: undefined,
            peraServices: 'all',
        })),
    ]")" base peraServices deployment
rejects "a fallback on an endpoint list" "$(table listfallback "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            endpoints: { rpc: { maxUrls: 2, fallback: 'https://rpc.example' } },
        })),
    ]")" base rpc fallback
rejects "a custom node requiring an unknown field" "$(table unknownfield "
    const chain = {
        ...algorand.chains.algorand,
        customNode: { requiredFields: ['algodURL'] },
    }
    return [
        toChainPackage('chain-algorand', { ...algorand, chains: { algorand: chain } }),
        table[1],
    ]")" algorand requiredFields algodUrl
rejects "a custom node requiring nothing" "$(table nofields "
    const chain = { ...algorand.chains.algorand, customNode: { requiredFields: [] } }
    return [
        toChainPackage('chain-algorand', { ...algorand, chains: { algorand: chain } }),
        table[1],
    ]")" algorand requiredFields
rejects "a deployment without Pera services" "$(table serviceless "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            peraServices: undefined,
        })),
    ]")" base deployment peraServices
rejects "a list on a value that isn't an endpoint" "$(table listexplorer "
    return [
        table[0],
        withNetworks('chain-ethereum', ethereum, 'base', config => ({
            ...config,
            explorerUrl: { maxUrls: 2, fallback: 'https://explorer.example' },
        })),
    ]")" baseMainnetExplorerUrl maxUrls
# The build requires a key only of the first chain that declares it.
rejects "a required key two chains share" "$(table sharedrequired "
    const apiKey = { env: 'SHARED_KEY', key: 'sharedKey', isRequired: true }
    const keyed = chainId => ({
        ...ethereum.chains[chainId],
        networks: ethereum.chains[chainId].networks.map(network => ({
            ...network,
            config: { ...network.config, params: { apiKey } },
        })),
    })
    return [
        table[0],
        toChainPackage('chain-ethereum', {
            ...ethereum,
            chains: { ...ethereum.chains, ethereum: keyed('ethereum'), base: keyed('base') },
        }),
    ]")" sharedKey ethereum base

if [ "$failures" -gt 0 ]; then
    echo "chain-registry: ${failures} failure(s)"
    exit 1
fi
echo "chain-registry: all checks passed"
