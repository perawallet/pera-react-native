/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { CHAIN_TERMS } from './chains.generated.js'

// Each family's vocabulary as word → regex source, from its chain-package.cjs.
// The sources run in lanekeep's Rust prefilter first, so no lookarounds and no
// flags.
export { CHAIN_TERMS }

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
        "The keystore library's npm scope.",
        ['algorand'],
        ['packages/conformance-core/src/keystore.ts'],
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
        "Names of the support articles' flat config keys, which the app reads by these names.",
        ['rekey'],
        ['packages/config/src/main.ts'],
    ),
    ...exceptions(
        "The user's opt-in to biometric unlock, not an asset's.",
        ['opt-in'],
        ['packages/security/src/biometrics/createBiometricsController.ts'],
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
