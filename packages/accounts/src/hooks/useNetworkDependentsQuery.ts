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
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { getQueryRenderState } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { accountsChainAdapters } from '../chain-adapter'
import { chainAccountOf } from '../credentials/accessors'
import type { WalletAccount } from '../models'
import { hasSigningKeys } from '../utils'
import { delegatedAddressesQueryOptions } from './delegatedAddressesQueryOptions'

export type UseNetworkDependentsQueryResult = {
    /** On-chain accounts the account's key signs for, held in the wallet or not. */
    dependentCount: number
    isChecking: boolean
    /** Some network could not be asked, so more accounts may depend on the key. */
    isUnverified: boolean
}

const combineLookups = (
    lookups: UseQueryResult<string[]>[],
): UseNetworkDependentsQueryResult => {
    const states = lookups.map(getQueryRenderState)
    return {
        dependentCount: new Set(states.flatMap(({ data }) => data ?? [])).size,
        isChecking: states.some(({ isFetching }) => isFetching),
        isUnverified: states.some(
            ({ isError, isPaused }) => isError || isPaused,
        ),
    }
}

/**
 * Asks the main and test network of every chain `account` holds a key on, the
 * one on screen or not, which accounts that key signs for. The stored state misses
 * the ones the wallet never held or synced. Asks nothing for an account
 * without a local key. Ignores the chain's capability: switching it off stops
 * new delegations, not the ones already on-chain.
 */
export const useNetworkDependentsQuery = (
    account: WalletAccount,
    { enabled }: { enabled: boolean },
): UseNetworkDependentsQueryResult => {
    const { chains } = getProvider()
    const chainIds = hasSigningKeys(account)
        ? (Object.keys(account.chains) as ChainId[])
        : []

    return useQueries({
        queries: chainIds.flatMap(chainId => {
            const entry = chainAccountOf(account, chainId)
            if (
                !entry?.keyPairId ||
                !chains.has(chainId) ||
                !accountsChainAdapters.has(chainId) ||
                !accountsChainAdapters.get(chainId).authority
            ) {
                return []
            }
            const networks = chains
                .get(chainId)
                .descriptor.networks.filter(
                    ({ isDefaultForTier }) => isDefaultForTier,
                )
            return networks.map(({ id: networkId }) => ({
                ...delegatedAddressesQueryOptions(entry.address, {
                    chainId,
                    networkId,
                }),
                enabled,
                // The user is waiting on the answer to go on.
                retry: false,
            }))
        }),
        combine: combineLookups,
    })
}
