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

import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useStableIdList, type Maybe } from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { getAccountChainStateRow, getAccountFundedNetworks } from '../db'
import type { WalletAccount } from '../models'
import { useHoldingsRefreshStore } from '../store/holdingsRefresh'
import { ensureAccountFetched } from '../sync/account-syncer'
import {
    accountChainEntries,
    useOtherRegisteredChainIds,
    type AccountChainEntry,
} from './accountChainEntries'
import { getAccountFundedNetworksQueryKey } from './querykeys'

export type UseAccountFundedNetworksResult = {
    /** Scope keys (`chain/network`) on which the account holds a non-zero balance of any asset. */
    fundedNetworks: string[]
    /** True once any network shows a non-zero balance. */
    isFunded: boolean
    isPending: boolean
    isError: boolean
}

export type UseFundedAccountIdsQueryResult = {
    /** Ids of the accounts with a non-zero balance on any synced chain and network, in input order. */
    fundedAccountIds: string[]
    /** Ids of the accounts whose lookup failed, or whose balance was never read in full, on some chain, so whether they are funded is unknown. In input order. */
    failedAccountIds: string[]
    isPending: boolean
}

type FundedNetworksLookup = {
    fundedNetworks: string[]
    /** Never read in full on the chain's selected network, so no balance found proves nothing. */
    isUnread: boolean
}

const readScopeOf = (
    { chainId, isHome }: AccountChainEntry,
    scope: ChainScope,
): ChainScope => (isHome ? scope : getSelectedScope(chainId))

/** The last read missed something, though the row it left behind looks complete. */
export const isHoldingsPartlyRead = (
    entry: AccountChainEntry,
    scope: ChainScope,
    failedReads = useHoldingsRefreshStore.getState().failed,
): boolean =>
    failedReads[toScopeKey(readScopeOf(entry, scope))]?.[entry.address] === true

/** One chain address's lookup; shared with the list hook and with code that fetches it outside React. */
export const accountFundedNetworksQueryOptions = (
    entry: AccountChainEntry,
    scope: ChainScope,
) => {
    const { chainId, address, isHome } = entry
    return {
        queryKey: getAccountFundedNetworksQueryKey(address, chainId, scope),
        staleTime: Infinity,
        // SQLite is the source of truth; run offline rather than pausing
        // (see useAccountSummaryQuery).
        networkMode: 'always' as const,
        queryFn: async (): Promise<FundedNetworksLookup> => {
            // Resolves on a failed read too, which leaves no row behind.
            if (isHome) await ensureAccountFetched(address, scope)
            const [fundedNetworks, row] = await Promise.all([
                getAccountFundedNetworks({ accountAddress: address, chainId }),
                getAccountChainStateRow({
                    accountAddress: address,
                    scope: readScopeOf(entry, scope),
                }),
            ])
            const isUnread =
                !row ||
                (accountsChainAdapters.has(chainId) &&
                    accountsChainAdapters
                        .get(chainId)
                        .hasUnreadHoldings?.(row.chainData) === true)
            return { fundedNetworks, isUnread }
        },
    }
}

const combineLookups = (
    lookups: UseQueryResult<FundedNetworksLookup>[],
): UseAccountFundedNetworksResult => {
    const fundedNetworks = [
        ...new Set(
            lookups.flatMap(lookup => lookup.data?.fundedNetworks ?? []),
        ),
    ]
    return {
        fundedNetworks,
        isFunded: fundedNetworks.length > 0,
        isPending: lookups.some(lookup => lookup.isPending),
        isError: lookups.some(lookup => lookup.isError),
    }
}

/**
 * Whether an account holds anything on *any* chain and network the wallet has
 * synced, for decisions that outlive the network switcher — a key-loss
 * warning, say.
 *
 * One indexed SQL read per chain address, cheap enough for list rows. Only the
 * active scope's address is force-fetched when missing; the rest are whatever
 * previous syncs left behind, since the background sync only ever polls the
 * network in use.
 */
export const useAccountFundedNetworksQuery = (
    account: Maybe<WalletAccount>,
    scope: ChainScope,
): UseAccountFundedNetworksResult => {
    const otherChainIds = useOtherRegisteredChainIds(scope.chainId)
    const entries = account
        ? accountChainEntries(account, scope.chainId, otherChainIds)
        : []

    return useQueries({
        queries: entries.map(entry =>
            accountFundedNetworksQueryOptions(entry, scope),
        ),
        combine: combineLookups,
    })
}

/**
 * The list form of `useAccountFundedNetworksQuery`: which of `accounts` hold
 * anything on any synced chain and network. Shares its cache entries, so it
 * costs nothing extra where the single-account hook already ran.
 */
export const useFundedAccountIdsQuery = (
    accounts: WalletAccount[],
    scope: ChainScope,
): UseFundedAccountIdsQueryResult => {
    const otherChainIds = useOtherRegisteredChainIds(scope.chainId)
    const failedReads = useHoldingsRefreshStore(state => state.failed)
    const owners: string[] = []
    // A read that missed the tokens still leaves a row behind. Taken from the
    // store, since a read that makes it good may change nothing the queries see.
    const isPartlyRead: boolean[] = []
    const queries = accounts.flatMap(account =>
        accountChainEntries(account, scope.chainId, otherChainIds).map(
            entry => {
                owners.push(account.id)
                isPartlyRead.push(
                    isHoldingsPartlyRead(entry, scope, failedReads),
                )
                return accountFundedNetworksQueryOptions(entry, scope)
            },
        ),
    )

    const combine = (lookups: UseQueryResult<FundedNetworksLookup>[]) => ({
        fundedIds: new Set(
            lookups.flatMap((lookup, index) =>
                lookup.data?.fundedNetworks.length ? [owners[index]] : [],
            ),
        ),
        failedIds: new Set(
            lookups.flatMap((lookup, index) =>
                lookup.isError ||
                ((lookup.data?.isUnread || isPartlyRead[index]) &&
                    !lookup.data?.fundedNetworks.length)
                    ? [owners[index]]
                    : [],
            ),
        ),
        isPending: lookups.some(lookup => lookup.isPending),
    })

    const { fundedIds, failedIds, isPending } = useQueries({
        queries,
        combine,
    })
    const fundedAccountIds = useStableIdList(
        accounts.filter(({ id }) => fundedIds.has(id)).map(({ id }) => id),
    )
    const failedAccountIds = useStableIdList(
        accounts.filter(({ id }) => failedIds.has(id)).map(({ id }) => id),
    )
    return { fundedAccountIds, failedAccountIds, isPending }
}
