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
import type { QueryClient } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useAnyEnabledChainHasCapability } from '@perawallet/wallet-core-chain-shared'
import {
    accountChainEntries,
    accountFundedNetworksQueryOptions,
    chainAccountOf,
    delegationAuthoritiesOf,
    isHoldingsPartlyRead,
    otherRegisteredChainIds,
    useAuthorityAccountIds,
    useFundedAccountIdsQuery,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import {
    isAccountCoveredByCloudBackup,
    useCloudBackupCoverCheck,
} from '../../cloud/hooks/useIsAccountCoveredByCloudBackup'
import { useMnemonicBackupStore } from '../store'
import {
    requiresMnemonicBackupOf,
    resolveBackedUpSeeds,
    useRequiresMnemonicBackupCheck,
} from './useRequiresMnemonicBackupCheck'

const NO_ACCOUNTS: WalletAccount[] = []

export type UseAccountsNeedingMnemonicBackupResult = {
    /** In the order of `accounts`. */
    accounts: WalletAccount[]
    /** True until every account's funding is known. */
    isPending: boolean
}

// `useShouldPromptMnemonicBackup` over a list, for surfaces that count. Unlike
// the banner, which only stays silent, a count of zero claims every account is
// safe, so one whose balance was never read is counted.
export const useAccountsNeedingMnemonicBackup = (
    accounts: WalletAccount[],
    scope: ChainScope,
): UseAccountsNeedingMnemonicBackupResult => {
    const canBackUpMnemonic = useAnyEnabledChainHasCapability('mnemonicBackup')
    const requiresBackup = useRequiresMnemonicBackupCheck()
    const isCoveredByCloudBackup = useCloudBackupCoverCheck()

    const candidates = useMemo(
        () =>
            canBackUpMnemonic
                ? accounts.filter(
                      account =>
                          requiresBackup(account) &&
                          !isCoveredByCloudBackup(account),
                  )
                : NO_ACCOUNTS,
        [canBackUpMnemonic, accounts, requiresBackup, isCoveredByCloudBackup],
    )
    const { fundedAccountIds, failedAccountIds, isPending } =
        useFundedAccountIdsQuery(candidates, scope)
    const authorityAccountIds = useAuthorityAccountIds(
        candidates,
        scope.chainId,
    )

    return useMemo(() => {
        const due = new Set([
            ...fundedAccountIds,
            ...failedAccountIds,
            ...authorityAccountIds,
        ])
        return {
            accounts: candidates.filter(({ id }) => due.has(id)),
            isPending,
        }
    }, [
        candidates,
        fundedAccountIds,
        failedAccountIds,
        authorityAccountIds,
        isPending,
    ])
}

/**
 * `useAccountsNeedingMnemonicBackup` resolved once, for code that acts on a tap
 * rather than renders a count: waits for every funding read instead of
 * reporting pending.
 */
export const findAccountsNeedingMnemonicBackup = async (
    queryClient: QueryClient,
    accounts: WalletAccount[],
    scope: ChainScope,
): Promise<WalletAccount[]> => {
    const { chains } = getProvider()
    const canBackUpMnemonic = chains
        .list()
        .some(({ id }) => chains.capabilities(id).mnemonicBackup)
    if (!canBackUpMnemonic) return []

    const keys = getKeystoreStore().state.keys
    const { backedUpSeedIds } = resolveBackedUpSeeds(
        keys,
        useMnemonicBackupStore.getState().backedUpKeyIds,
    )
    const candidates = accounts.filter(
        account =>
            requiresMnemonicBackupOf(account, keys, backedUpSeedIds) &&
            !isAccountCoveredByCloudBackup(account),
    )
    const addresses = candidates.map(
        account => chainAccountOf(account, scope.chainId)?.address ?? '',
    )
    const authorities = delegationAuthoritiesOf(
        addresses,
        accounts,
        scope.chainId,
    )
    const otherChainIds = otherRegisteredChainIds(scope.chainId)

    const dueFlags = await Promise.all(
        candidates.map(async account => {
            const entries = accountChainEntries(
                account,
                scope.chainId,
                otherChainIds,
            )
            const lookups = await Promise.allSettled(
                entries.map(entry =>
                    queryClient.fetchQuery(
                        accountFundedNetworksQueryOptions(entry, scope),
                    ),
                ),
            )
            return lookups.some(
                (lookup, index) =>
                    lookup.status === 'rejected' ||
                    lookup.value.fundedNetworks.length > 0 ||
                    lookup.value.isUnread ||
                    isHoldingsPartlyRead(entries[index]!, scope),
            )
        }),
    )

    return candidates.filter(
        (_, index) =>
            (dueFlags[index] ?? false) ||
            authorities.has(addresses[index] ?? ''),
    )
}
