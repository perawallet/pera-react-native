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

// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native-quick-crypto', () => ({ randomBytes: vi.fn() }))

import { Store } from '@tanstack/store'
import {
    createKeyStore,
    type KeyStoreState,
} from '@algorandfoundation/keystore-core'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    createKeychainDriver,
    serializeKey,
} from '../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js'
import {
    openData,
    sealData,
} from '../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/crypto.js'
import { fakeStorage } from '../migrations/__fixtures__/fakeStorage'

const subtle = globalThis.crypto.subtle
const MASTER_KEY = new Uint8Array(32).fill(7)
const OTHER_MASTER_KEY = new Uint8Array(32).fill(9)
const ENTROPY_ID = 'entropy-1'
const entropyMetadata = {
    storage: 'bytes',
    name: 'Secret',
    parentKeyId: 'root-1',
    entropyKey: true,
}

// kms `restoreHDEntropy` rewrites an unreadable entropy record under its own id,
// so the native driver must replace `m/<id>` rather than refuse an existing one.
describe('native keystore secrets.put over an existing id', () => {
    it('replaces material that no longer opens with the new bytes, under one metadata record', async () => {
        const storage = fakeStorage({
            [METADATA_PREFIX + ENTROPY_ID]: serializeKey({
                id: ENTROPY_ID,
                type: 'secret-key',
                algorithm: 'raw',
                extractable: false,
                keyUsages: [],
                metadata: entropyMetadata,
                version: 1,
            }),
            [MATERIAL_PREFIX + ENTROPY_ID]: await sealData(
                subtle,
                OTHER_MASTER_KEY,
                'AAAA',
            ),
        })
        const store = new Store<KeyStoreState>({ keys: [], status: 'idle' })
        const keystore = createKeyStore({
            store,
            subtle,
            shims: [],
            driver: createKeychainDriver({
                storage,
                crypto: {
                    masterKeyForWrite: async () => MASTER_KEY.slice(),
                    masterKeyForRead: async () => MASTER_KEY.slice(),
                    seal: (key, data) => sealData(subtle, key, data),
                    open: (key, payload) => openData(subtle, key, payload),
                    wipe: key => key.fill(0),
                },
            }),
        })
        await expect(keystore.secrets!.get(ENTROPY_ID)).rejects.toThrow()
        const entropy = new Uint8Array(32).fill(0xa5)

        await keystore.secrets!.put(entropy.slice(), {
            id: ENTROPY_ID,
            metadata: entropyMetadata,
        })

        expect(await keystore.secrets!.get(ENTROPY_ID)).toEqual(entropy)
        expect(store.state.keys.filter(k => k.id === ENTROPY_ID)).toHaveLength(
            1,
        )
        expect(
            storage.getAllKeys().filter(k => k.endsWith(ENTROPY_ID)),
        ).toHaveLength(2)
    })
})
