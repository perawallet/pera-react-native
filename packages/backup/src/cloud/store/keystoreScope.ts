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
    quarantineKeyFor,
    type QuarantinableStorage,
} from '@perawallet/wallet-core-shared'
import {
    getProvider,
    nameInKeystore,
    namesInEveryKeystore,
} from '@perawallet/wallet-extension-provider'

/**
 * Keeps a store apart for each keystore. A backup's id is useless, or worse,
 * next to another keystore's backup keys: its phrase would be the wrong one.
 */
export const keystoreScopedStorage = (): QuarantinableStorage => {
    const storage = getProvider().keyValueStorage
    return {
        getItem: name => storage.getItem(nameInKeystore(name)),
        setItem: (name, value) => storage.setItem(nameInKeystore(name), value),
        removeItem: name => storage.removeItem(nameInKeystore(name)),
    }
}

/** For a wipe, which must leave no keystore's copy behind. */
export const clearInEveryKeystore = (storeName: string): void => {
    const storage = getProvider().keyValueStorage
    for (const key of [storeName, quarantineKeyFor(storeName)]) {
        namesInEveryKeystore(key).forEach(name => storage.removeItem(name))
    }
}
