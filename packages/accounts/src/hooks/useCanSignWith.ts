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

import { useCallback, useMemo } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Maybe } from '@perawallet/wallet-core-shared'
import { chainAccountOf } from '../credentials'
import type { WalletAccount } from '../models'
import { canSignWith } from '../signer-resolution'
import { useAccountChainStateStore, useAccountsStore } from '../store'
import { useRegisteredChainIds } from './accountChainEntries'
import { useSelectedChainStates } from './useSelectedChainStates'

/** `account` need not be held; whatever signs for it on `chainId` must be. */
export const useCanSignWith = (
    account: Maybe<WalletAccount>,
    chainId: ChainId,
): boolean => {
    const accounts = useAccountsStore(state => state.accounts)
    const chainStates = useSelectedChainStates(chainId)
    return useMemo(
        () => !!account && canSignWith(account, accounts, chainId),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- canSignWith reads the selected network's chain states from the store
        [account, accounts, chainId, chainStates],
    )
}

/** {@link useCanSignWith} for checking several accounts or chains in one render. */
export const useCanSignWithCheck = (): ((
    account: WalletAccount,
    chainId: ChainId,
) => boolean) => {
    const accounts = useAccountsStore(state => state.accounts)
    const chainStates = useAccountChainStateStore(state => state.states)
    return useCallback(
        (account: WalletAccount, chainId: ChainId) =>
            canSignWith(account, accounts, chainId),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- chainStates re-creates the check: canSignWith reads the chain-state store, not its arguments
        [accounts, chainStates],
    )
}

/** Whether something held signs for `account` on any registered chain it holds. */
export const useCanSignOnAnyChain = (account: WalletAccount): boolean => {
    const canSignOn = useCanSignWithCheck()
    // Some resolvers answer on custody alone, so a chain the account isn't on can still say yes.
    return useRegisteredChainIds().some(
        chainId =>
            chainAccountOf(account, chainId) !== undefined &&
            canSignOn(account, chainId),
    )
}
