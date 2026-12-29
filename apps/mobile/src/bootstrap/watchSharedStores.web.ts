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
    endDatabaseSessionsOnWipe,
    followWipeInProgress,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    useHiddenTokensStore,
    useKeptTokensStore,
    WIPE_IN_PROGRESS_KEY,
} from '@perawallet/wallet-core-accounts'
import {
    suspendBackupSync,
    useBackupSyncStateStore,
    useCloudBackupStore,
} from '@perawallet/wallet-core-backup'
import { useContactsStore } from '@perawallet/wallet-core-contacts'
import { useCurrenciesStore } from '@perawallet/wallet-core-currencies'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import { logger } from '@perawallet/wallet-core-shared'
import { onExternalKvChange } from '@perawallet/wallet-extension-platform-chrome'
import { refreshSharedKeys } from '@perawallet/wallet-extension-provider'
import { queryClient } from '@providers/queryClient'

// Written together with a keystore change: an account after its key is added,
// a tombstone cleared after its keys are deleted.
const KEY_STORES = [useAccountsStore, useAccountRemovalTombstoneStore]

// A sync compares the backup's sync state with all the others: one left out
// would look edited here, and its old value would replace the backup's.
const PLAIN_STORES = [
    useSettingsStore,
    useDeviceStore,
    useContactsStore,
    useCurrenciesStore,
    useHiddenTokensStore,
    useKeptTokensStore,
    useBackupSyncStateStore,
]

// A page keeps the account it has open while that account still exists; another
// page's selection must not move this one.
const keepOwnSelection = (): void => {
    const { merge } = useAccountsStore.persist.getOptions()
    useAccountsStore.persist.setOptions({
        merge: (stored, current) => {
            const next = merge?.(stored, current) ?? current
            const own = current.selectedAccountId
            return next.accounts.some(({ id }) => id === own)
                ? { ...next, selectedAccountId: own }
                : next
        },
    })
}

/**
 * Re-reads a store when another extension page writes it. Every write saves
 * the whole store, so a page holding an old copy would undo the other's change.
 * The network store is left out: a switch would move an open send to the other
 * network.
 */
export const watchSharedStores = (): (() => void) => {
    keepOwnSelection()
    endDatabaseSessionsOnWipe()
    const stop = onExternalKvChange(key => {
        if (key === WIPE_IN_PROGRESS_KEY) {
            if (followWipeInProgress()) void suspendBackupSync()
            // This page saves its whole query cache on the next change. At the
            // end too: until the accounts are gone, open screens fill it again.
            queryClient.clear()
            return
        }
        const isNamed = (store: {
            persist: { getOptions: () => { name?: string } }
        }) => store.persist.getOptions().name === key
        const keyStore = KEY_STORES.find(isNamed)
        const store = keyStore ?? PLAIN_STORES.find(isNamed)
        void store?.persist.rehydrate()
        const isBackupSetUp = isNamed(useCloudBackupStore)
        if (!keyStore && !isBackupSetUp) return
        const refreshed = refreshSharedKeys().catch((error: unknown) => {
            logger.error('Could not re-read the keys another page changed', {
                error,
            })
        })
        // Its backup id is what starts the sync, which needs the keys by then.
        if (isBackupSetUp) {
            void refreshed.then(() => useCloudBackupStore.persist.rehydrate())
        }
    })
    // Another page may have withdrawn analytics consent, or wiped, between this
    // page creating the store and listening.
    void useSettingsStore.persist.rehydrate()
    return stop
}
