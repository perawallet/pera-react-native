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

import { zeroBytes } from '@perawallet/wallet-core-kms'
import { KeystoreLockedError } from '@perawallet/wallet-extension-provider'
import type { Nullable } from '@perawallet/wallet-core-shared'

const KEY_LENGTH = 32

let heldKey: Nullable<Uint8Array> = null
let waiters: Array<() => void> = []

/** Takes ownership of `key`: it is zeroed on drop or when another key replaces it. */
export const holdMasterKey = (key: Uint8Array): void => {
    if (key.length !== KEY_LENGTH) {
        throw new Error(`master key must be ${KEY_LENGTH} bytes`)
    }
    zeroBytes(heldKey)
    heldKey = key
    const pending = waiters
    waiters = []
    pending.forEach(resolve => resolve())
}

export const dropMasterKey = (): void => {
    zeroBytes(heldKey)
    heldKey = null
}

export const isMasterKeyHeld = (): boolean => heldKey !== null

// A new array every call: the keystore driver zeroes what it is given once an
// operation ends, which must never reach the held key.
export const requireMasterKeyCopy = (): Uint8Array => {
    if (!heldKey) throw new KeystoreLockedError()
    return heldKey.slice()
}

export const whenMasterKeyAvailable = (): Promise<void> =>
    heldKey
        ? Promise.resolve()
        : new Promise(resolve => {
              waiters.push(resolve)
          })
