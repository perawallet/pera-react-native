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
import { fakeQuantumChain } from '../../__tests__/fakeQuantumChain'
import { SeedScheme } from '../../constants'
import { indicesToAlgo25Seed } from '../../crypto/algo25-utils'
import { mnemonicWordsToIndices } from '../../crypto/mnemonic-indices'
import { getPQProvider } from '../../crypto/pq'
import {
    InvalidKeyError,
    KeyManagementError,
    KeyNotFoundError,
} from '../../errors'
import { FALCON_CHILD_KEY_TYPE } from '../../models'

const { mockLoggerError } = vi.hoisted(() => ({ mockLoggerError: vi.fn() }))
vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<{ logger: object }>(
        '@perawallet/wallet-core-shared',
    )
    return {
        ...actual,
        logger: { ...actual.logger, error: mockLoggerError },
    }
})

import { createKeyLookup } from '../keyLookup'

// THROWAWAY TEST VECTOR — published in source; NEVER fund it.
const TEST_MNEMONIC =
    'evoke unique jaguar rapid silent sister kingdom farm anger brother begin fluid brave sister mixture wedding suffer spin spatial combine ginger neutral lunch absorb upset'

const PAST = '2000-01-01T00:00:00.000Z'
const FUTURE = '2999-01-01T00:00:00.000Z'

let keys: Key[]
const remove = vi.fn()

const lookup = createKeyLookup({
    keyStore: () => ({ remove }) as unknown as KeyStoreAPI,
    keys: () => keys,
})

const addSeed = (
    id: string,
    scheme: SeedScheme = SeedScheme.Bip39,
    expiresAt?: string,
): Key => {
    const key: Key = {
        id,
        type: 'seed',
        algorithm: 'raw',
        extractable: true,
        metadata: { scheme, pera: { expiresAt } },
    }
    keys.push(key)
    return key
}

const addChild = (
    id: string,
    parentKeyId: string,
    overrides: Partial<Key> = {},
): Key => {
    const key: Key = {
        id,
        type: 'ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        metadata: { parentKeyId },
        ...overrides,
    }
    keys.push(key)
    return key
}

const addEntropyChild = (parentKeyId: string): Key =>
    addChild(`${parentKeyId}-entropy`, parentKeyId, {
        type: 'secret-key',
        algorithm: 'raw',
        metadata: { parentKeyId, entropyKey: true },
    })

