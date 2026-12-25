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
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    readMasterKey,
    storage as keystoreStorage,
} from '@algorandfoundation/react-native-keystore'
import type { Optional } from '@perawallet/wallet-core-shared'

export type FlatKeystoreStorage = {
    getAllKeys: () => string[]
    getString: (key: string) => Optional<string>
}

export type ScanFlatKeystoreDeps = {
    storage?: FlatKeystoreStorage
    readMasterKey?: () => Promise<Uint8Array>
}

/**
 * The keystore hands back a Buffer that stays live in the JS heap until it is
 * overwritten, and the scan only ever sees (and zeroes) the copy.
 */
const readMasterKeyBytes = async (): Promise<Uint8Array> => {
    const masterKey = await readMasterKey()
    try {
        return Uint8Array.from(masterKey)
    } finally {
        masterKey.fill(0)
    }
}

/**
 * Hands every flat, bare-id payload to `visit` and resolves to whether each one
 * was examined: false when the listing, the master key or a payload could not
 * be read, or when `visit` threw. Never rejects.
 *
 * `masterKey` is zeroed when the scan ends, so `visit` must not keep it.
 */
export const scanFlatKeystore = async (
    {
        storage = keystoreStorage,
        readMasterKey: readKey = readMasterKeyBytes,
    }: ScanFlatKeystoreDeps,
    visit: (payload: string, masterKey: Uint8Array) => Promise<void>,
): Promise<boolean> => {
    let bareIds: string[]
    try {
        bareIds = storage
            .getAllKeys()
            .filter(
                key =>
                    !key.startsWith(METADATA_PREFIX) &&
                    !key.startsWith(MATERIAL_PREFIX),
            )
    } catch {
        return false
    }

    // Opening anything needs the master key, so answer "nothing to open"
    // before asking for it.
    if (bareIds.length === 0) return true

    let masterKey: Uint8Array
    try {
        masterKey = await readKey()
    } catch {
        return false
    }

    try {
        let isComplete = true
        for (const id of bareIds) {
            try {
                const payload = storage.getString(id)
                // Listed a moment ago and unreadable now: an entry we cannot
                // rule out, not one we ruled out.
                if (payload === undefined) isComplete = false
                else await visit(payload, masterKey)
            } catch {
                isComplete = false
            }
        }
        return isComplete
    } finally {
        masterKey.fill(0)
    }
}
