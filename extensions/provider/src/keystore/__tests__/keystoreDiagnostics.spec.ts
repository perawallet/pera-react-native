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

// The package root is mocked for the reasons `0002-lift-nested-material.spec.ts`
// gives; the prefixes and `MasterKeyNotFoundError` still come from its real dist.
vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const driver =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js')
    const errors =
        await import('../../../../../node_modules/@algorandfoundation/react-native-keystore/dist/errors.js')
    const formats = await import('../migrations/__fixtures__/keystoreFormats')

    return {
        MATERIAL_PREFIX: driver.MATERIAL_PREFIX,
        METADATA_PREFIX: driver.METADATA_PREFIX,
        serializeKey: driver.serializeKey,
        MasterKeyNotFoundError: errors.MasterKeyNotFoundError,
        sealData: formats.sealData,
        openData: formats.openData,
        decode: formats.decode,
    }
})
vi.mock('../migrationsLedger', () => ({}))
vi.mock('../subtle', () => ({}))

import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    MasterKeyNotFoundError,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import { base64 } from '@scure/base'
import { fakeStorage } from '../migrations/__fixtures__/fakeStorage'
import {
    sealCanary13Record,
    sealData,
} from '../migrations/__fixtures__/keystoreFormats'
import { inspectKeystoreStorage } from '../keystoreDiagnostics'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle
const ENTROPY_BYTES = new Uint8Array(32).fill(4)

const seededStorage = async () => {
    const storage = fakeStorage({})
    storage.set(
        METADATA_PREFIX + 'root-1',
        serializeKey({
            id: 'root-1',
            type: 'hd-root-key',
            algorithm: 'raw',
            extractable: true,
            metadata: { scheme: 'bip39', storage: 'bytes' },
        }),
    )
    storage.set(
        MATERIAL_PREFIX + 'root-1',
        await sealData(
            subtle,
            MASTER_KEY,
            base64.encode(new Uint8Array(96).fill(1)),
        ),
    )
    // The entropy record a layout conversion left behind at its bare id.
    storage.set(
        'entropy-1',
        await sealCanary13Record(subtle, MASTER_KEY, {
            id: 'entropy-1',
            type: 'secret-key',
            algorithm: 'raw',
            privateKey: ENTROPY_BYTES.slice(),
            metadata: { parentKeyId: 'root-1', entropyKey: true },
        }),
    )
    storage.set(METADATA_PREFIX + 'broken', 'not json')
    return storage
}

describe('inspectKeystoreStorage', () => {
    it('describes split and flat records without returning their material', async () => {
        const storage = await seededStorage()
        const before = storage.entries()

        const result = await inspectKeystoreStorage({
            storage,
            subtle,
            masterKeyForRead: async () => MASTER_KEY.slice(),
        })

        expect(result.masterKey).toBe('readable')
        expect(result.records).toEqual([
            {
                id: 'root-1',
                type: 'hd-root-key',
                scheme: 'bip39',
                parentKeyId: null,
                isEntropy: false,
                storage: 'bytes',
                hasMaterial: true,
                doesMaterialOpen: true,
                materialLength: 96,
            },
        ])
        expect(result.flatRecords).toEqual([
            {
                storageKey: 'entropy-1',
                doesOpen: true,
                type: 'secret-key',
                parentKeyId: 'root-1',
                isEntropy: true,
                hasOwnMaterial: true,
                hasNestedMaterial: false,
                hasSplitRecord: false,
            },
        ])
        expect(result.undecodableIds).toEqual(['broken'])
        expect(JSON.stringify(result)).not.toContain(
            base64.encode(ENTROPY_BYTES),
        )
        expect(storage.entries()).toEqual(before)
    })

    it('reports material sealed under another master key as not opening', async () => {
        const storage = await seededStorage()

        const result = await inspectKeystoreStorage({
            storage,
            subtle,
            masterKeyForRead: async () => new Uint8Array(32).fill(9),
        })

        expect(result.records[0].doesMaterialOpen).toBe(false)
        expect(result.flatRecords[0].doesOpen).toBe(false)
    })

    it('still lists records when there is no master key', async () => {
        const storage = await seededStorage()

        const result = await inspectKeystoreStorage({
            storage,
            subtle,
            masterKeyForRead: async () => {
                throw new MasterKeyNotFoundError()
            },
        })

        expect(result.masterKey).toBe('missing')
        expect(result.records[0].doesMaterialOpen).toBeNull()
        expect(result.flatRecords[0].doesOpen).toBeNull()
    })
})
