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

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { clearDatabase } from '@perawallet/wallet-core-database'
import { useKMS } from '@perawallet/wallet-core-kms'
import { usePinCode } from '@perawallet/wallet-core-security'
import { clearAllStores, logger } from '@perawallet/wallet-core-shared'
import {
    getProvider,
    clearKeystore,
} from '@perawallet/wallet-extension-provider'

const REACT_QUERY_PERSIST_KEY = 'reactQuery'
const WIPE_IN_PROGRESS_KEY = 'wipe-in-progress'

/**
 * Whether a killed process left a wipe unfinished. The keystore (PIN record
 * included) goes first and the persisted accounts last, so an unfinished wipe
 * would otherwise relaunch unlocked over the accounts it was deleting.
 */
export const hasPendingWipe = (): boolean =>
    getProvider().keyValueStorage.getItem(WIPE_IN_PROGRESS_KEY) !== null

const clearPendingWipe = (): void => {
    const storage = getProvider().keyValueStorage
    storage.removeItem(WIPE_IN_PROGRESS_KEY)
    try {
        storage.trim?.()
    } catch (error) {
        logger.warn('Unable to compact storage after the wipe', { error })
    }
}

export const clearAccountsStore = () => {
    useAccountsStore.persist.clearStorage()
    useAccountsStore.getState().resetState()
}

type UseDeleteAllDataResult = {
    /** A failed wipe leaves the pending-wipe marker for the next launch. */
    deleteAllData: () => Promise<void>
    /** Completes a pending wipe, if any. */
    finishPendingWipe: () => Promise<void>
}

export const useDeleteAllData = (): UseDeleteAllDataResult => {
    const { keys, deleteKey } = useKMS()
    const queryClient = useQueryClient()
    const { savePin } = usePinCode()

    const runWipe = useCallback(async () => {
        // Only steps whose leftovers could reopen the wallet fail the wipe and
        // keep the marker; a persistent failure anywhere else would otherwise
        // block every later wipe for good.
        const localFailures: unknown[] = []

        // Abort in-flight queries before we destroy their data sources.
        // Cancellation reverts silently, so — unlike a failed refetch — it
        // never reaches the QueryCache error handler.
        if (queryClient) {
            await queryClient.cancelQueries()
        }

        if (keys) {
            await Promise.allSettled(
                Array.from(keys.values()).map(async k => {
                    if (k.id) {
                        await deleteKey(k.id)
                    }
                }),
            )
        }

        // Bulk-clear the keystore, including orphaned records, and destroy
        // its master key.
        try {
            await clearKeystore()
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to clear keystore', { error: e })
        }

        // Clears biometrics with the PIN.
        try {
            await savePin(null)
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to clear the PIN record', { error: e })
        }

        // Empty every table in place; never close + delete + reopen. Tearing the
        // connection down while the sync service has a statement in flight frees
        // the sqlite3 handle under it and SIGSEGVs libexpo-sqlite.so.
        try {
            await clearDatabase()
        } catch (e) {
            logger.error('Failed to clear database', { error: e })
        }

        // Emptying the accounts store is what routes back to Welcome.
        try {
            clearAllStores()
        } catch (e) {
            localFailures.push(e)
            logger.error('Failed to clear persisted wallet stores', {
                error: e,
            })
        }

        // Drop the React Query cache last. With the active account gone,
        // address-gated queries are disabled, so removing them can't make
        // React Query recreate and refetch against the now-deleted database.
        try {
            queryClient?.removeQueries()
            getProvider().keyValueStorage.removeItem(REACT_QUERY_PERSIST_KEY)
        } catch (e) {
            logger.error('Failed to clear the query cache', { error: e })
        }

        // Finish the independent cleanups before leaving the marker for retry.
        if (localFailures.length > 0) {
            throw new AggregateError(
                localFailures,
                'Some wallet data could not be cleared',
            )
        }
    }, [queryClient, keys, deleteKey, savePin])

    const deleteAllData = useCallback(async () => {
        // Before anything is destroyed, so a kill at any later step
        // relaunches into the rest of the wipe (see `hasPendingWipe`).
        getProvider().keyValueStorage.setItem(
            WIPE_IN_PROGRESS_KEY,
            'delete-all',
        )
        try {
            await runWipe()
            clearPendingWipe()
        } catch (error) {
            clearAccountsStore()
            throw error
        }
    }, [runWipe])

    const finishPendingWipe = useCallback(async () => {
        if (!hasPendingWipe()) return
        await deleteAllData()
    }, [deleteAllData])

    return { deleteAllData, finishPendingWipe }
}
