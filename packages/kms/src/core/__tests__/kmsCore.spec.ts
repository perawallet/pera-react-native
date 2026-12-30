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

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Key } from '@algorandfoundation/keystore-core'
import { SIGNING_ACCESS_DOMAIN } from '../../constants'
import { entropyToIndices } from '../../crypto/hdwallet-utils'
import { KeyAccessError } from '../../errors'

const {
    mockGetProvider,
    keystoreState,
    createAlgo25Key,
    createQuantumKey,
    removeKeyTree,
} = vi.hoisted(() => ({
    mockGetProvider: vi.fn(),
    keystoreState: { keys: [] as Key[] },
    createAlgo25Key: vi.fn(),
    createQuantumKey: vi.fn(),
    removeKeyTree: vi.fn(),
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => mockGetProvider(),
    getKeystoreStore: () => ({ state: keystoreState }),
    PASSKEY_MAIN_KEY_SCHEME: 'pbkdf2-p256',
    passkeyMainKeyId: (seedKeyId: string) => `${seedKeyId}-passkey-main`,
}))
vi.mock('../algo25Key', () => ({ createAlgo25Key }))
vi.mock('../quantumKey', () => ({ createQuantumKey }))
vi.mock('../removeKeyTree', () => ({ removeKeyTree }))

import { kmsCore } from '../kmsCore'

const seedKey = (id: string, expiresAt?: Date): Key =>
    ({
        id,
        type: 'hd-root-key',
        algorithm: 'raw',
        extractable: true,
        metadata: {
            scheme: 'bip39',
            ...(expiresAt
                ? { pera: { expiresAt: expiresAt.toISOString() } }
                : {}),
        },
    }) as unknown as Key

const childKey = (id: string, parentKeyId: string): Key =>
    ({
        id,
        type: 'hd-derived-ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        metadata: { parentKeyId },
    }) as unknown as Key

const NOW = new Date('2026-01-01T00:00:00Z')

const mockRemove = vi.fn(async (_id: string) => undefined)

