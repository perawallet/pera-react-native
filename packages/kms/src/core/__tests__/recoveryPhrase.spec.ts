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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Key, KeyStoreAPI } from '@algorandfoundation/keystore-core'
import type { Optional } from '@perawallet/wallet-core-shared'
import { BACKUP_ACCESS_DOMAIN, SeedScheme } from '../../constants'
import {
    mnemonicIndexToWord,
    mnemonicWordsToIndices,
} from '../../crypto/mnemonic-indices'
import {
    InvalidKeyError,
    KeyAccessError,
    MissingEntropyError,
    PassphraseMismatchError,
} from '../../errors'
import { FALCON_CHILD_KEY_TYPE } from '../../models'

const mockPrepareHDMasterKey = vi.fn()
vi.mock('../../crypto/prepare-hd-master-key', () => ({
    prepareHDMasterKey: (...args: unknown[]) => mockPrepareHDMasterKey(...args),
}))

const mockEntropyToIndices = vi.fn()
const mockIsValidBip39Indices = vi.fn()
vi.mock('../../crypto/hdwallet-utils', () => ({
    entropyToIndices: (...args: unknown[]) => mockEntropyToIndices(...args),
    isValidBip39Indices: (...args: unknown[]) =>
        mockIsValidBip39Indices(...args),
}))

const mockAlgo25SeedToIndices = vi.fn()
vi.mock('../../crypto/algo25-utils', () => ({
    algo25SeedToIndices: (...args: unknown[]) =>
        mockAlgo25SeedToIndices(...args),
}))

import { createKmsCore } from '../createKmsCore'
import { createRecoveryPhraseOps } from '../recoveryPhrase'

// THROWAWAY TEST VECTOR — published in source; NEVER fund it.
const TEST_MNEMONIC =
    'evoke unique jaguar rapid silent sister kingdom farm anger brother begin fluid brave sister mixture wedding suffer spin spatial combine ginger neutral lunch absorb upset'

// The stubbed algo25 codec above is bypassed here: fixtures need the real one.
const realAlgo25 = () =>
    vi.importActual<typeof import('../../crypto/algo25-utils')>(
        '../../crypto/algo25-utils',
    )

let keys: Key[]
const exportKey = vi.fn()
const secretsGet = vi.fn()
const commitSecret = vi.fn()
const mintPasskeyMainKey = vi.fn()

const core = createKmsCore({
    keyStore: () =>
        ({
            export: exportKey,
            secrets: { get: secretsGet },
        }) as unknown as KeyStoreAPI,
    keys: () => keys,
})

const { executeWithMnemonic, restoreHDEntropy } = createRecoveryPhraseOps({
    resolveSeedKey: core.resolveSeedKey,
    withSeedEntropy: core.withSeedEntropy,
    withExportedKey: core.withExportedKey,
    keys: () => keys,
    commitSecret,
    mintPasskeyMainKey,
})

const addSeed = (id: string, scheme: SeedScheme): void => {
    keys.push({
        id,
        type: 'seed',
        algorithm: 'raw',
        extractable: true,
        metadata: { scheme, pera: {} },
    })
}

const addChild = (id: string, parentKeyId: string, type = 'ed25519'): string => {
    keys.push({
        id,
        type,
        algorithm: 'EdDSA',
        extractable: false,
        metadata: { parentKeyId },
    })
    return id
}

// Located by metadata, not its id: the id is opaque on purpose.
const addEntropyChild = (
    parentKeyId: string,
    id = `${parentKeyId}-entropy`,
): string => {
    keys.push({
        id,
        type: 'secret-key',
        algorithm: 'raw',
        extractable: true,
        metadata: { parentKeyId, entropyKey: true },
    })
    return id
}

