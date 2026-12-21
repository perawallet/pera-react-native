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
import type { WalletAccount } from '../models'
import {
    declineFoundAccounts,
    FOUND_ACCOUNTS_SNOOZE_MS,
    restoreFoundAccounts,
} from '../reconcile'
import { useAccountRecoveryStore } from '../store'

export type UseFoundAccountsResult = {
    foundAccounts: WalletAccount[]
    /** Whether the wallets found on this device should be offered now. */
    isOffered: boolean
    /** Adds the found accounts whose keys are still there; throws if they cannot be stored. */
    restore: () => WalletAccount[]
    /** Hides them for `FOUND_ACCOUNTS_SNOOZE_MS`, across launches. Keeps their keys. */
    snooze: () => void
    /** Hides them on every later launch. Keeps their keys. */
    decline: () => void
}

export const useFoundAccounts = (): UseFoundAccountsResult => {
    const foundAccounts = useAccountRecoveryStore(state => state.foundAccounts)
    const restore = useCallback(() => restoreFoundAccounts(), [])
    const snooze = useCallback(
        () => declineFoundAccounts(Date.now() + FOUND_ACCOUNTS_SNOOZE_MS),
        [],
    )
    const decline = useCallback(() => declineFoundAccounts(null), [])

    return {
        foundAccounts,
        isOffered: foundAccounts.length > 0,
        restore,
        snooze,
        decline,
    }
}