describe('kmsCore', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: NOW })
        keystoreState.keys = [seedKey('seed-1'), childKey('c-1', 'seed-1')]
        mockGetProvider.mockReturnValue({
            key: { store: { remove: mockRemove } },
        })
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.clearAllMocks()
    })

    test('reads the provider keystore at call time, not at import', async () => {
        expect(mockGetProvider).not.toHaveBeenCalled()

        const sign = vi.fn(async () => new Uint8Array([9]))
        mockGetProvider.mockReturnValue({ key: { store: { sign } } })
        const payload = new Uint8Array([1])

        await expect(
            kmsCore.sign('c-1', payload, SIGNING_ACCESS_DOMAIN),
        ).resolves.toEqual(new Uint8Array([9]))
        expect(sign).toHaveBeenCalledWith('c-1', payload)
    })

    describe('getKey', () => {
        test('returns a held seed and a held child', () => {
            expect(kmsCore.getKey('seed-1')?.id).toBe('seed-1')
            expect(kmsCore.getKey('c-1')?.id).toBe('c-1')
        })

        test('is null for a key the keystore lacks', () => {
            expect(kmsCore.getKey('missing')).toBeNull()
        })

        test('is null for a seed past its expiry and for its children, and removes the seed', () => {
            const expired = new Date(NOW.getTime() - 1)
            keystoreState.keys = [
                seedKey('seed-1', expired),
                childKey('c-1', 'seed-1'),
            ]

            expect(kmsCore.getKey('seed-1')).toBeNull()
            expect(kmsCore.getKey('c-1')).toBeNull()
            expect(mockRemove.mock.calls).toEqual([['seed-1'], ['seed-1']])
        })

        test('returns a seed whose expiry is still ahead', () => {
            keystoreState.keys = [
                seedKey('seed-1', new Date(NOW.getTime() + 60_000)),
            ]

            expect(kmsCore.getKey('seed-1')?.id).toBe('seed-1')
        })
    })

    describe('discardMintedSeed', () => {
        test('removes the seed and its direct children, children first, leaving other keys', async () => {
            keystoreState.keys = [
                seedKey('seed-1'),
                childKey('c-1', 'seed-1'),
                childKey('c-2', 'seed-1'),
                seedKey('seed-2'),
                childKey('c-3', 'seed-2'),
            ]
            const remove = vi.fn(async (_id: string) => undefined)
            mockGetProvider.mockReturnValue({ key: { store: { remove } } })

            await kmsCore.discardMintedSeed('seed-1')

            expect(remove.mock.calls.map(([id]) => id)).toEqual([
                'c-1',
                'c-2',
                'seed-1',
            ])
        })
    })

    describe('key creation', () => {
        test('createAlgo25Key mints through the provider keystore', async () => {
            const store = { id: 'store' }
            mockGetProvider.mockReturnValue({ key: { store } })
            const result = { signKeyId: 'sign-1' }
            createAlgo25Key.mockResolvedValue(result)
            const params = { id: 'seed-9' }

            await expect(kmsCore.createAlgo25Key(params)).resolves.toBe(result)
            expect(createAlgo25Key).toHaveBeenCalledWith(store, params)
        })

        test('createQuantumKey mints through the provider keystore', async () => {
            const store = { id: 'store' }
            mockGetProvider.mockReturnValue({ key: { store } })
            const result = { signKeyId: 'sign-2' }
            createQuantumKey.mockResolvedValue(result)
            const params = {
                id: 'seed-10',
            } as unknown as Parameters<typeof kmsCore.createQuantumKey>[0]

            await expect(kmsCore.createQuantumKey(params)).resolves.toBe(result)
            expect(createQuantumKey).toHaveBeenCalledWith(store, params)
        })
    })

    describe('withSeedMaterial', () => {
        const ENTROPY = [7, 7, 7, 7]
        const SEED_BYTES = [1, 2, 3, 4]

        const algo25Seed = (id: string): Key =>
            ({
                id,
                type: 'seed',
                algorithm: 'raw',
                extractable: true,
                metadata: { scheme: 'algo25' },
            }) as unknown as Key

        const entropyKey = (id: string, parentKeyId: string): Key =>
            ({
                id,
                type: 'secret-key',
                algorithm: 'raw',
                extractable: false,
                metadata: { parentKeyId, entropyKey: true },
            }) as unknown as Key

        test('hands over the entropy of a bip39 seed, resolved from a derived child', async () => {
            keystoreState.keys = [
                seedKey('seed-1'),
                entropyKey('entropy-1', 'seed-1'),
                childKey('c-1', 'seed-1'),
            ]
            const get = vi.fn(async () => new Uint8Array(ENTROPY))
            mockGetProvider.mockReturnValue({
                key: { store: { secrets: { get } } },
            })

            const copy = await kmsCore.withSeedMaterial(
                'c-1',
                SIGNING_ACCESS_DOMAIN,
                material => Uint8Array.from(material),
            )

            expect(copy).toEqual(new Uint8Array(ENTROPY))
            expect(get).toHaveBeenCalledWith('entropy-1')
        })

        test('hands over the private-key bytes of an algo25 seed and zeroes what it exported', async () => {
            keystoreState.keys = [
                algo25Seed('seed-2'),
                childKey('c-2', 'seed-2'),
            ]
            const exported = new Uint8Array(SEED_BYTES)
            const exportKey = vi.fn(async () => ({ privateKey: exported }))
            mockGetProvider.mockReturnValue({
                key: { store: { export: exportKey } },
            })
            let seen: Uint8Array | undefined

            const copy = await kmsCore.withSeedMaterial(
                'c-2',
                SIGNING_ACCESS_DOMAIN,
                material => {
                    seen = material
                    return Uint8Array.from(material)
                },
            )

            expect(copy).toEqual(new Uint8Array(SEED_BYTES))
            expect(seen?.every(byte => byte === 0)).toBe(true)
            expect(exported.every(byte => byte === 0)).toBe(true)
        })

        test('is null for a seed past its expiry, removing it without running the handler', async () => {
            const handler = vi.fn()
            keystoreState.keys = [
                seedKey('seed-1', new Date(NOW.getTime() - 1)),
                childKey('c-1', 'seed-1'),
            ]

            await expect(
                kmsCore.withSeedMaterial('c-1', SIGNING_ACCESS_DOMAIN, handler),
            ).resolves.toBeNull()
            expect(handler).not.toHaveBeenCalled()
            expect(mockRemove).toHaveBeenCalledExactlyOnceWith('seed-1')
        })

        test('is null when the entropy record, the private key or the seed is missing', async () => {
            const handler = vi.fn()
            keystoreState.keys = [seedKey('seed-1'), childKey('c-1', 'seed-1')]
            mockGetProvider.mockReturnValue({ key: { store: {} } })
            await expect(
                kmsCore.withSeedMaterial('c-1', SIGNING_ACCESS_DOMAIN, handler),
            ).resolves.toBeNull()

            keystoreState.keys = [algo25Seed('seed-2')]
            mockGetProvider.mockReturnValue({
                key: { store: { export: vi.fn(async () => ({})) } },
            })
            await expect(
                kmsCore.withSeedMaterial(
                    'seed-2',
                    SIGNING_ACCESS_DOMAIN,
                    handler,
                ),
            ).resolves.toBeNull()

            keystoreState.keys = []
            await expect(
                kmsCore.withSeedMaterial(
                    'seed-3',
                    SIGNING_ACCESS_DOMAIN,
                    handler,
                ),
            ).resolves.toBeNull()
            expect(handler).not.toHaveBeenCalled()
        })

        test('refuses a domain the seed does not grant', async () => {
            keystoreState.keys = [algo25Seed('seed-2')]
            const exportKey = vi.fn()
            mockGetProvider.mockReturnValue({
                key: { store: { export: exportKey } },
            })

            await expect(
                kmsCore.withSeedMaterial('seed-2', 'other.domain', vi.fn()),
            ).rejects.toBeInstanceOf(KeyAccessError)
            expect(exportKey).not.toHaveBeenCalled()
        })
    })

    describe('removeKeyAndChildren', () => {
        test('hands the anchor resolver to the tree removal', async () => {
            const getAnchors = () => new Set<string>()

            await kmsCore.removeKeyAndChildren('seed-1', getAnchors)

            expect(removeKeyTree).toHaveBeenCalledExactlyOnceWith(
                'seed-1',
                getAnchors,
            )
        })
    })

    describe('HD wallet', () => {
        // Behaves as the keystore does: what is written shows up in the
        // snapshot the next operation reads.
        const useLiveKeystore = () => {
            const secrets = new Map<string, Uint8Array>()
            const store = {
                import: vi.fn(async (data: Key) => {
                    const { privateKey: _privateKey, ...entry } =
                        data as Key & { privateKey?: Uint8Array }
                    keystoreState.keys.push(entry)
                    return data.id
                }),
                generate: vi.fn(
                    async (options: { params: { id: string } }) =>
                        options.params.id,
                ),
                secrets: {
                    put: async (
                        bytes: Uint8Array,
                        options: {
                            id: string
                            metadata: Record<string, unknown>
                        },
                    ) => {
                        secrets.set(options.id, Uint8Array.from(bytes))
                        keystoreState.keys.push({
                            id: options.id,
                            type: 'secret-key',
                            algorithm: 'raw',
                            extractable: false,
                            metadata: options.metadata,
                        })
                    },
                    get: async (id: string) =>
                        secrets.get(id)?.slice() ?? null,
                },
            }
            mockGetProvider.mockReturnValue({ key: { store } })
            return store
        }

        test('saves a seed, mints its main key and reads the phrase back through the live provider', async () => {
            keystoreState.keys = []
            const store = useLiveKeystore()
            const entropy = new Uint8Array(32).fill(3)

            await kmsCore.persistHDMasterKey({
                keyId: 'hd-1',
                rootKey: new Uint8Array(96).fill(1),
                entropy: Uint8Array.from(entropy),
            })
            const indices = await kmsCore.executeWithMnemonic(
                'hd-1',
                SIGNING_ACCESS_DOMAIN,
                words => Array.from(words),
            )

            expect(store.generate).toHaveBeenCalledWith(
                expect.objectContaining({
                    params: expect.objectContaining({
                        id: 'hd-1-passkey-main',
                    }),
                }),
            )
            expect(indices).toEqual(Array.from(entropyToIndices(entropy)))
            expect(kmsCore.hasSeedWithEntropy('hd-1')).toBe(true)
        })
    })
})
