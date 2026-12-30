/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { CHAIN_UI_PACKAGES } from './chains.generated.js'

interface ExemptPath {
    glob: string
    reason: string
}

interface ChainUiModule {
    // Repo-relative directory, with a trailing slash.
    path: string
    // The one chain package the module may import, at any subpath.
    pkg: string
    reason: string
}

export const COMPOSITION_ROOTS: ExemptPath[] = [
    {
        glob: '**/apps/mobile/src/bootstrap/chain-adapters.ts',
        reason: 'mobile composition root: registers each chain and its per-package adapters',
    },
    {
        glob: '**/apps/mobile/src/bootstrap/*.generated.ts',
        reason: "the mobile composition root's chain modules, generated from tools/dev/chain-packages.cjs; metro.config.js stubs a build-gated family's out of builds whose CHAINS lists none of its chains",
    },
    {
        glob: '**/apps/mobile/src/bootstrap/keystore-maintenance.ts',
        reason: "mobile composition root: hands Algorand's post-quantum keygen seed derivation to keystore maintenance",
    },
    {
        glob: '**/apps/browser/src/offscreen/runOffscreenApp.ts',
        reason: "extension offscreen composition root: passes the Algorand chain id and the custom node's genesis hash to the dApp handler",
    },
    {
        glob: '**/apps/browser/src/background/index.ts',
        reason: "extension service-worker composition root: hands the Algorand descriptor's URI schemes to the push handlers",
    },
]

// A chain's own UI: the app's only code that reads that chain's transaction and
// account shapes, so the rest of the app stays chain-neutral.
export const CHAIN_UI_MODULES: ChainUiModule[] = CHAIN_UI_PACKAGES.map(
    ({ module, pkg }) => ({
        path: `apps/mobile/src/modules/${module}/`,
        pkg,
        reason: "A chain's review and detail UI: renders its own member of TransactionNative with its package's view types",
    }),
)

// Test support not named as a test; `withoutTests()` already drops `__tests__/` and `*.spec.*`.
export const TEST_PATHS: ExemptPath[] = [
    {
        glob: '**/test-utils/**',
        reason: 'test harness: builds real chain adapters and mocks for specs, never bundled',
    },
    {
        glob: '**/__integration__/**',
        reason: 'integration harness: registers the real chain for flow tests, never bundled',
    },
    {
        glob: '**/apps/benchmarks/**',
        reason: "benchmark app: times the chain packages' own code directly, and is bundled only into a BENCH=1 build",
    },
    {
        glob: '**/conformance/src/**',
        reason: 'conformance harness: runs the real chain code against LocalNet, never bundled',
    },
    {
        glob: '**/tools/release-fixtures/drivers/**',
        reason: "release-fixture drivers: copied into a release tag's worktree, where they drive that tag's own chain code to capture what it persists, never bundled",
    },
    {
        glob: '**/apps/mobile/src/__upgrade__/**',
        reason: "upgrade replay: signs and submits real transactions against LocalNet through the chain's own code, only ever run under vitest",
    },
    {
        glob: '**/conformance-evm/src/**',
        reason: 'EVM conformance harness: runs the real chain code against Anvil, never bundled',
    },
]
