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
import { chainAccountOf, eligibleChains, withEnablement } from '../credentials'
import { ChainNotEligibleError, DuplicateAccountError } from '../errors'
import type {
    ChainEnabledBy,
    EnableChainOptions,
    WalletAccount,
} from '../models'
import { blockingHolder, findAccountById } from '../store/accountListRules'
import { removeUnreferencedKey } from './keyCleanup'
import { assertExpectedAddress, resolveChainEntry } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

export const enableChain = async (
    deps: Pick<AccountUseCaseDeps, 'store' | 'keys' | 'scopeOn'>,
    accountId: string,
    chainId: ChainId,
    enabledBy: ChainEnabledBy,
    options?: EnableChainOptions,
): Promise<WalletAccount> => {
    const account = findAccountById(deps.store().accounts, accountId)
    if (chainAccountOf(account, chainId)) return account
    if (!eligibleChains(account).includes(chainId)) {
        throw new ChainNotEligibleError(accountId, chainId)
    }
    const entry = await resolveChainEntry(deps, account, chainId, options)
    try {
        assertExpectedAddress(chainId, entry.address, options?.expectedAddress)
        // Read after the derivation: the store can change across the await.
        const { accounts } = deps.store()
        const current = findAccountById(accounts, accountId)
        if (chainAccountOf(current, chainId)) return current
        const holder = blockingHolder(
            accounts,
            deps.scopeOn(chainId),
            entry.address,
            options?.replacesWatch,
        )
        if (holder) {
            throw new DuplicateAccountError(entry.address, holder)
        }
        return deps.store().writeAccountOverWatch({
            ...current,
            chains: {
                ...current.chains,
                [chainId]: withEnablement(entry, enabledBy),
            },
        })
    } catch (error) {
        if (entry.keyPairId !== undefined) {
            await removeUnreferencedKey(
                deps,
                deps.store().accounts,
                entry.keyPairId,
            )
        }
        throw error
    }
}
