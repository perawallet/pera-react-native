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
    eligibleChainsInFamily,
    withEnablement,
} from '../credentials'
import type { AccountChains, ChainAccount, WalletAccount } from '../models'
import { holdsAddressOn } from '../store/accountListRules'
import { resolveChainEntry } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

export type ProbedChains = {
    active: Map<ChainId, ChainAccount>
    /** Keys derived for chains that turned out inactive; removed once nothing references them. */
    unusedKeys: string[]
}

/**
 * Resolves the account's entry on each chain and asks that chain whether the
 * address has any activity. A chain with no accounts adapter, or whose entry
 * can't be resolved, reads as inactive; the adapter probe never rejects.
 */
export const probeChainEntries = async (
    deps: Pick<AccountUseCaseDeps, 'keys' | 'scopeOn' | 'activityCheckOf'>,
    account: WalletAccount,
    chainIds: readonly ChainId[],
): Promise<ProbedChains> => {
    const probed = await Promise.all(
        chainIds.map(async chainId => {
            const checkActivity = deps.activityCheckOf(chainId)
            if (!checkActivity) return undefined
            let entry: ChainAccount
            try {
                entry = await resolveChainEntry(deps, account, chainId)
            } catch (error) {
                logger.warn('Could not resolve an address to probe', {
                    chainId,
                    error,
                })
                return undefined
            }
            // A probe that couldn't be made reads as inactive rather than
            // losing every other chain's answer.
            const activity = await checkActivity(
                [entry.address],
                deps.scopeOn(chainId),
            ).catch(() => new Map<string, boolean>())
            return {
                chainId,
                entry,
                isActive: activity.get(entry.address) === true,
            }
        }),
    )
    const active = new Map<ChainId, ChainAccount>()
    const unusedKeys: string[] = []
    for (const result of probed) {
        if (!result) continue
        if (result.isActive) {
            active.set(result.chainId, result.entry)
        } else if (result.entry.keyPairId !== undefined) {
            unusedKeys.push(result.entry.keyPairId)
        }
    }
    return { active, unusedKeys }
}

/**
 * `draft` with every active eligible chain enabled as `'discovery'`, the
 * chain it was imported on included. That chain stays only when it is active
 * or nothing else is. Skipped when that chain is the only eligible one, so a
 * single-chain build makes no extra network call. A chain whose address
 * another account already holds is left off.
 */
export const withDiscoveredChains = async (
    deps: Pick<AccountUseCaseDeps, 'keys' | 'scopeOn' | 'activityCheckOf'>,
    draft: WalletAccount,
    accounts: readonly WalletAccount[],
    importChainId: ChainId,
): Promise<{ account: WalletAccount; unusedKeys: string[] }> => {
    const eligible = eligibleChainsInFamily(draft)
    if (eligible.length < 2) return { account: draft, unusedKeys: [] }
    const { active, unusedKeys } = await probeChainEntries(
        deps,
        draft,
        eligible,
    )
    const enabledAt = Date.now()
    const chains: AccountChains = { ...draft.chains }
    let hasDiscoveredOtherChain = false
    for (const [chainId, entry] of active) {
        const own = chainAccountOf(draft, chainId)
        if (own) {
            chains[chainId] = { ...own, enabledAt, enabledBy: 'discovery' }
        } else if (!holdsAddressOn(accounts, entry.address, chainId)) {
            chains[chainId] = withEnablement(entry, 'discovery', enabledAt)
            hasDiscoveredOtherChain = true
        }
    }
    if (hasDiscoveredOtherChain && !active.has(importChainId)) {
        delete chains[importChainId]
    }
    return { account: { ...draft, chains }, unusedKeys }
}
