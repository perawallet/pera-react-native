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
    getAllAccounts,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { PHISHING_LIST_TABLES } from '@perawallet/wallet-core-database'
import { clearWalletDatabase } from '@hooks/clearWalletDatabase'

export type LeftoverDataRetryResult = 'cleared' | 'failed' | 'refused'

export type LeftoverDataRetry = {
    run: () => Promise<LeftoverDataRetryResult>
    isRevoked: () => boolean
    dispose: () => void
}

/**
 * Clears what a delete-all wipe left behind. Make it right after the wipe: it
 * is refused for good from the first account on, so that it can't empty a new
 * wallet's data.
 */
export const createLeftoverDataRetry = (): LeftoverDataRetry => {
    let isRevoked = getAllAccounts().length > 0
    const unsubscribe = useAccountsStore.subscribe(state => {
        if (state.accounts.length > 0) isRevoked = true
    })

    return {
        run: async () => {
            if (isRevoked) return 'refused'
            const isCleared = await clearWalletDatabase({
                // The lists hold no user data, and ones reseeded since the
                // wipe would stay empty until the next refresh.
                keep: PHISHING_LIST_TABLES,
                canContinue: () => !isRevoked,
            })
            if (isRevoked) return 'refused'
            return isCleared ? 'cleared' : 'failed'
        },
        isRevoked: () => isRevoked,
        dispose: () => {
            isRevoked = true
            unsubscribe()
        },
    }
}
