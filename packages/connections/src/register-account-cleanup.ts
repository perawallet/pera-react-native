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

import {
    isAccountsStoreTrustedForDeletion,
    useAccountsStore,
    whenAccountsHydrationSettled,
} from '@perawallet/wallet-core-accounts'
import { addressKeyOf } from '@perawallet/wallet-core-chain-contract'
import {
    logger,
    registerAccountCleanup,
    withTimeout,
    type AccountCleanupContext,
} from '@perawallet/wallet-core-shared'
import {
    accountGrantedAt,
    type Connection,
    type ConnectionStoreAPI,
} from '@perawallet/wallet-extension-connections'
import {
    getActiveConnectionRegistry,
    getActiveConnectionStore,
} from './activeRegistry'
import type { ConnectionRegistryClient } from './registry'

// Judged per address by its own grant time: a session switched to a
// re-imported account after its removal holds a fresh grant for it.
export const isConnectionRevokedForAccountRemoval = (
    connection: Pick<
        Connection,
        'accounts' | 'createdAt' | 'accountsGrantedAt'
    >,
): boolean => {
    const revokedThrough = useAccountsStore.getState().connectionRevokedThrough
    return connection.accounts.some(address => {
        const cutoff = revokedThrough?.[addressKeyOf(address)]
        return (
            typeof cutoff === 'number' &&
            accountGrantedAt(connection, address) <= cutoff
        )
    })
}

// Removal waits on this; a v2 disconnect can sit on a relay publish for a
// minute, and its revoked-topic record already covers a crash meanwhile.
const REMOVAL_DISCONNECT_TIMEOUT_MS = 3000

const isWalletConnect = ({ kind }: Connection): boolean =>
    kind === 'walletconnect-v1' || kind === 'walletconnect-v2'

/**
 * Disconnects every connection holding a removed account, so re-importing the
 * address never brings its sessions back without a fresh approval. The whole
 * session goes: not every protocol can drop one account from a live session.
 * One another account still holds the address of loses only what an earlier
 * removal revoked. Addresses pair by `addressKeyOf`: letter case only counts
 * where it tells two addresses apart.
 */
export const disconnectConnectionsForAccount = async ({
    accountAddress,
    heldChainIds = [],
}: AccountCleanupContext): Promise<void> => {
    const registry = getActiveConnectionRegistry()
    const store = getActiveConnectionStore()
    if (!registry || !store) return
    const removed = addressKeyOf(accountAddress)
    const cutoff =
        useAccountsStore.getState().connectionRevokedThrough?.[removed]
    const holding = (await store.list()).filter(({ accounts }) =>
        accounts.some(account => addressKeyOf(account) === removed),
    )
    await Promise.all(
        holding
            .filter(
                connection =>
                    (cutoff !== undefined &&
                        accountGrantedAt(connection, accountAddress) <=
                            cutoff) ||
                    (heldChainIds.length === 0 &&
                        (cutoff === undefined || !isWalletConnect(connection))),
            )
            .map(({ id }) =>
                withTimeout(
                    registry.disconnect(id),
                    REMOVAL_DISCONNECT_TIMEOUT_MS,
                    "disconnecting a removed account's connection",
                ),
            ),
    )
}

registerAccountCleanup(disconnectConnectionsForAccount)

// Before rehydration the revocation map is empty, which reads as nothing revoked.
export const waitForAccountsHydration = (): Promise<void> =>
    new Promise(resolve => {
        if (useAccountsStore.persist.hasHydrated()) {
            resolve()
            return
        }
        const unsubscribe = useAccountsStore.persist.onFinishHydration(() => {
            unsubscribe()
            resolve()
        })
        void whenAccountsHydrationSettled().then(() => {
            unsubscribe()
            resolve()
        })
    })

/**
 * Disconnects every connection granted before one of its addresses was
 * removed: a removal whose cleanup never ran (a crash, a failed step) must not
 * leave a session that re-importing the address would bring back. Driven by
 * the recorded removals only, so a partial account list revokes nothing.
 */
export const disconnectConnectionsOfRemovedAccounts = async (
    registry: Pick<ConnectionRegistryClient, 'disconnect'>,
    store: Pick<ConnectionStoreAPI, 'list'>,
): Promise<void> => {
    await waitForAccountsHydration()
    // A lost revocation map would read as nothing revoked; the next launch retries.
    if (!isAccountsStoreTrustedForDeletion()) {
        logger.warn(
            '[connections] skipping the removed-account sweep: the accounts store was not loaded in full',
        )
        return
    }
    const orphaned = (await store.list()).filter(
        isConnectionRevokedForAccountRemoval,
    )
    const results = await Promise.allSettled(
        orphaned.map(({ id }) => registry.disconnect(id)),
    )
    results.forEach((result, index) => {
        if (result.status === 'rejected') {
            logger.warn(
                '[connections] disconnecting a removed account failed',
                {
                    connectionId: orphaned[index].id,
                    error: result.reason,
                },
            )
        }
    })
}
