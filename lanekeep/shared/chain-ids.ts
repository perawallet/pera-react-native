/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

// Generated from the chain table, since lanekeep's rule loader can't import
// chain-contract.
export { CHAIN_FAMILIES, CHAIN_IDS } from './chains.generated.js'
export type { ChainFamilyName } from './chains.generated.js'

export type NotChainName = {
    file: string
    word: string
    reason: string
}

// Strings spelled like a chain that aren't one. Matched by path suffix and the
// unquoted text.
export const NOT_CHAIN_NAMES: readonly NotChainName[] = [
    {
        file: 'apps/mobile/src/components/AccountIcon/useAccountIcon.ts',
        word: 'base',
        reason: 'An account presentation kind, not a ChainId.',
    },
    {
        file: 'packages/search/src/hooks/useGlobalSearch.ts',
        word: 'base',
        reason: "Intl.Collator's sensitivity option, not a ChainId.",
    },
    {
        file: 'apps/mobile/src/modules/gift-card/hooks/useBidaliTransport.ts',
        word: 'algorand',
        reason: "Bidali's payment-currency code, not a ChainId.",
    },
    {
        file: 'apps/mobile/src/modules/discover/utils/dappDirectory.ts',
        word: 'base',
        reason: "Intl.Collator's sensitivity option, not a ChainId.",
    },
    {
        file: 'apps/mobile/src/modules/vault/hooks/usePasswordStrength.web.ts',
        word: 'algorand',
        reason: "A word a password shouldn't lean on, not a ChainId.",
    },
]

export const isNotChainName = (filePath: string, word: string): boolean =>
    NOT_CHAIN_NAMES.some(
        entry => filePath.endsWith(entry.file) && entry.word === word,
    )
