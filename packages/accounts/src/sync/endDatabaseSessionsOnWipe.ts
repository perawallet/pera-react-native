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
    endDatabaseSessions,
    resumeDatabaseSessions,
    suspendDatabaseSessions,
} from '@perawallet/wallet-core-database'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useAccountsStore } from '../store'

/** Stored from the start of a wipe to its end, or until a later launch finishes it. */
export const WIPE_IN_PROGRESS_KEY = 'wipe-in-progress'

/**
 * For an extension page told that another one changed `WIPE_IN_PROGRESS_KEY`.
 * Returns whether a wipe has begun. A mark that was there at launch is not
 * reported: its wipe died, and must not stop this page from saving.
 */
export const followWipeInProgress = (): boolean => {
    const isWiping =
        getProvider().keyValueStorage.getItem(WIPE_IN_PROGRESS_KEY) !== null
    if (isWiping) suspendDatabaseSessions()
    else resumeDatabaseSessions()
    return isWiping
}

/**
 * A wipe ends the database sessions of the extension page that runs it only.
 * Every other context calls this once, to refuse its own late writes as soon
 * as it reads that all accounts are gone.
 */
export const endDatabaseSessionsOnWipe = (): void => {
    useAccountsStore.subscribe(({ accounts }, previous) => {
        if (accounts.length === 0 && previous.accounts.length > 0) {
            void endDatabaseSessions()
        }
    })
}
