/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import type { ChainFamilyName } from './chain-ids.js'

/**
 * Each family's vocabulary as word → regex source. A new family adds its row,
 * and the spec fails until it does. The sources run in lanekeep's Rust
 * prefilter first, so no lookarounds and no flags.
 */
export const CHAIN_TERMS: Readonly<
    Record<ChainFamilyName, Readonly<Record<string, string>>>
> = {
    algorand: {
        // Word-bounded so `useNetworks` stays legal; most others match inside
        // names (`rekeyed`, `ARC59_APP_ID`, `AsbImport…`).
        Networks: String.raw`\bNetworks\b`,
        algorand: 'algorand|Algorand|ALGORAND',
        rekey: 'rekey|Rekey|REKEY',
        arc59: 'arc59|Arc59|ARC59',
        asb: 'asb|Asb|ASB',
        falcon: 'falcon|Falcon|FALCON',
        algod: 'algod|Algod|ALGOD',
        algokit: 'algokit|Algokit|AlgoKit|ALGOKIT',
        peikert: 'peikert|Peikert|PEIKERT',
        lsig: 'lsig|Lsig|LSig|LSIG',
        microAlgo: '[mM]icro_?[aA]lgo|MICRO_?ALGO',
        // A bare lowercase `algo` also reads as "algorithm", so it passes.
        Algo: String.raw`\bAlgos?\b|\b[aA]lgos?[A-Z]|[a-z]Algos?\b|[a-z]Algos?[A-Z]|\bALGOS?\b|\bALGOS?_|_ALGOS?\b|_ALGOS?_`,
        round: String.raw`\b[rR]ounds?([^-\w]|$)|-rounds?\b|\bround-(time|number)|\bround(s_|_)|_rounds?(\b|_)|[a-z0-9]Rounds?\b|[rR]ound(Time|Number|Tx)|[A-Z0-9]_ROUNDS?(\b|_)`,
        'opt-in': String.raw`\b[oO]pt(ed)?[- _]?[iI]ns?(\b|[A-Z_])|[a-z0-9_]Opt(ed)?Ins?(\b|[A-Z_])|_opt(ed)?_ins?(\b|_)|OPT(ED)?_INS?(\b|_)`,
    },
    evm: {
        secp256k1: 'secp256k1|Secp256k1|SECP256K1',
        ethereum: 'ethereum|Ethereum|ETHEREUM',
        evm: String.raw`\bevm|Evm|EVM`,
    },
}

const TERMS = Object.values(CHAIN_TERMS).flatMap(words =>
    Object.entries(words).map(([word, source]) => ({
        word,
        pattern: new RegExp(source),
    })),
)

export const CHAIN_TERMS_PATTERN = new RegExp(
    TERMS.map(term => term.pattern.source).join('|'),
)

/** The words a text holds, in table order. */
export const chainTermsIn = (text: string): string[] =>
    TERMS.filter(term => term.pattern.test(text)).map(term => term.word)

// chain-contract's own trait names, which are how neutral code asks about a
// chain without naming one.
export const CONTRACT_TRAITS: ReadonlySet<string> = new Set([
    'requiresAssetOptIn',
])

export type ChainTermException = {
    // Repo-relative path.
    file: string
    words: readonly string[]
    reason: string
}

const exceptions = (
    reason: string,
    words: readonly string[],
    files: readonly string[],
): ChainTermException[] => files.map(file => ({ file, words, reason }))

const HISTORY_ITEM =
    "The history item's fields, shared by every chain's codec and the round_time column."

const OPT_IN_FLOW = "Algorand's asset opt-in flow still lives in this package."

const SWAP_ROUTER = "The swap router's own step purpose and field names."

const NFT_FILTERS =
    'Persisted NFT filter keys, and the import step that writes them.'

export const CHAIN_TERM_EXCEPTIONS: readonly ChainTermException[] = [
    ...exceptions(
        'Frozen backend wire formats: the backend verifies the register proof as an Algorand signBytes message and decodes the backup id as an Algorand address, whatever chains the backup holds.',
        ['algorand'],
        ['packages/backup/src/cloud/crypto/wireFormat.ts'],
    ),
    ...exceptions(
        "Repeats the app's route names, the only values a screen view may carry.",
        ['rekey', 'asb'],
        ['packages/device/src/analytics/screens.ts'],
    ),
    ...exceptions(
        'Names the import methods as the reports do.',
        ['rekey'],
        ['packages/device/src/analytics/catalog.ts'],
    ),
    ...exceptions(
        '`opt_in_failed` is a failure reason the reports already carry.',
        ['opt-in'],
        ['packages/device/src/analytics/catalog.ts'],
    ),
    ...exceptions(
        '`refreshRound` is a persisted key of `polling-store`.',
        ['round'],
        [
            'packages/background/src/polling/models.ts',
            'packages/background/src/polling/store.ts',
            'packages/background/src/service/store-ports.ts',
        ],
    ),
    ...exceptions(
        NFT_FILTERS,
        ['opt-in'],
        [
            'packages/assets/src/models/asset-preferences.ts',
            'packages/assets/src/models/collectible-preferences.ts',
            'packages/assets/src/store/store.ts',
            'packages/assets/src/store/collectible-preferences-store.ts',
            'packages/migrate/src/migrate/migratePreferences.ts',
        ],
    ),
    ...exceptions(
        SWAP_ROUTER,
        ['opt-in'],
        [
            'packages/swaps/src/api/orders/schema.ts',
            'packages/swaps/src/api/orders/transformers.ts',
            'packages/swaps/src/models/index.ts',
            'packages/swaps/src/execution/optInSteps.ts',
            'packages/swaps/src/hooks/useExecuteSwapMutation.ts',
        ],
    ),
    ...exceptions(
        'ALGO is the one crypto code the display currency setting can hold.',
        ['Algo'],
        [
            'packages/currencies/src/utils.ts',
            'packages/assets/src/chain-adapter.ts',
        ],
    ),
    ...exceptions(
        "The user's opt-in to biometric unlock, not an asset's.",
        ['opt-in'],
        ['packages/security/src/hooks/useBiometrics.ts'],
    ),
    ...exceptions(
        OPT_IN_FLOW,
        ['opt-in'],
        [
            'packages/transactions/src/chain-adapter.ts',
            'packages/transactions/src/index.ts',
            'packages/transactions/src/hooks/index.ts',
        ],
    ),
    ...exceptions(
        OPT_IN_FLOW,
        ['opt-in', 'Algo'],
        ['packages/transactions/src/errors.ts'],
    ),
    ...exceptions(
        OPT_IN_FLOW,
        ['opt-in', 'Algo', 'microAlgo'],
        ['packages/transactions/src/hooks/useAssetOptInMutation.ts'],
    ),
    ...exceptions(
        HISTORY_ITEM,
        ['round'],
        [
            'packages/transactions/src/db/index.ts',
            'packages/transactions/src/db/repository.ts',
            'packages/transactions/src/db/schema.ts',
            'packages/transactions/src/history-adapter.ts',
            'packages/transactions/src/hooks/useTransactionHistoryQuery.ts',
            'packages/transactions/src/index.ts',
            'packages/transactions/src/models/types.ts',
            'packages/transactions/src/sync/transaction-syncer.ts',
        ],
    ),
]
