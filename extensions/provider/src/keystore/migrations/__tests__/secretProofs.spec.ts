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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { base64 } from '@scure/base'

vi.mock('@algorandfoundation/react-native-keystore', async () => {
    const driver =
        await import('../../../../node_modules/@algorandfoundation/react-native-keystore/dist/storage/driver.js')
    const errors =
        await import('../../../../node_modules/@algorandfoundation/react-native-keystore/dist/errors.js')
    const formats = await import('../__fixtures__/keystoreFormats')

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

import {
    MATERIAL_PREFIX,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import {
    deleteVerified,
    migrationId,
    type ReadResult,
    type SecretProof,
} from '@perawallet/wallet-core-shared'
import {
    fakeStorage,
    type FakeKeychainStorage,
} from '../__fixtures__/fakeStorage'
import {
    decodedRecords,
    resetDecoded,
    sealCanary13Record,
    sealData,
} from '../__fixtures__/keystoreFormats'
import { liftSecrets, type LiftedMaterial } from '../canary13'
import {
    dropsPlaintextSecret,
    flatRecordProofs,
    materialProofs,
    plaintextRecordProofs,
    removeAuthorized,
} from '../secretProofs'

const MASTER_KEY = new Uint8Array(32).fill(7)
const subtle = globalThis.crypto.subtle
const PKCS8_PREFIX = [
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
    0x04, 0x22, 0x04, 0x20,
]
const SEED = new Uint8Array(32).fill(9)
const LIBSODIUM = new Uint8Array([...SEED, ...new Uint8Array(32).fill(3)])
const PKCS8 = new Uint8Array([...PKCS8_PREFIX, ...SEED])

let storage: FakeKeychainStorage

const proofContext = () => ({ storage, subtle })

const sealMaterial = (bytes: Uint8Array) =>
    sealData(subtle, MASTER_KEY, base64.encode(bytes))

const putFlat = async (record: Record<string, unknown>) => {
    const sealed = await sealCanary13Record(subtle, MASTER_KEY, record)
    storage.set(record.id as string, sealed)
    return sealed
}

const putMaterial = async (id: string, bytes: Uint8Array) =>
    storage.set(MATERIAL_PREFIX + id, await sealMaterial(bytes))

const gate = async (secrets: ReadResult<readonly SecretProof[]>) => {
    const remove = vi.fn(async () => {})
    const result = await deleteVerified({
        mechanism: 'keystore',
        migrationId: migrationId('keystore-repairs/9'),
        secrets,
        remove,
    })
    return { result, remove }
}

const ed25519Flat = (id: string, privateKey: Uint8Array) => ({
    id,
    type: 'ed25519',
    algorithm: 'EdDSA',
    publicKey: new Uint8Array(32).fill(3),
    privateKey,
    metadata: {},
})

const isZeroed = (record: unknown): boolean => {
    const lifted: LiftedMaterial[] = []
    liftSecrets(record, 'any', lifted)
    return lifted.every(({ bytes }) => bytes.every(byte => byte === 0))
}

describe('secret proofs, run through the gate', () => {
    beforeEach(() => {
        storage = fakeStorage({})
        resetDecoded()
    })

    it('applies when the flat copy and m/ hold the same material', async () => {
        const sealed = await putFlat({
            id: 'k1',
            type: 'secret-key',
            privateKey: new Uint8Array(16).fill(4),
            metadata: {},
        })
        await putMaterial('k1', new Uint8Array(16).fill(4))

        const { result, remove } = await gate(
            await flatRecordProofs(proofContext(), MASTER_KEY, 'k1', sealed),
        )

        expect(result).toEqual({ outcome: 'applied', proved: 1 })
        expect(remove).toHaveBeenCalledOnce()
    })

    it('treats a 64-byte libsodium flat key and its PKCS#8 m/ as the same key', async () => {
        const sealed = await putFlat(ed25519Flat('k2', LIBSODIUM))
        await putMaterial('k2', PKCS8)

        const { result } = await gate(
            await flatRecordProofs(proofContext(), MASTER_KEY, 'k2', sealed),
        )

        expect(result).toEqual({ outcome: 'applied', proved: 1 })
    })

    it('refuses with mismatch when m/ holds different bytes', async () => {
        const sealed = await putFlat(ed25519Flat('k3', LIBSODIUM))
        await putMaterial('k3', new Uint8Array(48).fill(1))

        const { result, remove } = await gate(
            await flatRecordProofs(proofContext(), MASTER_KEY, 'k3', sealed),
        )

        expect(result).toEqual({ outcome: 'refused', reason: 'mismatch' })
        expect(remove).not.toHaveBeenCalled()
    })

    it('refuses with no-replacement when m/ is absent', async () => {
        const sealed = await putFlat(ed25519Flat('k4', LIBSODIUM))

        const { result } = await gate(
            await flatRecordProofs(proofContext(), MASTER_KEY, 'k4', sealed),
        )

        expect(result).toEqual({
            outcome: 'refused',
            reason: 'no-replacement',
        })
    })

    it('proves a nested secret against a still-flat owner', async () => {
        await putFlat({
            id: 'root-1',
            type: 'seed',
            privateKey: new Uint8Array(64).fill(11),
            metadata: {},
        })
        const sealed = await putFlat({
            id: 'child-1',
            type: 'hd-derived-ed25519',
            publicKey: new Uint8Array(32).fill(4),
            metadata: {
                parentKeyId: 'root-1',
                rootKey: {
                    id: 'root-1',
                    type: 'hd-root-key',
                    privateKey: new Uint8Array(64).fill(11),
                },
            },
        })

        const { result } = await gate(
            await flatRecordProofs(
                proofContext(),
                MASTER_KEY,
                'child-1',
                sealed,
            ),
        )

        expect(result).toEqual({ outcome: 'applied', proved: 1 })
    })

    it('reads a material-less record as an empty proof list', async () => {
        const sealed = await putFlat({
            id: 'watch-1',
            type: 'hd-derived-ed25519',
            publicKey: new Uint8Array(32).fill(4),
            metadata: {},
        })

        const proofs = await flatRecordProofs(
            proofContext(),
            MASTER_KEY,
            'watch-1',
            sealed,
        )

        expect(proofs).toEqual({ status: 'read', value: [] })
    })

    it('fails when the sealed record cannot be opened', async () => {
        const proofs = await flatRecordProofs(
            proofContext(),
            new Uint8Array(32).fill(1),
            'k1',
            await sealCanary13Record(subtle, MASTER_KEY, { id: 'k1' }),
        )

        expect(proofs).toEqual({ status: 'failed', reason: 'undecryptable' })
    })

    it('proves a held m/ value against the flat record it belonged to', async () => {
        await putFlat({
            id: 'cred-1',
            type: 'hd-derived-p256',
            publicKey: new Uint8Array(32).fill(2),
            privateKey: new Uint8Array(32).fill(5),
            metadata: {},
        })
        const sealed = await sealMaterial(new Uint8Array(32).fill(5))

        const { result } = await gate(
            await materialProofs(proofContext(), MASTER_KEY, 'cred-1', sealed),
        )
        const other = await gate(
            await materialProofs(
                proofContext(),
                MASTER_KEY,
                'cred-1',
                await sealMaterial(new Uint8Array(32).fill(6)),
            ),
        )
        const none = await gate(
            await materialProofs(proofContext(), MASTER_KEY, 'gone', sealed),
        )

        expect(result).toEqual({ outcome: 'applied', proved: 1 })
        expect(other.result).toEqual({ outcome: 'refused', reason: 'mismatch' })
        expect(none.result).toEqual({
            outcome: 'refused',
            reason: 'no-replacement',
        })
    })

    it('proves each secret a plaintext record drops against its owner m/', async () => {
        const stored = serializeKey({
            id: 'derived-1',
            type: 'hd-derived-ed25519',
            metadata: {
                rootKey: {
                    id: 'root-1',
                    privateKey: new Uint8Array(64).fill(11),
                },
            },
        } as never)
        const next = serializeKey({
            id: 'derived-1',
            type: 'hd-derived-ed25519',
            metadata: {},
        } as never)
        await putMaterial('root-1', new Uint8Array(64).fill(11))

        expect(dropsPlaintextSecret('derived-1', stored, next)).toBe(true)
        expect(dropsPlaintextSecret('derived-1', next, stored)).toBe(false)

        const { result } = await gate(
            await plaintextRecordProofs(
                proofContext(),
                MASTER_KEY,
                'derived-1',
                stored,
                next,
            ),
        )

        expect(result).toEqual({ outcome: 'applied', proved: 1 })
    })

    it('hands the gate a copy each time and wipes every record it decoded', async () => {
        const sealed = await putFlat(ed25519Flat('k5', LIBSODIUM))
        await putMaterial('k5', PKCS8)

        const proofs = await flatRecordProofs(
            proofContext(),
            MASTER_KEY,
            'k5',
            sealed,
        )
        if (proofs.status !== 'read') throw new Error('expected proofs')
        const [proof] = proofs.value
        const first = await proof.source()
        const second = await proof.source()
        if (first.status !== 'read' || second.status !== 'read') {
            throw new Error('expected reads')
        }
        first.value.fill(0)

        expect(second.value.some(byte => byte !== 0)).toBe(true)
        expect(decodedRecords.length).toBeGreaterThan(0)
        expect(decodedRecords.every(isZeroed)).toBe(true)
    })
})

describe('removeAuthorized', () => {
    it('removes through a plain storage and defers to a supervised one', () => {
        const plain = fakeStorage({ a: '1' })
        const authorization = { proved: 1 } as never

        removeAuthorized(authorization, plain, 'a')

        expect(plain.getString('a')).toBeUndefined()

        const removeAuthorizedSpy = vi.fn()
        const supervised = Object.assign(fakeStorage({ b: '1' }), {
            removeAuthorized: removeAuthorizedSpy,
        })
        removeAuthorized(authorization, supervised, 'b')

        expect(removeAuthorizedSpy).toHaveBeenCalledWith(authorization, 'b')
        expect(supervised.getString('b')).toBe('1')
    })
})