describe('createKeyLookup', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        keys = []
        remove.mockResolvedValue(undefined)
    })

    describe('getKey', () => {
        test('returns a held seed and a held child', () => {
            addSeed('hd-1')
            addChild('c-1', 'hd-1')

            expect(lookup.getKey('hd-1')?.id).toBe('hd-1')
            expect(lookup.getKey('c-1')?.id).toBe('c-1')
            expect(remove).not.toHaveBeenCalled()
        })

        test('is null for a key the keystore lacks', () => {
            expect(lookup.getKey('missing')).toBeNull()
        })

        test('is null for a seed past its expiry, and removes it', () => {
            addSeed('hd-1', SeedScheme.Bip39, PAST)

            expect(lookup.getKey('hd-1')).toBeNull()
            expect(remove).toHaveBeenCalledExactlyOnceWith('hd-1')
        })

        test('is null for a child of an expired seed, and removes the seed', () => {
            addSeed('hd-1', SeedScheme.Bip39, PAST)
            addChild('c-1', 'hd-1')

            expect(lookup.getKey('c-1')).toBeNull()
            expect(remove).toHaveBeenCalledExactlyOnceWith('hd-1')
        })

        test('returns a seed whose expiry is still ahead', () => {
            addSeed('hd-1', SeedScheme.Bip39, FUTURE)

            expect(lookup.getKey('hd-1')?.id).toBe('hd-1')
            expect(remove).not.toHaveBeenCalled()
        })

        test('stays null and logs when removing the expired seed fails', async () => {
            const failure = new Error('remove boom')
            remove.mockRejectedValueOnce(failure)
            addSeed('hd-1', SeedScheme.Bip39, PAST)

            expect(lookup.getKey('hd-1')).toBeNull()

            await vi.waitFor(() =>
                expect(mockLoggerError).toHaveBeenCalledWith(
                    expect.any(String),
                    { error: failure },
                ),
            )
        })
    })

    describe('getKeyOrThrow', () => {
        test('returns a held key', () => {
            addSeed('hd-1')

            expect(lookup.getKeyOrThrow('hd-1').id).toBe('hd-1')
        })

        test('throws KeyNotFoundError for a key the keystore lacks', () => {
            expect(() => lookup.getKeyOrThrow('missing')).toThrow(
                KeyNotFoundError,
            )
        })
    })

    describe('seedIdOf', () => {
        test('gives the parent id of a child only', () => {
            addSeed('hd-1')
            addChild('c-1', 'hd-1')

            expect(lookup.seedIdOf('c-1')).toBe('hd-1')
            expect(lookup.seedIdOf('hd-1')).toBeUndefined()
            expect(lookup.seedIdOf('unknown')).toBeUndefined()
            expect(lookup.seedIdOf(undefined)).toBeUndefined()
        })
    })

    describe('resolveSeedKey', () => {
        test('resolves a child to its seed and accepts a seed id', () => {
            addSeed('hd-1')
            addChild('c-1', 'hd-1')

            expect(lookup.resolveSeedKey('c-1').id).toBe('hd-1')
            expect(lookup.resolveSeedKey('hd-1').id).toBe('hd-1')
        })

        test('throws InvalidKeyError for a parentless entry that is no seed', () => {
            keys.push({
                id: 'rsa-1',
                type: 'rsa',
                algorithm: 'RS256',
                extractable: true,
            })

            expect(() => lookup.resolveSeedKey('rsa-1')).toThrow(
                InvalidKeyError,
            )
        })

        test('throws KeyNotFoundError for an unknown id or a missing parent', () => {
            addChild('orphan', 'gone')

            expect(() => lookup.resolveSeedKey('missing')).toThrow(
                KeyNotFoundError,
            )
            expect(() => lookup.resolveSeedKey('orphan')).toThrow(
                KeyNotFoundError,
            )
        })

        test('throws KeyNotFoundError for an expired seed, and removes it', () => {
            addSeed('hd-1', SeedScheme.Bip39, PAST)
            addChild('c-1', 'hd-1')

            expect(() => lookup.resolveSeedKey('c-1')).toThrow(KeyNotFoundError)
            expect(remove).toHaveBeenCalledWith('hd-1')
        })
    })

    describe('hasSeedWithEntropy', () => {
        test('is true when the seed has an entropy child', () => {
            addSeed('hd-1')
            addEntropyChild('hd-1')

            expect(lookup.hasSeedWithEntropy('hd-1')).toBe(true)
        })

        test('is false without one, or for a missing id', () => {
            addSeed('hd-1')
            addChild('c-1', 'hd-1')

            expect(lookup.hasSeedWithEntropy('hd-1')).toBe(false)
            expect(lookup.hasSeedWithEntropy('missing')).toBe(false)
        })

        test('is false for a non-seed key even when an entropy child points to it', () => {
            keys.push({
                id: 'pin',
                type: 'secret-key',
                algorithm: 'raw',
                extractable: true,
            })
            addEntropyChild('pin')

            expect(lookup.hasSeedWithEntropy('pin')).toBe(false)
        })

        test('scopes the entropy child to the given seed', () => {
            addSeed('hd-1')
            addSeed('hd-2')
            addEntropyChild('hd-2')

            expect(lookup.hasSeedWithEntropy('hd-1')).toBe(false)
            expect(lookup.hasSeedWithEntropy('hd-2')).toBe(true)
        })
    })

    describe('getQuantumPublicKey', () => {
        const addFalconChild = (seedId: string, publicKey?: Uint8Array) =>
            addChild(`${seedId}-quantum`, seedId, {
                type: FALCON_CHILD_KEY_TYPE,
                algorithm: 'raw',
                publicKey,
            })

        test('returns the committed Falcon public key', () => {
            const publicKey = new Uint8Array([4, 5, 6])
            addSeed('quantum-1', SeedScheme.Quantum)
            addFalconChild('quantum-1', publicKey)

            const found = lookup.getQuantumPublicKey('quantum-1-quantum')

            expect(found).toEqual(publicKey)
            expect(found).not.toBe(publicKey)
        })

        test('throws KeyManagementError for an unknown keyPairId', () => {
            expect(() => lookup.getQuantumPublicKey('missing')).toThrow(
                KeyManagementError,
            )
        })

        test('throws KeyManagementError when the key has no public key', () => {
            addSeed('quantum-2', SeedScheme.Quantum)
            addFalconChild('quantum-2')

            expect(() =>
                lookup.getQuantumPublicKey('quantum-2-quantum'),
            ).toThrow(KeyManagementError)
        })

        // Guards against silently handing back the wrong bytes when
        // account.keyPairId points at an Ed25519 child.
        test('throws KeyManagementError for a non-quantum child', () => {
            addSeed('quantum-3', SeedScheme.Quantum)
            addChild('quantum-3-ed25519', 'quantum-3', {
                publicKey: new Uint8Array([1, 2, 3]),
            })

            expect(() =>
                lookup.getQuantumPublicKey('quantum-3-ed25519'),
            ).toThrow(KeyManagementError)
        })
    })

    describe('getPQSigningInfo', () => {
        test('returns the scheme id and public key for a quantum child', () => {
            const seed = indicesToAlgo25Seed(
                mnemonicWordsToIndices(TEST_MNEMONIC.split(' '))!,
            )
            const { publicKey } = getPQProvider().generateKeypairFromSeed(
                fakeQuantumChain.deriveKeygenSeed(seed),
            )
            addSeed('quantum-1', SeedScheme.Quantum)
            addChild('quantum-1-quantum', 'quantum-1', {
                type: FALCON_CHILD_KEY_TYPE,
                algorithm: 'raw',
                publicKey,
            })

            const info = lookup.getPQSigningInfo('quantum-1-quantum')

            expect(info?.schemeId).toBe('falcon1024')
            expect(Array.from(info!.publicKey)).toEqual(Array.from(publicKey))
        })

        test('returns null for a non-quantum child so callers take the Ed25519 path', () => {
            addSeed('algo-1', SeedScheme.Algo25)
            addChild('algo-1-ed25519', 'algo-1')

            expect(lookup.getPQSigningInfo('algo-1-ed25519')).toBeNull()
        })

        test('throws KeyNotFoundError for a keyPairId the keystore lacks', () => {
            expect(() => lookup.getPQSigningInfo('missing')).toThrow(
                KeyNotFoundError,
            )
        })

        // A seed id is accepted by `resolveSeedKey`, so the seed-scheme and
        // child-type checks disagree here. Returning null would make the caller
        // sign un-digested bytes that the keystore then Falcon-signs.
        test('throws for the quantum seed itself rather than returning null', () => {
            addSeed('quantum-1', SeedScheme.Quantum)

            expect(() => lookup.getPQSigningInfo('quantum-1')).toThrow(
                KeyManagementError,
            )
        })

        test('throws when a falcon child hangs off a non-quantum seed', () => {
            addSeed('algo-1', SeedScheme.Algo25)
            addChild('algo-1-falcon', 'algo-1', {
                type: FALCON_CHILD_KEY_TYPE,
                algorithm: 'raw',
                publicKey: new Uint8Array([1, 2, 3]),
            })

            expect(() => lookup.getPQSigningInfo('algo-1-falcon')).toThrow(
                KeyManagementError,
            )
        })

        test('refuses a child of an expired seed, and removes the seed', () => {
            addSeed('quantum-1', SeedScheme.Quantum, PAST)
            addChild('quantum-1-quantum', 'quantum-1', {
                type: FALCON_CHILD_KEY_TYPE,
            })

            expect(() => lookup.getPQSigningInfo('quantum-1-quantum')).toThrow(
                KeyNotFoundError,
            )
            expect(remove).toHaveBeenCalledWith('quantum-1')
        })
    })
})