describe('executeWithMnemonic', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        keys = []
        secretsGet.mockImplementation(
            async () => new Uint8Array([0xab, 0xcd, 0xef, 0x01]),
        )
        mockEntropyToIndices.mockReturnValue(Uint16Array.from([1, 2, 3]))
    })

    test('derives a bip39 phrase from the entropy secret, never exporting the root', async () => {
        addSeed('hd-1', SeedScheme.Bip39)
        const child = addChild('hd-1-c0', 'hd-1')
        const entropyId = addEntropyChild('hd-1')

        const words = await executeWithMnemonic(
            child,
            BACKUP_ACCESS_DOMAIN,
            indices => Array.from(indices, mnemonicIndexToWord),
        )

        expect(secretsGet).toHaveBeenCalledWith(entropyId)
        expect(exportKey).not.toHaveBeenCalled()
        expect(words).toEqual(['ability', 'able', 'about'])
    })

    test('zeroes the index buffer once the handler returns', async () => {
        addSeed('hd-1', SeedScheme.Bip39)
        addEntropyChild('hd-1')
        let captured: Optional<Uint16Array>

        await executeWithMnemonic('hd-1', BACKUP_ACCESS_DOMAIN, indices => {
            captured = indices
            expect(Array.from(indices)).toEqual([1, 2, 3])
        })

        expect(captured && Array.from(captured)).toEqual([0, 0, 0])
    })

    test('throws MissingEntropyError when the seed has no entropy child', async () => {
        addSeed('hd-1', SeedScheme.Bip39)
        const child = addChild('hd-1-c0', 'hd-1')

        await expect(
            executeWithMnemonic(child, BACKUP_ACCESS_DOMAIN, () => 'unused'),
        ).rejects.toThrow(MissingEntropyError)
        expect(secretsGet).not.toHaveBeenCalled()
    })

    test('reports an unreadable entropy secret as missing entropy', async () => {
        addSeed('hd-1', SeedScheme.Bip39)
        addEntropyChild('hd-1')
        secretsGet.mockRejectedValueOnce(new Error('decrypt failed'))

        await expect(
            executeWithMnemonic('hd-1', BACKUP_ACCESS_DOMAIN, () => 'unused'),
        ).rejects.toThrow(MissingEntropyError)
    })

    test.each([SeedScheme.Algo25, SeedScheme.Quantum])(
        'derives a %s phrase from the seed bytes',
        async scheme => {
            addSeed('seed-1', scheme)
            const child = addChild('seed-1-child', 'seed-1')
            mockAlgo25SeedToIndices.mockReturnValue(
                Uint16Array.from([4, 5, 6]),
            )
            exportKey.mockResolvedValue({
                privateKey: new Uint8Array(32).fill(7),
            })

            const received = await executeWithMnemonic(
                child,
                BACKUP_ACCESS_DOMAIN,
                indices => Array.from(indices),
            )

            expect(exportKey).toHaveBeenCalledWith('seed-1')
            expect(mockAlgo25SeedToIndices).toHaveBeenCalledTimes(1)
            expect(received).toEqual([4, 5, 6])
        },
    )

    // Device portability: an account created from a 25-word phrase must give
    // the same words back to the backup flow, through the real codec.
    test('reconstructs the same 25 words a quantum seed was created from', async () => {
        const { algo25SeedToIndices, indicesToAlgo25Seed } = await realAlgo25()
        mockAlgo25SeedToIndices.mockImplementation(algo25SeedToIndices)
        const seedBytes = indicesToAlgo25Seed(
            mnemonicWordsToIndices(TEST_MNEMONIC.split(' '))!,
        )
        addSeed('quantum-1', SeedScheme.Quantum)
        const child = addChild(
            'quantum-1-quantum',
            'quantum-1',
            FALCON_CHILD_KEY_TYPE,
        )
        exportKey.mockResolvedValue({
            privateKey: new Uint8Array(seedBytes),
        })

        const words = await executeWithMnemonic(
            child,
            BACKUP_ACCESS_DOMAIN,
            indices => Array.from(indices, mnemonicIndexToWord).join(' '),
        )

        expect(words).toBe(TEST_MNEMONIC)
        expect(TEST_MNEMONIC.split(' ')).toHaveLength(25)
    })

    test('refuses a domain the seed does not grant before reading anything', async () => {
        addSeed('hd-1', SeedScheme.Bip39)
        addEntropyChild('hd-1')

        await expect(
            executeWithMnemonic('hd-1', 'evil.example', () => 'unused'),
        ).rejects.toThrow(KeyAccessError)
        expect(secretsGet).not.toHaveBeenCalled()
        expect(exportKey).not.toHaveBeenCalled()
    })
})

