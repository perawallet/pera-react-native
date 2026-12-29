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
    clearDatabase,
    discardKeptDatabase,
} from '@perawallet/wallet-core-database'
import { logger } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

type ClearWalletDatabaseOptions = {
    keep?: readonly string[]
    canContinue?: () => boolean
}

/** Never rejects: false says that some data is still on the device. */
export const clearWalletDatabase = async (
    options?: ClearWalletDatabaseOptions,
): Promise<boolean> => {
    let isCleared = true
    try {
        await clearDatabase(undefined, options)
    } catch (e) {
        isCleared = false
        logger.error('Failed to clear database', { error: e })
    }

    if (options?.canContinue?.() === false) return isCleared

    // A rebuild keeps the file it replaced for diagnosis; emptying the live
    // tables doesn't touch it.
    try {
        await discardKeptDatabase(getProvider().database)
    } catch (e) {
        isCleared = false
        logger.error('Failed to discard the kept database copies', {
            error: e,
        })
    }
    return isCleared
}
