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
import { LastChainRemovalError } from '../errors'
import type { AccountChains, WalletAccount } from '../models'
import { findAccountById } from '../store/accountListRules'
import { removeUnreferencedKeys } from './keyCleanup'
import type { AccountUseCaseDeps } from './types'

export const disableChains = async (
    deps: Pick<AccountUseCaseDeps, 'store' | 'keys'>,
    accountId: string,
    chainIds: readonly ChainId[],
): Promise<WalletAccount> => {
    const { accounts } = deps.store()
    const account = findAccountById(accounts, accountId)
    const chains: AccountChains = {}
    const droppedKeys: string[] = []
    for (const [chainId, entry] of Object.entries(account.chains)) {
        if (!entry) continue
        if (!chainIds.includes(chainId as ChainId)) {
            chains[chainId as ChainId] = entry
        } else if (entry.keyPairId !== undefined) {
            droppedKeys.push(entry.keyPairId)
        }
    }
    if (Object.keys(chains).length === 0) {
        throw new LastChainRemovalError(accountId)
    }
    const next = { ...account, chains }
    deps.store().setAccounts(
        accounts.map(held => (held.id === accountId ? next : held)),
    )
    await removeUnreferencedKeys(deps, deps.store().accounts, droppedKeys)
    return next
}
