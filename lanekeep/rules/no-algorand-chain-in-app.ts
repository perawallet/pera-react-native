/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import { ALGORAND_ONLY_FEATURES } from '../shared/algorand-only-features.js'
import {
    CHAIN_FAMILIES,
    CHAIN_IDS,
    isNotChainName,
} from '../shared/chain-ids.js'
import { CHAIN_UI_MODULES } from '../shared/chain-package-allowlist.js'
import { TEST_SUPPORT, withoutTests } from '../shared/scope.js'

const CHAIN_NAMES = [...new Set<string>([...CHAIN_IDS, ...CHAIN_FAMILIES])]

// Shared code is never exempt, even if someone lists it.
const ALGORAND_ONLY_FILES = ALGORAND_ONLY_FEATURES.map(
    feature => feature.file,
).filter(
    file =>
        !file.startsWith('apps/mobile/src/components/') &&
        !file.startsWith('apps/mobile/src/hooks/'),
)

const ALGORAND_NAMES: ReadonlySet<string> = new Set([
    'ALGORAND_CHAIN_ID',
    'algorand',
])

export default defineRule({
    id: 'pera/no-algorand-chain-in-app',
    severity: 'error',
    card: {
        message:
            'An app file must not name a chain, except Algorand in a file listed as an Algorand-only feature',
        remediation:
            "An account holds a set of chains, so the chain belongs to the operation, never the account: take it from the sign request (`chainIdOfSignRequest`), a `ChainScope` route param, the transaction row, the asset's own chain, or the chain the account holds that serves the capability (`useAccountCapabilityScope`). An account's first chain (`useAccountScope`, `accountChainIdOf`) is a display default only. Wallet-wide values with no caller read `useHomeChainScope()`. UI only one chain serves belongs in that chain's module under `modules/<chain>/`, reached through `chainUiFor(family)`. A feature that exists only on Algorand imports `ALGORAND_CHAIN_ID` from `@modules/algorand/chain-id` and is listed, with a reason, in `lanekeep/shared/algorand-only-features.ts`. Shared hooks and components (`src/hooks/**`, `src/components/**`) are never listed. A string that is spelled like a chain but isn't one goes in NOT_CHAIN_NAMES in `lanekeep/shared/chain-ids.ts`.",
        examples: {
            bad: 'const scope = useSelectedScope(ALGORAND_CHAIN_ID)',
            good: "const scope = useAccountCapabilityScope(account, 'send')",
        },
    },
    gates: withoutTests({
        pathMatches: ['**/apps/mobile/src/**'],
        pathNotMatches: [
            '**/apps/mobile/src/bootstrap/**',
            ...CHAIN_UI_MODULES.map(module => `**/${module.path}**`),
            ...TEST_SUPPORT,
        ],
    }),
    // A constant or a whole string, so a name inside a longer string or a
    // comment stays legal.
    query: `
        ((identifier) @constant
         (#match? @constant "^[A-Z][A-Z0-9_]*_CHAIN_ID$"))
        ((string (string_fragment) @name) @literal
         (#any-of? @name ${CHAIN_NAMES.map(name => `"${name}"`).join(' ')}))
    `,
    check(ctx, m) {
        const at = m.constant ?? m.literal
        const named = m.constant ?? m.name
        if (at === undefined || named === undefined) return
        const name = ctx.text(named) ?? ''
        if (isNotChainName(ctx.filePath, name)) return
        const isAlgorandOnly = ALGORAND_ONLY_FILES.some(file =>
            ctx.filePath.endsWith(file),
        )
        if (isAlgorandOnly && ALGORAND_NAMES.has(name)) return
        ctx.report(
            at,
            `${ctx.text(at) ?? name} names a chain in an app file that may not`,
        )
    },
})
