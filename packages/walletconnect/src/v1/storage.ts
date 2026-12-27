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

import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'
import { ANSWERED_REQUESTS_PREFIX } from './answeredRequests'
import { SESSION_KEY_PREFIX } from './secrets'

/**
 * Removes what a v1 session keeps in key-value storage, including the entries
 * no record names any more: a disconnect that fails leaves them behind.
 */
export const clearWalletConnectV1Storage = (
    keyValueStorage: KeyValueStorageService,
): void => {
    const keys = keyValueStorage
        .getAllKeys()
        .filter(
            key =>
                key.startsWith(SESSION_KEY_PREFIX) ||
                key.startsWith(ANSWERED_REQUESTS_PREFIX),
        )
    for (const key of keys) keyValueStorage.removeItem(key)
    // MMKV keeps removed values in its file until it is compacted.
    if (keys.length > 0) keyValueStorage.trim?.()
}
