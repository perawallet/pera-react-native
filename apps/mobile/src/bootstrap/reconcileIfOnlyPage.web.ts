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
    reconcileAccountsAndKeys,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    logger,
    PROVISIONAL_SEEDS_STORAGE_KEY,
    withLockIfFree,
} from '@perawallet/wallet-core-shared'
import { isKvInStep } from '@perawallet/wallet-extension-platform-chrome'
import {
    getKeystoreStore,
    refreshSharedKeys,
} from '@perawallet/wallet-extension-provider'

const OPEN_PAGE_LOCK = 'wallet-page-open'

const holdPageLock = (): Promise<void> =>
    new Promise(held => {
        navigator.locks
            .request(OPEN_PAGE_LOCK, { mode: 'shared' }, () => {
                held()
                return new Promise<never>(() => {})
            })
            .catch(() => held())
    })

const reconcile = async (unrecoverableCount: number): Promise<void> => {
    try {
        const names = [
            ...[useAccountsStore, useAccountRemovalTombstoneStore].map(
                store => store.persist.getOptions().name ?? '',
            ),
            PROVISIONAL_SEEDS_STORAGE_KEY,
        ]
        // A page that just closed can have written what this one hasn't heard of yet.
        if (!(await isKvInStep(names))) return
        await refreshSharedKeys()
        const malformed = getKeystoreStore().state.keys.filter(
            key => typeof key.type !== 'string',
        )
        await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: unrecoverableCount + malformed.length,
        })
    } catch (error) {
        logger.error('Accounts and keystore reconciliation was skipped', {
            error,
        })
    }
}

/**
 * Runs the boot reconciliation only while no other extension page is open: a
 * key another page has saved but not yet stored an account for looks unused
 * from here. Every page holds the lock from its boot until it closes, so a page
 * that finds it taken leaves the pass to a later boot, and one that opens
 * during the pass waits for it. Never rejects.
 */
export const reconcileIfOnlyPage = async (
    unrecoverableCount: number,
): Promise<void> => {
    if (!navigator.locks) return
    await withLockIfFree(OPEN_PAGE_LOCK, () => reconcile(unrecoverableCount))
    await holdPageLock()
}
