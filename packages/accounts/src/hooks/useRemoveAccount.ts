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

import { useQueryClient } from '@tanstack/react-query'
import { logger } from '@perawallet/wallet-core-shared'
import { invalidateAssetQueries } from '@perawallet/wallet-core-assets'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { useAccountRemovalTombstoneStore, useAccountsStore } from '../store'
import {
    deleteAccountKeys,
    planAccountKeyRemoval,
} from '../reconcile/accountKeyRemoval'
import { cleanupRemovedAccountData } from '../cleanup'
import { settleAccountFetches } from '../sync/account-syncer'
import { AccountIsAuthorityError } from '../errors'
import {
    accountsDelegatedToAccount,
    findAccountByAnyChainAddress,
    isWatchAccount,
} from '../utils'
import {
    invalidateAccountQueries,
    removeAccountQueriesForAddresses,
} from './querykeys'

export type RemoveAccountOptions = {
    /** Removes an account others delegate their signing to: its key is
     *  already gone, and the record has to go before a restore can bring it
     *  back. */
    allowDelegatedAccounts?: boolean
}

export const useRemoveAccount = () => {
    const setAccounts = useAccountsStore(state => state.setAccounts)
    const queryClient = useQueryClient()

    /** @throws AccountIsAuthorityError */
    return async (
        id: string,
        { allowDelegatedAccounts = false }: RemoveAccountOptions = {},
    ) => {
        // Read at the call: the caller may have waited on a sync that added
        // accounts since it rendered.
        const { accounts, preservedRecords } = useAccountsStore.getState()
        const account = accounts.find(a => a.id === id)
        const dependents =
            account && !allowDelegatedAccounts
                ? accountsDelegatedToAccount(account, accounts)
                : []
        if (dependents.length > 0)
            throw new AccountIsAuthorityError(dependents.length)
        const remaining = accounts.filter(a => a.id !== id)
        const plan = account
            ? planAccountKeyRemoval(
                  account,
                  { accounts: remaining, preservedRecords },
                  getKeystoreStore().state.keys,
              )
            : undefined
        const tombstone =
            plan && plan.keyIds.length + plan.seedIds.length > 0
                ? plan
                : undefined
        const tombstones = useAccountRemovalTombstoneStore.getState()

        const addresses = account
            ? Object.values(account.chains).flatMap(
                  entry => entry?.address ?? [],
              )
            : []
        const goneAddresses = addresses.filter(
            address => !findAccountByAnyChainAddress(remaining, address),
        )
        // A session stays only for an account that can still answer it: left to
        // a watch account, it would sign again once the key is re-imported.
        const signers = remaining.filter(held => !isWatchAccount(held))
        const revokedAddresses = addresses.filter(
            address => !findAccountByAnyChainAddress(signers, address),
        )
        // The record goes before its keys: an interruption between the two
        // leaves a key the tombstone lets the next boot finish deleting, not
        // a record whose key is gone.
        if (tombstone) tombstones.addTombstone(tombstone)
        try {
            setAccounts([...remaining], revokedAddresses)
        } catch (error) {
            if (tombstone) tombstones.clearTombstone(tombstone.accountId)
            throw error
        }
        if (tombstone) {
            try {
                const isFinished = await deleteAccountKeys(
                    tombstone,
                    useAccountsStore.getState(),
                )
                if (isFinished) tombstones.clearTombstone(tombstone.accountId)
            } catch (error) {
                // The account is already gone, so failing the removal would be
                // the bigger lie; the next boot finishes the delete.
                logger.error('Account key deletion was interrupted', {
                    error,
                })
            }
        }
        // Async, non-blocking: drop the account's holdings + balance and prune
        // any now-orphaned assets/prices, then refresh caches so search stops
        // showing the removed account's assets. Failures must not surface to
        // the removal flow.
        const cleanup = async () => {
            // One at a time: every cleanup writes through the one database
            // connection. One address failing must not skip the next one's.
            let failure: unknown = null
            for (const accountAddress of addresses) {
                await cleanupRemovedAccountData({ accountAddress }).catch(
                    (error: unknown) => {
                        failure = error
                    },
                )
            }
            if (failure !== null) {
                logger.error(
                    failure instanceof Error
                        ? failure
                        : new Error('Account removal cleanup failed'),
                )
                return
            }
            // Evict the gone account's own queries (e.g. its large holdings
            // page) so they don't linger in cache until gcTime. Then refresh
            // the rest: multi-account aggregates, and asset metadata/prices.
            removeAccountQueriesForAddresses(queryClient, goneAddresses)
            invalidateAccountQueries(queryClient)
            invalidateAssetQueries(queryClient)
        }
        // A read already in flight saves its rows after the first cleanup.
        const inFlightReads = settleAccountFetches(addresses)
        void cleanup().then(async () => {
            if (await inFlightReads) await cleanup()
        })
    }
}
