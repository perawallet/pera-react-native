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
    useAccountsStore,
    WIPE_IN_PROGRESS_KEY,
} from '@perawallet/wallet-core-accounts'
import { suspendBackupSync } from '@perawallet/wallet-core-backup'
import {
    getActiveConnectionRegistry,
    useOptionalConnectionRegistry,
} from '@perawallet/wallet-core-connections'
import {
    endDatabaseSessions,
    PHISHING_LIST_TABLES,
} from '@perawallet/wallet-core-database'
import {
    captureDevicesForDeletion,
    removeLeftoverDeviceSecrets,
} from '@perawallet/wallet-core-device'
import { useKMS } from '@perawallet/wallet-core-kms'
import {
    isStoreDisabledError,
    withPasskeyAutofillPaused,
} from '@perawallet/wallet-core-passkeys'
import { usePinCode } from '@perawallet/wallet-core-security'
import { denyAnalyticsConsent } from '@perawallet/wallet-core-settings'
import {
    clearAllStores,
    logger,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { PHISHING_LIST_STORE_NAME } from '@perawallet/wallet-core-site-safety'
import {
    clearWalletConnectV1Storage,
    clearWalletConnectV2Storage,
    LEGACY_IMPORTED_IDS_KEY,
    LEGACY_STORE_KEY,
} from '@perawallet/wallet-core-walletconnect'
import {
    getProvider,
    clearKeystore,
} from '@perawallet/wallet-extension-provider'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef } from 'react'
import { suspendWebViews } from '@modules/webview'
import { QUERY_CACHE_STORAGE_KEY } from '@providers/query-cache-persister'
import { clearStagedFiles } from '@utils/stagedFiles'
import { clearWalletDatabase } from './clearWalletDatabase'
import { destroyVault } from './destroyVault'
import { useWipeRecoveryStore } from './useWipeRecoveryStore'
import { withDevicesHeld } from './withDevicesHeld'

// Past it a run still going is refused every later import, so nothing is lost
// by not waiting: a backup request over a dead network can take minutes.
const BACKUP_SYNC_WAIT_MS = 3000
const DISCONNECT_WAIT_MS = 3000
const WEB_VIEW_CLEAR_PENDING_KEY = 'web-view-clear-pending'
const WEB_VIEW_CLEAR_MAX_RETRIES = 3

/** What a wipe was for: a duress wipe ends on a decoy wallet, not onboarding. */
export type WipeKind = 'delete-all' | 'duress'

/**
 * The wipe a killed process left unfinished, if any. The keystore (PIN record
 * included) goes first and the persisted accounts last, so an unfinished wipe
 * would otherwise relaunch unlocked over the accounts it was deleting.
 */
export const readPendingWipe = (): Nullable<WipeKind> => {
    const value = getProvider().keyValueStorage.getItem(WIPE_IN_PROGRESS_KEY)
    if (value === null) return null
    // Anything unrecognised still resumes, as the wipe that keeps no data.
    return value === 'duress' ? 'duress' : 'delete-all'
}

export const clearPendingWipe = (): void => {
    const storage = getProvider().keyValueStorage
    storage.removeItem(WIPE_IN_PROGRESS_KEY)
    useWipeRecoveryStore.setState(false)
    try {
        storage.trim?.()
    } catch (error) {
        logger.warn('Unable to compact storage after the wipe', { error })
    }
}

/**
 * Clears the in-app browser data a wipe could not, at the next launches. Gives
 * up after a few: a platform that always fails must not clear a later wallet's
 * sites at every launch.
 */
export const retryWebViewDataClear = async (): Promise<void> => {
    try {
        const storage = getProvider().keyValueStorage
        const pending = storage.getItem(WEB_VIEW_CLEAR_PENDING_KEY)
        if (pending === null) return
        const attempts = Number(pending) || 0
        if (attempts >= WEB_VIEW_CLEAR_MAX_RETRIES) {
            storage.removeItem(WEB_VIEW_CLEAR_PENDING_KEY)
            logger.error('Gave up clearing the in-app browser data')
            return
        }
        // Counted before the attempt, so a launch killed during it counts too.
        storage.setItem(WEB_VIEW_CLEAR_PENDING_KEY, String(attempts + 1))
        await getProvider().webViewData.clear()
        storage.removeItem(WEB_VIEW_CLEAR_PENDING_KEY)
    } catch (error) {
        logger.error('Failed to clear the in-app browser data again', { error })
    }
}

// Never resumed: the lifecycle starts it again for the next backup set up.
const stopBackupSync = async (): Promise<void> => {
    try {
        await withTimeout(
            suspendBackupSync(),
            BACKUP_SYNC_WAIT_MS,
            'Stopping backup sync',
        )
    } catch (error) {
        logger.warn('Wiping over a backup sync still running', { error })
    }
}