describe('restoreHDEntropy', () => {
    const ROOT = Uint8Array.from({ length: 96 }, (_, i) => i + 1)
    const OTHER_ROOT = Uint8Array.from({ length: 96 }, (_, i) => 200 - i)
    const ENTROPY = new Uint8Array(32).fill(9)
    const indices = () => Uint16Array.from({ length: 24 }, (_, i) => i)

    let prepared: { rootKey: Uint8Array; entropy: Uint8Array }

    const restore = (childId: string) =>
        restoreHDEntropy(childId, BACKUP_ACCESS_DOMAIN, indices())

    const addWallet = (): string => {
        addSeed('hd-1', SeedScheme.Bip39)
        return addChild('hd-1-c0', 'hd-1')
    }

    beforeEach(() => {
        vi.clearAllMocks()
        keys = []
        prepared = { rootKey: ROOT.slice(), entropy: ENTROPY.slice() }
        mockPrepareHDMasterKey.mockImplementation(async () => ({
            keyId: 'unused',
            ...prepared,
        }))
        exportKey.mockImplementation(async () => ({
            privateKey: ROOT.slice(),
        }))
        secretsGet.mockImplementation(async () => ENTROPY.slice())
        // As the keystore does, so the record can be found and read back.
        commitSecret.mockImplementation(async ({ id, metadata }) => {
            keys = [
                ...keys.filter(k => k.id !== id),
                {
                    id,
                    type: 'secret-key',
                    algorithm: 'raw',
                    extractable: false,
                    metadata,
                },
            ]
        })
        mockIsValidBip39Indices.mockReturnValue(true)
    })

    test('saves the entropy as the seed’s entropy child once the phrase reproduces its root', async () => {
        await restore(addWallet())

        expect(commitSecret).toHaveBeenCalledWith({
            id: expect.any(String),
            bytes: expect.any(Uint8Array),
            metadata: { parentKeyId: 'hd-1', entropyKey: true },
        })
        expect(mintPasskeyMainKey).toHaveBeenCalledWith('hd-1')
        expect(prepared.rootKey.every(byte => byte === 0)).toBe(true)
        expect(prepared.entropy.every(byte => byte === 0)).toBe(true)
    })

    test('rewrites an unreadable entropy child in place, keeping its id', async () => {
        const child = addWallet()
        addEntropyChild('hd-1', 'entropy-unreadable')

        await restore(child)

        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'entropy-unreadable' }),
        )
    })

    test('refuses a phrase that derives a different wallet and writes nothing', async () => {
        const child = addWallet()
        prepared.rootKey = OTHER_ROOT.slice()

        await expect(restore(child)).rejects.toThrow(PassphraseMismatchError)
        expect(commitSecret).not.toHaveBeenCalled()
        expect(mintPasskeyMainKey).not.toHaveBeenCalled()
        expect(prepared.entropy.every(byte => byte === 0)).toBe(true)
    })

    test('refuses a mistyped phrase before deriving anything', async () => {
        const child = addWallet()
        mockIsValidBip39Indices.mockReturnValue(false)

        await expect(restore(child)).rejects.toThrow(PassphraseMismatchError)
        expect(mockPrepareHDMasterKey).not.toHaveBeenCalled()
        expect(commitSecret).not.toHaveBeenCalled()
    })

    test('refuses a wallet that is not a Universal Wallet', async () => {
        addSeed('algo-1', SeedScheme.Algo25)
        const child = addChild('algo-1-ed25519', 'algo-1')

        await expect(restore(child)).rejects.toThrow(InvalidKeyError)
        expect(mockPrepareHDMasterKey).not.toHaveBeenCalled()
    })

    test('refuses a domain the seed does not grant before deriving anything', async () => {
        const child = addWallet()

        await expect(
            restoreHDEntropy(child, 'evil.example', indices()),
        ).rejects.toThrow(KeyAccessError)
        expect(mockPrepareHDMasterKey).not.toHaveBeenCalled()
        expect(commitSecret).not.toHaveBeenCalled()
    })

    test('fails as missing entropy when the saved record does not read back', async () => {
        const child = addWallet()
        secretsGet.mockResolvedValue(undefined)

        await expect(restore(child)).rejects.toThrow(MissingEntropyError)
        expect(mintPasskeyMainKey).not.toHaveBeenCalled()
    })
})
