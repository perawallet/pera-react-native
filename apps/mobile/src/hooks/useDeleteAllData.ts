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

import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    getActiveConnectionRegistry,
    useOptionalConnectionRegistry,
} from '@perawallet/wallet-core-connections'
import { clearDatabase } from '@perawallet/wallet-core-database'
import { useDeleteDeviceMutation } from '@perawallet/wallet-core-device'
import { useKMS } from '@perawallet/wallet-core-kms'
import { isStoreDisabledError } from '@perawallet/wallet-core-passkeys'
import { usePinCode } from '@perawallet/wallet-core-security'
import { clearAllStores, logger } from '@perawallet/wallet-core-shared'
import {
    clearWalletConnectV2Storage,
    LEGACY_IMPORTED_IDS_KEY,
    LEGACY_STORE_KEY,
} from '@perawallet/wallet-core-walletconnect'
import {
    getProvider,
    clearKeystore,
} from '@perawallet/wallet-extension-provider'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useWidgetWipeStore } from '@modules/widgets'
import { destroyVault } from './destroyVault'

const REACT_QUERY_PERSIST_KEY = 'reactQuery'

export const clearAccountsStore = () => {
    useAccountsStore.persist.clearStorage()
    useAccountsStore.getState().resetState()
}

type UseDeleteAllDataResult = {
    deleteAllData: () => Promise<void>
    /**
     * The same destructive sequence without the settings-flow modal coupling,
     * for the duress wipe. The caller owns any post-wipe routing.
     */
    wipeAllUserData: () => Promise<void>
}

export const useDeleteAllData = (): UseDeleteAllDataResult => {
    const { keys, deleteKey } = useKMS()
    const queryClient = useQueryClient()
    const { mutateAsync: deleteDevices } = useDeleteDeviceMutation()
    const { savePin } = usePinCode()
    // Non-throwing: `AutoLockGuard`'s duress path runs above
    // `ConnectionsProvider`; step 5 falls back to the published registry.
    const contextRegistry = useOptionalConnectionRegistry()

    const wipeAllUserData = useCallback(async () => {
        // Holds the widget writer off until the accounts are gone (step 10).
        useWidgetWipeStore.getState().beginWipe()

        // 1. Abort in-flight queries before we destroy their data sources.
        // Cancellation reverts silently, so — unlike a failed refetch — it
        // never reaches the QueryCache error handler.
        if (queryClient) {
            await queryClient.cancelQueries()
        }

        // 2. Delete every keystore key; the regular and duress PIN records are
        // both canonical secret-key entries.
        if (keys) {
            await Promise.allSettled(
                Array.from(keys.values()).map(async k => {
                    if (k.id) {
                        await deleteKey(k.id)
                    }
                }),
            )
        }

        // 3. Bulk-clear keystore MMKV as safety net for any orphaned keys
        try {
            await clearKeystore()
        } catch (e) {
            logger.error('Failed to clear keystore', { error: e })
        }

        // 4. Clear the native passkey-autofill mirror: the credential providers
        // keep their own copy of the master key and credentials, which does not
        // die with the keystore.
        try {
            await getProvider().passkeyAutofill.clearCredentials()
        } catch (e) {
            // iOS ends the clear with an identity-store sync that rejects
            // with `storeDisabled` when Pera isn't the enabled provider; the
            // state clearing itself has completed by then.
            if (isStoreDisabledError(e)) {
                logger.warn(
                    'AutoFill identity store disabled; native passkey state cleared without identity sync',
                )
            } else {
                logger.error('Failed to clear native passkey autofill state', {
                    error: e,
                })
            }
        }

        // 5. Notify peers, then drop their records. Read at wipe time: the provider
        // may not have mounted when `AutoLockGuard` first rendered. `clear()` is
        // the backstop; these records are not in `clearAllStores`.
        const registry = contextRegistry ?? getActiveConnectionRegistry()
        if (registry) {
            try {
                await registry.disconnectAll()
            } catch (e) {
                logger.error('Failed to disconnect registry connections', {
                    error: e,
                })
            }
        }

        try {
            await getProvider().connections.store.clear()
        } catch (e) {
            logger.error('Failed to clear stored connections', { error: e })
        }

        // The pre-registry blob holds plaintext session keys and is removed
        // only by a fully clean import pass, so an import that never completed
        // would otherwise survive the wipe and re-import on the next launch.
        try {
            getProvider().keyValueStorage.removeItem(LEGACY_STORE_KEY)
            getProvider().keyValueStorage.removeItem(LEGACY_IMPORTED_IDS_KEY)
        } catch (e) {
            logger.error('Failed to remove the legacy WalletConnect store', {
                error: e,
            })
        }

        // 6. Unregister device from push notification backend
        try {
            await deleteDevices()
        } catch (e) {
            logger.error('Failed to delete devices', { error: e })
        }

        // 7. Clear PIN and biometrics from secure storage
        await savePin(null)

        // 8. Empty every table in place; never close + delete + reopen. Tearing the
        // connection down while the sync service has a statement in flight frees
        // the sqlite3 handle under it and SIGSEGVs libexpo-sqlite.so.
        try {
            await clearDatabase()
        } catch (e) {
            logger.error('Failed to clear database', { error: e })
        }

        // 9. Remove legacy (v6) migration data + sentinel so a re-upgrade starts clean
        try {
            await getProvider().migration.resetLegacyData()
        } catch (e) {
            logger.error('Failed to reset legacy migration data', { error: e })
        }

        // 10. Clear all registered stores (this will redirect to onboarding, then show the success popup)
        clearAllStores()

        // The widget snapshot and NFT images live in the App Group, outside
        // every store. After the stores, so nothing is left to write back.
        // The service never throws.
        await getProvider().widgets.clearSnapshot()
        // The watch holds its own copy of the state, QR codes and NFT art; cleared
        // here for the same reason. The service never throws.
        await getProvider().watch.clearState()
        useWidgetWipeStore.getState().endWipe()

        // 11. Drop the React Query cache last. With the active account gone,
        // address-gated queries are disabled, so removing them can't make
        // React Query recreate and refetch against the now-deleted database.
        if (queryClient) {
            queryClient.removeQueries()
        }
        getProvider().keyValueStorage.removeItem(REACT_QUERY_PERSIST_KEY)

        // 12. WalletKit's keychain: no disconnect clears the client seed or an
        // unsettled pairing's symKey. Last, because `clearAllStores` above is
        // what tears the v2 handler down, and a live client mutating after an
        // earlier clear writes its in-memory keychain straight back.
        try {
            clearWalletConnectV2Storage(getProvider().keyValueStorage)
        } catch (e) {
            logger.error('Failed to clear the WalletConnect v2 storage', {
                error: e,
            })
        }

        // 13. Extension only: destroy the password vault so the next wallet
        // gets a fresh master key. Last, because earlier steps may still open
        // sealed material; the shell then routes to CreatePasswordScreen.
        try {
            await destroyVault()
        } catch (e) {
            logger.error('Failed to destroy the vault', { error: e })
        }
    }, [queryClient, keys, deleteKey, savePin, deleteDevices, contextRegistry])

    return { deleteAllData: wipeAllUserData, wipeAllUserData }
}