export const clearAccountsStore = () => {
    useAccountsStore.persist.clearStorage()
    useAccountsStore.getState().resetState()
}

export type DeleteAllDataOutcome = {
    /** The wallet is gone, but some saved data couldn't be removed. */
    hasLeftoverData: boolean
}

type UseDeleteAllDataResult = {
    deleteAllData: () => Promise<DeleteAllDataOutcome>
    /**
     * The same destructive sequence without the settings-flow modal coupling,
     * for the duress wipe. The caller owns any post-wipe routing. A `duress`
     * wipe leaves the pending-wipe marker for the caller to clear once the
     * decoy exists. A failed wipe leaves the marker for the next launch.
     */
    wipeAllUserData: (kind?: WipeKind) => Promise<void>
    /** Completes a pending wipe, if any, without provisioning a decoy. */
    finishPendingWipe: () => Promise<void>
}

export const useDeleteAllData = (): UseDeleteAllDataResult => {
    const { keys, deleteKey } = useKMS()
    const queryClient = useQueryClient()
    const { savePin } = usePinCode()
    // Non-throwing: `AutoLockGuard`'s duress path runs above
    // `ConnectionsProvider`; step 5 falls back to the published registry.
    const contextRegistry = useOptionalConnectionRegistry()

    const wipeKindRef = useRef<WipeKind>('delete-all')

    const runWipe = useCallback(async () => {
        // Only steps whose leftovers could reopen the wallet fail the wipe and
        // keep the marker; a persistent failure anywhere else would otherwise
        // hold the app on the recovery screen for good.
        const localFailures: unknown[] = []

        // Before the keystore: an import under way would write keys back to it.
        await stopBackupSync()

        // The key store is empty by the time the devices are deleted.
        const deleteDevices = await captureDevicesForDeletion()

        // 1. Abort in-flight queries before we destroy their data sources.
        // Cancellation reverts silently, so — unlike a failed refetch — it
        // never reaches the QueryCache error handler.
        if (queryClient) {
            await queryClient.cancelQueries()
        }

        await withPasskeyAutofillPaused(async () => {
            // 2. Keystore mutations publish updates that otherwise re-bootstrap
            // the native credential provider while its wallet is being wiped.
            if (keys) {
                await Promise.allSettled(
                    Array.from(keys.values()).map(async k => {
                        if (k.id) {
                            await deleteKey(k.id)
                        }
                    }),
                )
            }

            // 3. Bulk-clear the keystore, including orphaned records, and
            // destroy its master key.
            try {
                await clearKeystore()
            } catch (e) {
                localFailures.push(e)
                logger.error('Failed to clear keystore', { error: e })
            }

            // 4. The credential provider's native copy has independent storage.
            try {
                await getProvider().passkeyAutofill.clearCredentials()
            } catch (e) {
                // On iOS the final identity-store sync may reject after cleanup.
                if (isStoreDisabledError(e)) {
                    logger.warn(
                        'AutoFill identity store disabled; native passkey state cleared without identity sync',
                    )
                } else {
                    logger.error(
                        'Failed to clear native passkey autofill state',
                        { error: e },
                    )
                }
            }
        })

        // 5. Notify peers, then drop their records. Read at wipe time: the provider
        // may not have mounted when `AutoLockGuard` first rendered. `clear()` is
        // the backstop; these records are not in `clearAllStores`.
        const registry = contextRegistry ?? getActiveConnectionRegistry()
        if (registry) {
            try {
                // An unreachable WalletConnect relay takes a minute to give up.
                const goodbye = registry.disconnectAll()
                await withTimeout(goodbye, DISCONNECT_WAIT_MS, 'Disconnecting')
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
        try {
            await savePin(null)
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to clear the PIN record', { error: e })
        }

        // 8. Remove legacy (v6) migration data + sentinel so a re-upgrade starts clean.
        // Deliberately not behind the legacy-wipe flag: a full wipe the user asked
        // for, duress included, must remove the Pera 6 copy too.
        try {
            await getProvider().migration.resetLegacyData()
        } catch (e) {
            logger.error('Failed to reset legacy migration data', { error: e })
        }

        // 9. Clear all registered stores (this will redirect to onboarding, then show the success popup)
        // A save still under way would write to the stores just cleared, and a
        // return to the foreground may have started the backup sync again.
        await Promise.all([endDatabaseSessions(), stopBackupSync()])
        try {
            // The phishing lists are public, and until a refresh refills them
            // every site would read as unchecked.
            clearAllStores({ skip: [PHISHING_LIST_STORE_NAME] })
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to clear persisted wallet stores', {
                error: e,
            })
        }

        // WalletKit's keychain: no disconnect clears the client seed or an unsettled
        // pairing's symKey. No `await` since `clearAllStores`: that is what replaces
        // the client, and only one started after this clear can save again.
        try {
            clearWalletConnectV2Storage(getProvider().keyValueStorage)
        } catch (e) {
            logger.error('Failed to clear the WalletConnect v2 storage', {
                error: e,
            })
        }

        // Before the cleared answer can render: asking again would show the
        // coercer that something was wiped.
        if (wipeKindRef.current === 'duress') denyAnalyticsConsent()

        // 10. Drop the React Query cache last. With the active account gone,
        // address-gated queries are disabled, so removing them can't make
        // React Query recreate and refetch against the now-deleted database.
        try {
            queryClient?.removeQueries()
            getProvider().keyValueStorage.removeItem(QUERY_CACHE_STORAGE_KEY)
        } catch (e) {
            logger.error('Failed to clear the query cache', { error: e })
        }

        // 11. After the stores, or a read started while they still held the
        // accounts could save them again. Empty every table in place; never
        // close + delete + reopen. Tearing the connection down while the sync
        // service has a statement in flight frees the sqlite3 handle under it
        // and SIGSEGVs libexpo-sqlite.so.
        const hasLeftoverData = !(await clearWalletDatabase({
            keep: PHISHING_LIST_TABLES,
        }))

        // 12. The v1 keys go with their session, which a failed disconnect leaves.
        try {
            clearWalletConnectV1Storage(getProvider().keyValueStorage)
        } catch (e) {
            logger.error('Failed to clear the WalletConnect v1 storage', {
                error: e,
            })
        }

        // 13. Sites remember their visitor, and what they were connected to. The
        // stores close only the browser overlay; a page a screen still shows
        // would write its data back.
        const resumeWebViews = await suspendWebViews()
        try {
            await getProvider().webViewData.clear()
        } catch (e) {
            logger.error('Failed to clear the in-app browser data', {
                error: e,
            })
            try {
                getProvider().keyValueStorage.setItem(
                    WEB_VIEW_CLEAR_PENDING_KEY,
                    '0',
                )
            } catch (error) {
                logger.warn('Unable to schedule another browser data clear', {
                    error,
                })
            }
        } finally {
            resumeWebViews()
        }

        // 14. History and statements that were shared, and saved NFT media.
        try {
            clearStagedFiles()
        } catch (e) {
            logger.error('Failed to delete the shared files', { error: e })
        }

        // 15. Extension only: destroy the password vault so the next wallet
        // gets a fresh master key. Last, because earlier steps may still open
        // sealed material; the shell then routes to CreatePasswordScreen.
        try {
            await destroyVault()
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to destroy the vault', { error: e })
        }

        // 16. A device secret committed after step 3. One that is left can't
        // reopen the wallet, and the next one uses or replaces it.
        try {
            await removeLeftoverDeviceSecrets()
        } catch (e) {
            logger.error('Failed to remove leftover device secrets', {
                error: e,
            })
        }

        // Finish the independent cleanups before leaving the marker for retry.
        if (localFailures.length > 0) {
            throw new AggregateError(
                localFailures,
                'Some wallet data could not be cleared',
            )
        }

        return { hasLeftoverData }
    }, [queryClient, keys, deleteKey, savePin, contextRegistry])

    const wipe = useCallback(
        async (kind: WipeKind): Promise<DeleteAllDataOutcome> => {
            // Stored rather than only switched off, and before the marker, so a
            // relaunch into the rest of the wipe sends nothing either.
            denyAnalyticsConsent()
            wipeKindRef.current = kind
            // Before anything is destroyed, so a kill at any later step
            // relaunches into the rest of the wipe (see `readPendingWipe`).
            const storage = getProvider().keyValueStorage
            // The extension's other pages hear of changes only, and a wipe that
            // died may have left the same mark.
            if (storage.getItem(WIPE_IN_PROGRESS_KEY) === kind) {
                storage.removeItem(WIPE_IN_PROGRESS_KEY)
            }
            storage.setItem(WIPE_IN_PROGRESS_KEY, kind)
            try {
                const outcome = await withDevicesHeld(runWipe)
                if (kind !== 'duress') clearPendingWipe()
                return outcome
            } catch (error) {
                // Under duress a recovery screen would show the coercer that
                // something was wiped; the marker alone finishes it next launch.
                if (kind !== 'duress') useWipeRecoveryStore.setState(true)
                clearAccountsStore()
                throw error
            }
        },
        [runWipe],
    )

    const deleteAllData = useCallback(() => wipe('delete-all'), [wipe])

    // Returns nothing, so a duress caller has no leftover data to react to.
    const wipeAllUserData = useCallback(
        async (kind: WipeKind = 'delete-all') => {
            await wipe(kind)
        },
        [wipe],
    )

    const finishPendingWipe = useCallback(async () => {
        const pending = readPendingWipe()
        if (pending === null) return
        await wipeAllUserData(pending)
        clearPendingWipe()
    }, [wipeAllUserData])

    return {
        deleteAllData,
        wipeAllUserData,
        finishPendingWipe,
    }
}
