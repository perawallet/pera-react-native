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

import { useMemo } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useStableIdList, type Maybe } from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { useAccountChainStateStore, useAccountsStore } from '../store'
import type { WalletAccount } from '../models'
import { chainAccountOf } from '../credentials/accessors'

/**
 * Locally held accounts that `address` is the authority of. Store-only, so it
 * misses delegations made outside the wallet until a rescan imports them —
 * cheap enough to call from render paths, unlike `useDelegatedAddressesQuery`,
 * which asks the indexer.
 */
export const useAccountsDelegatedTo = (
    address: Maybe<string>,
    chainId: ChainId,
): WalletAccount[] => {
    const accounts = useAccountsStore(state => state.accounts)
    // Reads every legacy scope, so any slice write can change the result.
    const chainStates = useAccountChainStateStore(state => state.states)
    return useMemo(() => {
        if (!address || !accountsChainAdapters.has(chainId)) return []
        const authority = accountsChainAdapters.get(chainId).authority
        return authority ? authority.accountsDelegatedTo(address, accounts) : []
        // eslint-disable-next-line react-hooks/exhaustive-deps -- chainStates re-runs the memo: accountsDelegatedTo reads the chain-state store, not its arguments
    }, [address, accounts, chainId, chainStates])
}

/**
 * The list form of `useAccountsDelegatedTo`: the ids of `candidates` that at
 * least one locally held account delegates its signing to, in input order.
 */
export const useAuthorityAccountIds = (
    candidates: WalletAccount[],
    chainId: ChainId,
): string[] => {
    const accounts = useAccountsStore(state => state.accounts)
    const chainStates = useAccountChainStateStore(state => state.states)
    const authorityIds = useMemo(() => {
        if (!accountsChainAdapters.has(chainId)) return []
        const authority = accountsChainAdapters.get(chainId).authority
        if (!authority) return []
        return candidates
            .filter(candidate => {
                const address = chainAccountOf(candidate, chainId)?.address
                return (
                    address !== undefined &&
                    authority.accountsDelegatedTo(address, accounts).length > 0
                )
            })
            .map(({ id }) => id)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- chainStates re-runs the memo: accountsDelegatedTo reads the chain-state store, not its arguments
    }, [candidates, accounts, chainId, chainStates])
    return useStableIdList(authorityIds)
}

/** The addresses in `addresses` that some account in `accounts` delegates to, for code that can't use a hook; reads the chain-state store as it is now. */
export const delegationAuthoritiesOf = (
    addresses: readonly string[],
    accounts: WalletAccount[],
    chainId: ChainId,
): ReadonlySet<string> => {
    if (!accountsChainAdapters.has(chainId)) return new Set<string>()
    const authority = accountsChainAdapters.get(chainId).authority
    if (!authority) return new Set<string>()
    return new Set(
        addresses.filter(
            address =>
                authority.accountsDelegatedTo(address, accounts).length > 0,
        ),
    )
}
