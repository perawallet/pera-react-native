/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import {
    chainAccountOf,
    defaultChains,
    eligibleChains,
    withEnablement,
} from '../credentials'
import type { AccountChains, ChainAccount, WalletAccount } from '../models'
import { holdsAddressOn } from '../store/accountListRules'
import { removeUnreferencedKeys } from './keyCleanup'
import { resolveChainEntry } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

type DraftDeps = Pick<AccountUseCaseDeps, 'store' | 'keys' | 'scopeOn'>

const withCreatedChains = async <A extends WalletAccount>(
    deps: DraftDeps,
    draft: A,
    chainIds: readonly ChainId[],
): Promise<A> => {
    const missing = chainIds.filter(chainId => !chainAccountOf(draft, chainId))
    if (missing.length === 0) return draft
    const chains: AccountChains = { ...draft.chains }
    const unusedKeys: string[] = []
    const enabledAt = Date.now()
    for (const chainId of missing) {
        let entry: ChainAccount
        try {
            entry = await resolveChainEntry(deps, draft, chainId)
        } catch (error) {
            logger.warn('Could not add a default chain', { chainId, error })
            continue
        }
        const { accounts } = deps.store()
        if (holdsAddressOn(accounts, entry.address, chainId)) {
            if (entry.keyPairId !== undefined) unusedKeys.push(entry.keyPairId)
            continue
        }
        chains[chainId] = withEnablement(entry, 'created', enabledAt)
    }
    const account = { ...draft, chains }
    await removeUnreferencedKeys(
        deps,
        [...deps.store().accounts, account],
        unusedKeys,
    )
    return account
}

/**
 * `draft` with an entry, enabled as `'created'`, on each default chain it is
 * eligible for and lacks. A chain whose entry can't be resolved, or whose
 * address another account holds, is left off; the draft is never written.
 */
export const withDefaultChains = <A extends WalletAccount>(
    deps: DraftDeps,
    draft: A,
): Promise<A> => withCreatedChains(deps, draft, defaultChains(draft))

/**
 * `draft` on just the listed chains it is eligible for: one it lacks is added
 * as `withDefaultChains` adds it, and an entry not listed is dropped, its key
 * removed unless an account still signs with it. The draft is never written.
 */
export const withSelectedChains = async <A extends WalletAccount>(
    deps: DraftDeps,
    draft: A,
    chainIds: readonly ChainId[],
): Promise<A> => {
    const eligible = new Set(eligibleChains(draft))
    // Added before dropping: EVM chains share a key, so dropping first would
    // remove a key a kept chain is about to derive again.
    const added = await withCreatedChains(
        deps,
        draft,
        chainIds.filter(chainId => eligible.has(chainId)),
    )
    const chains: AccountChains = {}
    const droppedKeys: string[] = []
    for (const [chainId, entry] of Object.entries(added.chains)) {
        if (!entry) continue
        if (chainIds.includes(chainId as ChainId)) {
            chains[chainId as ChainId] = entry
        } else if (entry.keyPairId !== undefined) {
            droppedKeys.push(entry.keyPairId)
        }
    }
    const account = { ...added, chains }
    await removeUnreferencedKeys(
        deps,
        [...deps.store().accounts, account],
        droppedKeys,
    )
    return account
}
