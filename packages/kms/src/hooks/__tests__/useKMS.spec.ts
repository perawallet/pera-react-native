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

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { Key } from '@algorandfoundation/keystore-core'
import type { Optional } from '@perawallet/wallet-core-shared'
import { fakeQuantumChain } from '../../__tests__/fakeQuantumChain'
import {
    InvalidKeyError,
    KeyAccessError,
    KeyManagementError,
    KeyNotFoundError,
    MissingEntropyError,
    PassphraseMismatchError,
} from '../../errors'
import { SeedScheme } from '../../constants'
import {
    mnemonicIndexToWord,
    mnemonicWordsToIndices,
} from '../../crypto/mnemonic-indices'
import { getPQProvider } from '../../crypto/pq'
import { FALCON_CHILD_KEY_TYPE } from '../../models'

// Source-of-truth keystore Key list mocked at the module that bridges to
// the platform keystore. useKMS reads from this via useKeystoreKeys() AND
// directly via getKeystoreStore().state.keys for live (non-React) lookups.
let mockKeystoreKeys: Key[] = []
// Ids with sealed material under `m/<id>` on the native provider, per
// `hasKeyMaterial`. Mocked lazily like `mockKeystoreKeys`.
let mockMaterialIds = new Set<string>()

vi.mock('../useKeystoreState', () => ({
    useKeystoreKeys: () => mockKeystoreKeys,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({
        get state() {
            return { keys: mockKeystoreKeys, status: 'idle' as const }
        },
    }),
    PASSKEY_MAIN_KEY_SCHEME: 'pbkdf2-p256',
    passkeyMainKeyId: (seedKeyId: string) => `${seedKeyId}-passkey-main`,
    hasKeyMaterial: (id: string) => mockMaterialIds.has(id),
    isPasskeyCredentialType: (type: unknown) =>
        type === 'hd-derived-p256' || type === 'xhd-derived-p256',
}))

const mockDeleteKey = vi.fn()
// Drops the key from the shared list, as the real keystore store does. Without
// this, anything that re-reads the store after a removal still sees the key and
// a re-mint test would pass vacuously.
const mockKeyStoreRemove = vi.fn((id: string) => {
    mockKeystoreKeys = mockKeystoreKeys.filter(k => k.id !== id)
})
const mockKeyStoreGenerate = vi.fn(
    async (options: any) => options?.params?.id ?? 'generated-key',
)
const mockKeyStoreSign = vi.fn()
const mockKeyStoreExport = vi.fn()
const mockKeyStoreDerive = vi.fn()
const mockKeyStoreImport = vi.fn()
const mockCheckAccess = vi.fn()
vi.mock('../useKMSServices', () => ({
    useKMSService: () => ({
        deleteKey: (...args: any[]) => mockDeleteKey(...args),
        keyStore: {
            remove: (...args: any[]) => mockKeyStoreRemove(...args),
            sign: (...args: any[]) => mockKeyStoreSign(...args),
            export: (...args: any[]) => mockKeyStoreExport(...args),
            generate: (...args: any[]) => mockKeyStoreGenerate(...args),
            deriveFromSeed: (...args: any[]) => mockKeyStoreDerive(...args),
            import: (...args: any[]) => mockKeyStoreImport(...args),
        },
        withExportedKey: async (
            keyId: string,
            _domain: string,
            handler: (keyData: any) => any,
        ) => {
            const keyData = await mockKeyStoreExport(keyId)
            return handler(keyData)
        },
        checkAccess: (...args: any[]) => mockCheckAccess(...args),
    }),
}))

const mockCreateHDWalletKey = vi.fn()
const mockMintPasskeyMainKey = vi.fn()
vi.mock('../useHDWallet', () => ({
    useHDWallet: () => ({
        createHDWalletKey: (...args: any[]) => mockCreateHDWalletKey(...args),
        persistHDMasterKey: vi.fn(),
        mintPasskeyMainKey: (...args: any[]) => mockMintPasskeyMainKey(...args),
    }),
}))

const mockPrepareHDMasterKey = vi.fn()
vi.mock('../../crypto/prepare-hd-master-key', () => ({
    prepareHDMasterKey: (...args: any[]) => mockPrepareHDMasterKey(...args),
}))

const mockCreateAlgo25Key = vi.fn()
vi.mock('../useAlgo25', () => ({
    useAlgo25: () => ({
        createAlgo25Key: (...args: any[]) => mockCreateAlgo25Key(...args),
    }),
}))

const mockCreateQuantumKey = vi.fn()
vi.mock('../useQuantum', () => ({
    useQuantum: () => ({
        createQuantumKey: (...args: any[]) => mockCreateQuantumKey(...args),
    }),
}))

const mockEntropyToIndices = vi.fn()
const mockIsValidBip39Indices = vi.fn()
vi.mock('../../crypto/hdwallet-utils', () => ({
    entropyToIndices: (...args: any[]) => mockEntropyToIndices(...args),
    isValidBip39Indices: (...args: any[]) => mockIsValidBip39Indices(...args),
}))

const mockAlgo25SeedToIndices = vi.fn()
vi.mock('../../crypto/algo25-utils', () => ({
    algo25SeedToIndices: (...args: any[]) => mockAlgo25SeedToIndices(...args),
}))

const mockWithSecret = vi.fn()
const mockCommitSecret = vi.fn()
vi.mock('../../storage/secrets', () => ({
    withSecret: (...args: any[]) => mockWithSecret(...args),
    commitSecret: (...args: any[]) => mockCommitSecret(...args),
}))

// The REAL `ensurePasskeyMainKey`, wrapped in a spy. Real, because the guards
// around the re-mint are only meaningful against its own `findPasskeyMainKey`
// early return; spied, because "did not even ask" is the only observable
// difference between a guard that fires and one that has been removed.
const mockEnsurePasskeyMainKey = vi.fn()
vi.mock('../usePasskeyMainKey', async importOriginal => {
    const actual = await importOriginal<typeof import('../usePasskeyMainKey')>()
    return {
        ...actual,
        usePasskeyMainKey: () => {
            const { ensurePasskeyMainKey } = actual.usePasskeyMainKey()
            mockEnsurePasskeyMainKey.mockImplementation(ensurePasskeyMainKey)
            return {
                ensurePasskeyMainKey: (...args: any[]) =>
                    mockEnsurePasskeyMainKey(...args),
            }
        },
    }
})

const mockLoggerError = vi.fn()
vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...actual,
        logger: {
            ...actual.logger,
            error: (...args: any[]) => mockLoggerError(...args),
        },
    }
})

import { useKMS } from '../useKMS'

// THROWAWAY TEST VECTOR — same as useQuantum.spec.ts / algo25-integration; NEVER fund it.
const TEST_MNEMONIC =
    'evoke unique jaguar rapid silent sister kingdom farm anger brother begin fluid brave sister mixture wedding suffer spin spatial combine ginger neutral lunch absorb upset'

// The stubbed algo25 codec above is bypassed here: fixtures need the real seed.
const seedFromMnemonic = async (mnemonic: string): Promise<Uint8Array> => {
    const { indicesToAlgo25Seed } = await vi.importActual<
        typeof import('../../crypto/algo25-utils')
    >('../../crypto/algo25-utils')
    return indicesToAlgo25Seed(mnemonicWordsToIndices(mnemonic.split(' '))!)
}

const seedBip39Root = (id: string): Key => {
    const key: Key = {
        id,
        type: 'seed',
        algorithm: 'raw',
        extractable: true,
        metadata: { scheme: SeedScheme.Bip39, pera: {} },
    }
    mockKeystoreKeys.push(key)
    return key
}

const seedAlgo25Root = (id: string): Key => {
    const key: Key = {
        id,
        type: 'seed',
        algorithm: 'raw',
        extractable: true,
        metadata: { scheme: SeedScheme.Algo25, pera: {} },
    }
    mockKeystoreKeys.push(key)
    return key
}

const seedQuantumRoot = (id: string): Key => {
    const key: Key = {
        id,
        type: 'seed',
        algorithm: 'raw',
        extractable: true,
        metadata: { scheme: SeedScheme.Quantum, pera: {} },
    }
    mockKeystoreKeys.push(key)
    return key
}

const childOf = (childId: string, parentId: string, type = 'ed25519'): Key => {
    const key: Key = {
        id: childId,
        type,
        algorithm: 'EdDSA',
        extractable: false,
        metadata: { parentKeyId: parentId },
    }
    mockKeystoreKeys.push(key)
    return key
}

// The entropy secret-key child, located by metadata (parentKeyId + entropyKey),
// not its id — the id is opaque on purpose.
const entropyChildOf = (
    parentId: string,
    childId = `${parentId}-entropy`,
): Key => {
    const key: Key = {
        id: childId,
        type: 'secret-key',
        algorithm: 'raw',
        extractable: true,
        metadata: { parentKeyId: parentId, entropyKey: true },
    }
    mockKeystoreKeys.push(key)
    return key
}

const noAnchors = { getPasskeyAnchorSeedIds: () => new Set<string>() }

describe('useKMS', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockKeystoreKeys = []
        mockMaterialIds = new Set()
    })

    it('exposes deleteKey from useKMSService', async () => {
        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await result.current.deleteKey('test-id')
        })
        expect(mockDeleteKey).toHaveBeenCalledWith('test-id')
    })

    it('exposes createHDWalletKey from useHDWallet', async () => {
        const mockResult = { seedKey: { id: 'wallet-1', type: 'seed' } }
        mockCreateHDWalletKey.mockResolvedValue(mockResult)
        const { result } = renderHook(() => useKMS())
        let keyResult: any
        await act(async () => {
            keyResult = await result.current.createHDWalletKey({
                id: 'wallet-1',
            })
        })
        expect(mockCreateHDWalletKey).toHaveBeenCalledWith({ id: 'wallet-1' })
        expect(keyResult).toEqual(mockResult)
    })

    it('getKeyOrThrow throws when the key is not in the reactive store', () => {
        const { result } = renderHook(() => useKMS())
        expect(() => result.current.getKeyOrThrow('missing-id')).toThrow(
            KeyNotFoundError,
        )
    })

    it('getKeyOrThrow returns the keystore Key when present', () => {
        seedBip39Root('hd-1')
        const { result } = renderHook(() => useKMS())
        const key = result.current.getKeyOrThrow('hd-1')
        expect(key.id).toBe('hd-1')
        expect(key.type).toBe('seed')
    })

    it('keys map contains only seed entries with a recognised scheme', () => {
        seedBip39Root('hd-1')
        seedAlgo25Root('algo-1')
        childOf('child-1', 'hd-1', 'hd-derived-ed25519')
        mockKeystoreKeys.push({
            id: 'pin',
            type: 'secret-key',
            algorithm: 'raw',
            extractable: true,
        })

        const { result } = renderHook(() => useKMS())

        expect(result.current.keys.size).toBe(2)
        expect(result.current.keys.get('hd-1')?.type).toBe('seed')
        expect(result.current.keys.get('algo-1')?.type).toBe('seed')
        expect(result.current.keys.get('child-1')).toBeUndefined()
        expect(result.current.keys.get('pin')).toBeUndefined()
    })

    it('seedIdOf walks metadata.parentKeyId to the seed', () => {
        seedBip39Root('hd-1')
        childOf('hd-1-acc0-idx0-dt9', 'hd-1', 'hd-derived-ed25519')

        const { result } = renderHook(() => useKMS())

        expect(result.current.seedIdOf('hd-1-acc0-idx0-dt9')).toBe('hd-1')
        // Seeds themselves don't have parents.
        expect(result.current.seedIdOf('hd-1')).toBeUndefined()
        expect(result.current.seedIdOf('unknown')).toBeUndefined()
    })

    it('signTransactionsWithKey calls keyStore.sign(childId) once per item', async () => {
        seedBip39Root('hd-1')
        const child = childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        mockKeyStoreSign
            .mockResolvedValueOnce(new Uint8Array(64).fill(1))
            .mockResolvedValueOnce(new Uint8Array(64).fill(2))

        const { result } = renderHook(() => useKMS())
        let signed: Optional<Uint8Array[]>
        await act(async () => {
            signed = await result.current.signTransactionsWithKey(
                child.id,
                'test-domain',
                [new Uint8Array([1]), new Uint8Array([2])],
            )
        })
        expect(signed).toHaveLength(2)
        expect(mockKeyStoreSign).toHaveBeenNthCalledWith(
            1,
            child.id,
            new Uint8Array([1]),
        )
        expect(mockKeyStoreSign).toHaveBeenNthCalledWith(
            2,
            child.id,
            new Uint8Array([2]),
        )
    })

    it('signTransactionsWithKey accepts a seed id directly (legacy callers)', async () => {
        seedAlgo25Root('algo-1')
        mockKeyStoreSign.mockResolvedValueOnce(new Uint8Array(64))
        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await result.current.signTransactionsWithKey('algo-1', 'd', [
                new Uint8Array([1]),
            ])
        })
        expect(mockKeyStoreSign).toHaveBeenCalledWith(
            'algo-1',
            new Uint8Array([1]),
        )
    })

    it('signDataWithKey calls keyStore.sign(childId) once per item', async () => {
        seedBip39Root('hd-1')
        childOf('child-1', 'hd-1', 'hd-derived-ed25519')
        mockKeyStoreSign.mockResolvedValue(new Uint8Array(64).fill(3))
        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await result.current.signDataWithKey('child-1', 'd', [
                new Uint8Array([1]),
                new Uint8Array([2]),
            ])
        })
        expect(mockKeyStoreSign).toHaveBeenCalledTimes(2)
    })

    it('signTransactionsWithKey throws InvalidKeyError when the resolved entry is neither a seed nor a known child', async () => {
        // No seed and no child registered — but the id exists as some
        // other kind of top-level entry. seedIdOf returns undefined and
        // direct lookup finds a non-seed entry, so we error out.
        mockKeystoreKeys.push({
            id: 'rsa-1',
            type: 'rsa',
            algorithm: 'RS256',
            extractable: true,
        })
        const { result } = renderHook(() => useKMS())
        await expect(
            act(async () => {
                await result.current.signTransactionsWithKey('rsa-1', 'd', [
                    new Uint8Array([1]),
                ])
            }),
        ).rejects.toThrow(InvalidKeyError)
    })

    it('executeWithMnemonic for a bip39 seed derives indices from the entropy secret-key', async () => {
        seedBip39Root('hd-1')
        const child = childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        const entropy = entropyChildOf('hd-1')
        mockEntropyToIndices.mockReturnValue(Uint16Array.from([1, 2, 3]))
        // withSecret hands the entropy bytes to the handler; the seed's XHD
        // root is never exported on the bip39 path.
        mockWithSecret.mockImplementation(async (_id, handler) =>
            handler(new Uint8Array([0xab, 0xcd, 0xef, 0x01])),
        )

        const { result } = renderHook(() => useKMS())
        let received: Optional<string[]>
        await act(async () => {
            received = await result.current.executeWithMnemonic(
                child.id,
                'backup',
                indices => Array.from(indices, mnemonicIndexToWord),
            )
        })
        // The entropy child is resolved by metadata, then read by its id.
        expect(mockWithSecret).toHaveBeenCalledWith(
            entropy.id,
            expect.any(Function),
        )
        expect(mockKeyStoreExport).not.toHaveBeenCalled()
        expect(received).toEqual(['ability', 'able', 'about'])
    })

    it('executeWithMnemonic throws when the bip39 entropy secret is missing', async () => {
        seedBip39Root('hd-1')
        // No entropy child in the keystore → nothing to resolve.
        const child = childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')

        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await expect(
                result.current.executeWithMnemonic(
                    child.id,
                    'backup',
                    () => 'unused',
                ),
            ).rejects.toThrow(MissingEntropyError)
        })
        expect(mockWithSecret).not.toHaveBeenCalled()
    })

    it('executeWithMnemonic reports an unreadable bip39 entropy secret as missing entropy', async () => {
        seedBip39Root('hd-1')
        const child = childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        entropyChildOf('hd-1')
        mockWithSecret.mockRejectedValue(new Error('decrypt failed'))

        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await expect(
                result.current.executeWithMnemonic(
                    child.id,
                    'backup',
                    () => 'unused',
                ),
            ).rejects.toThrow(MissingEntropyError)
        })
    })

    it('executeWithMnemonic for an algo25 seed derives indices from the seed', async () => {
        seedAlgo25Root('algo-1')
        const child = childOf('algo-1-ed25519', 'algo-1', 'ed25519')
        mockAlgo25SeedToIndices.mockReturnValue(Uint16Array.from([4, 5, 6]))
        mockKeyStoreExport.mockResolvedValueOnce({
            privateKey: new Uint8Array(32).fill(7),
        })

        const { result } = renderHook(() => useKMS())
        let received: Optional<number[]>
        await act(async () => {
            received = await result.current.executeWithMnemonic(
                child.id,
                'backup',
                indices => Array.from(indices),
            )
        })
        expect(mockKeyStoreExport).toHaveBeenCalledWith('algo-1')
        expect(received).toEqual([4, 5, 6])
    })

    it('executeWithMnemonic zeroes the index buffer after the handler returns', async () => {
        seedBip39Root('hd-1')
        const child = childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        entropyChildOf('hd-1')
        mockEntropyToIndices.mockReturnValue(Uint16Array.from([1, 2, 3]))
        mockWithSecret.mockImplementation(async (_id, handler) =>
            handler(new Uint8Array([0xab, 0xcd, 0xef, 0x01])),
        )

        const { result } = renderHook(() => useKMS())
        let captured: Optional<Uint16Array>
        await act(async () => {
            await result.current.executeWithMnemonic(
                child.id,
                'backup',
                indices => {
                    captured = indices
                    // [ability, able, about] → non-zero indices, so a wipe is
                    // unambiguous.
                    expect(Array.from(indices)).toEqual([1, 2, 3])
                    return Array.from(indices, mnemonicIndexToWord)
                },
            )
        })
        // Scrubbed once the session ends, not left for GC.
        expect(captured && Array.from(captured)).toEqual([0, 0, 0])
    })

    it('getKey returns null and triggers async keystore.remove when expiresAt is in the past', () => {
        const past = new Date(Date.now() - 60_000).toISOString()
        mockKeystoreKeys.push({
            id: 'expired-key',
            type: 'seed',
            algorithm: 'raw',
            extractable: true,
            metadata: {
                scheme: SeedScheme.Bip39,
                pera: { expiresAt: past },
            },
        })
        const { result } = renderHook(() => useKMS())
        expect(result.current.getKey('expired-key')).toBeNull()
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('expired-key')
    })

    it('removeKeyAndChildren removes the seed and any keys whose parentKeyId points to it', async () => {
        seedBip39Root('hd-1')
        childOf('child-a', 'hd-1', 'hd-derived-ed25519')
        childOf('child-b', 'hd-1', 'hd-derived-ed25519')
        // The entropy secret-key is a parentKeyId child too, so it cascades.
        childOf('hd-1-bip39-entropy', 'hd-1', 'secret-key')
        seedBip39Root('hd-2')
        childOf('child-c', 'hd-2', 'hd-derived-ed25519')

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        // children removed first, then the seed
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('child-a')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('child-b')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-bip39-entropy')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        // child-c (under hd-2) is left alone
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('child-c')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('hd-2')
    })

    // The passkey main key hangs off the entropy child, not the root, so a
    // single-level cascade leaves it behind. A surviving main key is then
    // reused by `ensurePasskeyMainKey` for the next wallet the user creates,
    // and every passkey derives from a mnemonic that no longer exists.
    it('removeKeyAndChildren removes a grandchild such as the passkey main key', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        childOf('hd-1-passkey-main', entropy.id, 'hd-root-key')
        seedBip39Root('hd-2')
        const otherEntropy = entropyChildOf('hd-2')
        childOf('hd-2-passkey-main', otherEntropy.id, 'hd-root-key')

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith(entropy.id)
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        // The other wallet's chain is untouched at every depth.
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('hd-2-passkey-main')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith(otherEntropy.id)
    })

    // A native provider credential carries its own sealed key and keeps signing
    // after its wallet is gone; the extension's material-less ones cannot.
    it('removeKeyAndChildren spares a passkey credential that owns sealed material', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        childOf('hd-1-passkey-main', entropy.id, 'hd-root-key')
        childOf('native-cred', 'hd-1-passkey-main', 'hd-derived-p256')
        childOf('extension-cred', 'hd-1-passkey-main', 'hd-derived-p256')
        childOf('account-key', 'hd-1', 'hd-derived-ed25519')
        mockMaterialIds = new Set(['native-cred', 'account-key'])

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('native-cred')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('extension-cred')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('account-key')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
    })

    // The device has exactly one main key and it hangs off whichever root
    // sorted lowest. Deleting that wallet takes it from the survivors too, and
    // nothing else re-mints: `ensurePasskeyMainKey`'s only other caller is
    // wallet creation, and `repairs/0003` is ledgered one-shot.
    it('removeKeyAndChildren re-mints the passkey main key from a surviving wallet', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        seedBip39Root('hd-2')
        const survivingEntropy = entropyChildOf('hd-2')

        const { result } = renderHook(() =>
            useKMS({ getPasskeyAnchorSeedIds: () => new Set(['hd-2']) }),
        )
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        // Re-minted against hd-2's entropy child, under the shared id formula.
        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            type: 'hd-root-key',
            algorithm: 'P256',
            params: {
                parentKeyId: survivingEntropy.id,
                id: 'hd-2-passkey-main',
            },
        })
    })

    // Which survivor inherits must not depend on store order, or the device
    // disagrees with `repairs/0003` about where the one main key belongs.
    it('removeKeyAndChildren re-mints from the lowest-sorted survivor, whatever the store order', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        // Deliberately out of order: hd-3 is seeded first.
        seedBip39Root('hd-3')
        entropyChildOf('hd-3')
        seedBip39Root('hd-2')
        const lowestEntropy = entropyChildOf('hd-2')

        const { result } = renderHook(() =>
            useKMS({
                getPasskeyAnchorSeedIds: () => new Set(['hd-2', 'hd-3']),
            }),
        )
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: { parentKeyId: lowestEntropy.id, id: 'hd-2-passkey-main' },
        })
    })

    it('removeKeyAndChildren skips an unmarked orphan when selecting a passkey anchor', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')
        seedBip39Root('hd-3')
        const confirmedEntropy = entropyChildOf('hd-3')

        const { result } = renderHook(() =>
            useKMS({ getPasskeyAnchorSeedIds: () => new Set(['hd-3']) }),
        )
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: {
                parentKeyId: confirmedEntropy.id,
                id: 'hd-3-passkey-main',
            },
        })
    })

    it('removeKeyAndChildren does not re-mint when the deleted wallet was the last one', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
        // The `if (!heir) return` guard, not `ensurePasskeyMainKey` throwing on
        // an undefined seed id: with no survivors there is nothing to ask about.
        expect(mockEnsurePasskeyMainKey).not.toHaveBeenCalled()
        expect(mockLoggerError).not.toHaveBeenCalled()
    })

    // A device is only supposed to hold one main key, but if it somehow holds
    // two, deleting one wallet must not mint a third alongside the survivor.
    it('removeKeyAndChildren leaves a surviving main key alone rather than minting a second', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        seedBip39Root('hd-2')
        const otherEntropy = entropyChildOf('hd-2')
        mockKeystoreKeys.push({
            id: 'hd-2-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: otherEntropy.id, scheme: 'pbkdf2-p256' },
        } as Key)

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
        // The `!survivors.some(isPasskeyMainKey)` clause, not
        // `ensurePasskeyMainKey`'s own early return: a main key survived, so the
        // re-mint is never even attempted.
        expect(mockEnsurePasskeyMainKey).not.toHaveBeenCalled()
    })

    // Deleting a wallet is not an occasion to mint a main key the device never
    // had — only to replace one this deletion destroyed.
    it('removeKeyAndChildren mints nothing when the device had no main key at all', async () => {
        seedBip39Root('hd-1')
        entropyChildOf('hd-1')
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')

        const { result } = renderHook(() => useKMS(noAnchors))
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
    })

    // An Algo25 or watch-only survivor has no BIP39 entropy to PBKDF2. Stopping
    // at the lowest-sorted survivor would leave the device with no main key at
    // all, even though an eligible bip39 root sorted right behind it.
    it('removeKeyAndChildren skips a survivor with no entropy child and takes the next eligible root', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        // Sorts ahead of hd-3 among the survivors, and has no entropy child.
        seedAlgo25Root('hd-2')
        seedBip39Root('hd-3')
        const eligibleEntropy = entropyChildOf('hd-3')

        const { result } = renderHook(() =>
            useKMS({
                getPasskeyAnchorSeedIds: () => new Set(['hd-2', 'hd-3']),
            }),
        )
        await act(async () => {
            await result.current.removeKeyAndChildren('hd-1')
        })

        expect(mockEnsurePasskeyMainKey).toHaveBeenCalledWith('hd-3')
        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: {
                parentKeyId: eligibleEntropy.id,
                id: 'hd-3-passkey-main',
            },
        })
    })

    // The deletion has already been committed by the time the re-mint runs, so
    // a Keychain failure there must not surface as a failed wallet removal
    // (`useRemoveAccountByAddress.ts:51` would show exactly that).
    it('removeKeyAndChildren completes even when the re-mint rejects', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-passkey-main',
            type: 'hd-root-key',
            algorithm: 'P256',
            extractable: false,
            metadata: { parentKeyId: entropy.id, scheme: 'pbkdf2-p256' },
        } as Key)
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')
        mockKeyStoreGenerate.mockRejectedValueOnce(
            new Error('keychain unavailable'),
        )

        const { result } = renderHook(() =>
            useKMS({ getPasskeyAnchorSeedIds: () => new Set(['hd-2']) }),
        )
        await act(async () => {
            await expect(
                result.current.removeKeyAndChildren('hd-1'),
            ).resolves.toBeUndefined()
        })

        // Non-vacuous: the re-mint was actually reached and actually rejected.
        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockLoggerError).toHaveBeenCalledWith(
            'passkey main key re-mint failed',
            expect.anything(),
        )
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
    })

    describe('quantum sign dispatch', () => {
        const QUANTUM_SEED_BYTES = new Uint8Array(32).fill(7)

        const arrangeQuantumPair = () => {
            seedQuantumRoot('quantum-1')
            const child = childOf(
                'quantum-1-quantum',
                'quantum-1',
                FALCON_CHILD_KEY_TYPE,
            )
            mockKeyStoreExport.mockResolvedValue({
                privateKey: new Uint8Array(QUANTUM_SEED_BYTES),
            })
            return child
        }

        it('signs quantum payloads through the keystore, never exporting the seed', async () => {
            const child = arrangeQuantumPair()

            const { result } = renderHook(() => useKMS())
            await act(async () => {
                await result.current.signTransactionsWithKey(child.id, 'pera', [
                    new Uint8Array([1, 2, 3]),
                ])
            })

            expect(mockKeyStoreSign).toHaveBeenCalledWith(
                child.id,
                new Uint8Array([1, 2, 3]),
            )
            // The whole point of moving custody: the seed must no longer leave the
            // keystore on the signing path.
            expect(mockKeyStoreExport).not.toHaveBeenCalled()
        })

        it('signTransactionsWithKey signs every payload with the child id, one keystore call each', async () => {
            const child = arrangeQuantumPair()

            const { result } = renderHook(() => useKMS())
            await act(async () => {
                await result.current.signTransactionsWithKey(
                    child.id,
                    'pera.accounts',
                    [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])],
                )
            })

            expect(mockKeyStoreSign).toHaveBeenCalledTimes(2)
            expect(mockKeyStoreSign).toHaveBeenNthCalledWith(
                1,
                child.id,
                new Uint8Array([1, 2, 3]),
            )
            expect(mockKeyStoreSign).toHaveBeenNthCalledWith(
                2,
                child.id,
                new Uint8Array([4, 5, 6]),
            )
        })

        it('signDataWithKey signs quantum data through the keystore too', async () => {
            const child = arrangeQuantumPair()

            const { result } = renderHook(() => useKMS())
            await act(async () => {
                await result.current.signDataWithKey(
                    child.id,
                    'pera.accounts',
                    [new Uint8Array([9])],
                )
            })

            expect(mockKeyStoreSign).toHaveBeenCalledWith(
                child.id,
                new Uint8Array([9]),
            )
            expect(mockKeyStoreExport).not.toHaveBeenCalled()
        })

        it('rejects and never reaches the keystore signer when the ACL denies the domain', async () => {
            const child = arrangeQuantumPair()
            mockCheckAccess.mockImplementationOnce(() => {
                throw new KeyAccessError()
            })

            const { result } = renderHook(() => useKMS())
            await expect(
                result.current.signTransactionsWithKey(
                    child.id,
                    'not-granted-domain',
                    [new Uint8Array([1])],
                ),
            ).rejects.toThrow(KeyAccessError)
            expect(mockKeyStoreSign).not.toHaveBeenCalled()
            expect(mockKeyStoreExport).not.toHaveBeenCalled()
        })

        it('ed25519 children still route through keyStore.sign', async () => {
            seedAlgo25Root('algo-1')
            const child = childOf('algo-1-ed25519', 'algo-1', 'ed25519')
            mockKeyStoreSign.mockResolvedValue(new Uint8Array(64))

            const { result } = renderHook(() => useKMS())
            await act(async () => {
                await result.current.signTransactionsWithKey(
                    child.id,
                    'pera.accounts',
                    [new Uint8Array([1])],
                )
            })

            expect(mockKeyStoreSign).toHaveBeenCalledTimes(1)
            expect(mockKeyStoreExport).not.toHaveBeenCalled()
        })

        it('executeWithMnemonic for a quantum seed derives indices from the seed bytes like algo25', async () => {
            const child = arrangeQuantumPair()
            mockAlgo25SeedToIndices.mockReturnValue(Uint16Array.from([7, 8, 9]))

            const { result } = renderHook(() => useKMS())
            let received: Optional<number[]>
            await act(async () => {
                received = await result.current.executeWithMnemonic(
                    child.id,
                    'backup-flow',
                    indices => Array.from(indices),
                )
            })

            expect(mockKeyStoreExport).toHaveBeenCalledWith('quantum-1')
            expect(mockAlgo25SeedToIndices).toHaveBeenCalledTimes(1)
            expect(received).toEqual([7, 8, 9])
        })

        // Roundtrip (device-portability NFR): a quantum account created
        // from a known 25-word mnemonic must reconstruct the SAME 25 words when
        // the backup flow calls executeWithMnemonic. Uses the REAL seed→indices
        // derivation (not the top-of-file stub) to prove the end-to-end contract.
        it('executeWithMnemonic reconstructs the same 25 words a quantum seed was created from', async () => {
            const { algo25SeedToIndices: realAlgo25SeedToIndices } =
                await vi.importActual<
                    typeof import('../../crypto/algo25-utils')
                >('../../crypto/algo25-utils')
            mockAlgo25SeedToIndices.mockImplementation(realAlgo25SeedToIndices)

            // The quantum seed's private-key bytes ARE seedFromMnemonic(phrase),
            // exactly as useQuantum.createQuantumKey({ mnemonic }) persists them.
            const seedBytes = await seedFromMnemonic(TEST_MNEMONIC)
            seedQuantumRoot('quantum-1')
            childOf('quantum-1-quantum', 'quantum-1', FALCON_CHILD_KEY_TYPE)
            mockKeyStoreExport.mockResolvedValue({
                privateKey: new Uint8Array(seedBytes),
            })

            const { result } = renderHook(() => useKMS())
            let words: Optional<string>
            await act(async () => {
                words = await result.current.executeWithMnemonic(
                    'quantum-1-quantum',
                    'backup-flow',
                    indices =>
                        Array.from(indices, mnemonicIndexToWord).join(' '),
                )
            })

            expect(words).toBe(TEST_MNEMONIC)
            expect(TEST_MNEMONIC.split(' ')).toHaveLength(25)
        })

        it('exposes createQuantumKey from useQuantum', async () => {
            const mockResult = { seedKey: { id: 'f-1', type: 'seed' } }
            mockCreateQuantumKey.mockResolvedValue(mockResult)
            const { result } = renderHook(() => useKMS())
            let keyResult: any
            await act(async () => {
                keyResult = await result.current.createQuantumKey({
                    id: 'f-1',
                    chain: fakeQuantumChain,
                })
            })
            expect(mockCreateQuantumKey).toHaveBeenCalledWith({
                id: 'f-1',
                chain: fakeQuantumChain,
            })
            expect(keyResult).toEqual(mockResult)
        })

        describe('getQuantumPublicKey', () => {
            it('returns the committed Falcon public key, matching the real seed derivation', async () => {
                const seed = await seedFromMnemonic(TEST_MNEMONIC)
                const { publicKey } = getPQProvider().generateKeypairFromSeed(
                    fakeQuantumChain.deriveKeygenSeed(seed),
                )

                seedQuantumRoot('quantum-1')
                mockKeystoreKeys.push({
                    id: 'quantum-1-quantum',
                    type: FALCON_CHILD_KEY_TYPE,
                    algorithm: 'raw',
                    extractable: false,
                    publicKey,
                    metadata: { parentKeyId: 'quantum-1' },
                })

                const { result } = renderHook(() => useKMS())
                const pub =
                    result.current.getQuantumPublicKey('quantum-1-quantum')

                expect(pub).toBeInstanceOf(Uint8Array)
                expect(Array.from(pub)).toEqual(Array.from(publicKey))
            })

            it('throws KeyManagementError when the keyPairId is unknown', () => {
                const { result } = renderHook(() => useKMS())
                expect(() =>
                    result.current.getQuantumPublicKey('missing-id'),
                ).toThrow(KeyManagementError)
            })

            it('throws KeyManagementError when the key exists but has no public key', () => {
                seedQuantumRoot('quantum-2')
                mockKeystoreKeys.push({
                    id: 'quantum-2-quantum',
                    type: FALCON_CHILD_KEY_TYPE,
                    algorithm: 'raw',
                    extractable: false,
                    metadata: { parentKeyId: 'quantum-2' },
                })

                const { result } = renderHook(() => useKMS())
                expect(() =>
                    result.current.getQuantumPublicKey('quantum-2-quantum'),
                ).toThrow(KeyManagementError)
            })

            it('throws KeyManagementError when the keyPairId points at a non-quantum child (wrong type)', () => {
                // A real caller now resolves account.keyPairId here; guarding on
                // the child type prevents silently returning the wrong bytes for
                // a keyPairId that belongs to a non-Falcon (e.g. Ed25519) child.
                seedQuantumRoot('quantum-3')
                mockKeystoreKeys.push({
                    id: 'quantum-3-ed25519',
                    type: 'ed25519',
                    algorithm: 'raw',
                    extractable: false,
                    publicKey: new Uint8Array([1, 2, 3]),
                    metadata: { parentKeyId: 'quantum-3' },
                })

                const { result } = renderHook(() => useKMS())
                expect(() =>
                    result.current.getQuantumPublicKey('quantum-3-ed25519'),
                ).toThrow(KeyManagementError)
            })
        })
    })

    describe('getPQSigningInfo', () => {
        it('returns the scheme id and public key for a quantum child', async () => {
            const seed = await seedFromMnemonic(TEST_MNEMONIC)
            const { publicKey } = getPQProvider().generateKeypairFromSeed(
                fakeQuantumChain.deriveKeygenSeed(seed),
            )

            seedQuantumRoot('quantum-1')
            mockKeystoreKeys.push({
                id: 'quantum-1-quantum',
                type: FALCON_CHILD_KEY_TYPE,
                algorithm: 'raw',
                extractable: false,
                publicKey,
                metadata: { parentKeyId: 'quantum-1' },
            })

            const { result } = renderHook(() => useKMS())
            const info = result.current.getPQSigningInfo('quantum-1-quantum')

            expect(info?.schemeId).toBe('falcon1024')
            expect(info?.publicKey).toBeInstanceOf(Uint8Array)
            expect(info?.publicKey.length).toBeGreaterThan(1000)
        })

        it('returns null for a non-quantum child so callers take the Ed25519 path', () => {
            seedAlgo25Root('algo-1')
            const child = childOf('algo-1-ed25519', 'algo-1', 'ed25519')

            const { result } = renderHook(() => useKMS())

            expect(result.current.getPQSigningInfo(child.id)).toBeNull()
        })

        it('throws when the keyPairId is not in the keystore at all', () => {
            const { result } = renderHook(() => useKMS())

            expect(() => result.current.getPQSigningInfo('missing-id')).toThrow(
                KeyNotFoundError,
            )
        })

        it('throws when keyPairId resolves to the quantum seed itself rather than its Falcon child, instead of silently returning null', () => {
            // `resolveSeedKey` accepts a seed id directly as a legacy-caller
            // convenience (see its own comment). If a caller ever passed the
            // quantum SEED's id as `account.keyPairId` instead of the child's,
            // the seed-scheme oracle here would say "quantum" while the
            // child-type lookup (finding the seed entry itself, type `seed`,
            // not `falcon1024`) would say "not quantum" — the two oracles
            // this function reconciles disagreeing. That must throw, not
            // return null: returning null here would make the caller sign
            // the un-digested `encodeTransaction(txn)` bytes while
            // `signTransactionsWithKey` (driven by the seed-scheme oracle
            // alone) still Falcon-signs them — silently re-creating the
            // exact un-digested-signing bug closed.
            seedQuantumRoot('quantum-1')
            childOf('quantum-1-quantum', 'quantum-1', FALCON_CHILD_KEY_TYPE)

            const { result } = renderHook(() => useKMS())

            expect(() => result.current.getPQSigningInfo('quantum-1')).toThrow(
                KeyManagementError,
            )
        })

        it('throws when a child claims falcon1024 under a non-quantum seed (oracle disagreement)', () => {
            // Inverse mismatch: the child's own type says Falcon, but the
            // seed it hangs off does not carry the quantum scheme metadata.
            seedAlgo25Root('algo-mismatch')
            mockKeystoreKeys.push({
                id: 'algo-mismatch-falcon',
                type: FALCON_CHILD_KEY_TYPE,
                algorithm: 'raw',
                extractable: false,
                publicKey: new Uint8Array([1, 2, 3]),
                metadata: { parentKeyId: 'algo-mismatch' },
            })

            const { result } = renderHook(() => useKMS())

            expect(() =>
                result.current.getPQSigningInfo('algo-mismatch-falcon'),
            ).toThrow(KeyManagementError)
        })
    })

    it('hasSeedWithEntropy returns true when the seed has an entropy secret-key child', () => {
        seedBip39Root('hd-1')
        entropyChildOf('hd-1')

        const { result } = renderHook(() => useKMS())

        expect(result.current.hasSeedWithEntropy('hd-1')).toBe(true)
    })

    it('hasSeedWithEntropy returns false when the seed has no entropy child', () => {
        seedBip39Root('hd-1')
        childOf('hd-1-acc0', 'hd-1', 'hd-derived-ed25519')

        const { result } = renderHook(() => useKMS())

        expect(result.current.hasSeedWithEntropy('hd-1')).toBe(false)
    })

    it('hasSeedWithEntropy returns false when the id is not in the keystore', () => {
        const { result } = renderHook(() => useKMS())

        expect(result.current.hasSeedWithEntropy('missing')).toBe(false)
    })

    it('hasSeedWithEntropy returns false for a non-seed key even when an entropy child points to it', () => {
        mockKeystoreKeys.push({
            id: 'pin',
            type: 'secret-key',
            algorithm: 'raw',
            extractable: true,
        })
        entropyChildOf('pin')

        const { result } = renderHook(() => useKMS())

        expect(result.current.hasSeedWithEntropy('pin')).toBe(false)
    })

    it('hasSeedWithEntropy scopes the entropy child to the given seed', () => {
        seedBip39Root('hd-1')
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')

        const { result } = renderHook(() => useKMS())

        expect(result.current.hasSeedWithEntropy('hd-1')).toBe(false)
        expect(result.current.hasSeedWithEntropy('hd-2')).toBe(true)
    })
})

describe('useKMS restoreHDEntropy', () => {
    const ROOT = Uint8Array.from({ length: 96 }, (_, i) => i + 1)
    const OTHER_ROOT = Uint8Array.from({ length: 96 }, (_, i) => 200 - i)
    const ENTROPY = new Uint8Array(32).fill(9)
    const indices = () => Uint16Array.from({ length: 24 }, (_, i) => i)

    let prepared: { rootKey: Uint8Array; entropy: Uint8Array }

    beforeEach(() => {
        vi.clearAllMocks()
        mockKeystoreKeys = []
        mockMaterialIds = new Set()
        prepared = { rootKey: ROOT.slice(), entropy: ENTROPY.slice() }
        mockPrepareHDMasterKey.mockImplementation(async () => ({
            keyId: 'unused',
            ...prepared,
        }))
        mockKeyStoreExport.mockImplementation(async () => ({
            privateKey: ROOT.slice(),
        }))
        mockWithSecret.mockImplementation(async (_id, handler) =>
            handler(ENTROPY.slice()),
        )
        mockIsValidBip39Indices.mockReturnValue(true)
    })

    const restore = async (childId: string, domain = 'backup-flow') => {
        const { result } = renderHook(() => useKMS())
        await act(async () => {
            await result.current.restoreHDEntropy(childId, domain, indices())
        })
    }

    it('saves the entropy as the seed’s entropy child once the phrase reproduces its root', async () => {
        seedBip39Root('hd-1')
        childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')

        await restore('hd-1-c0')

        expect(mockCheckAccess).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'hd-1' }),
            'backup-flow',
        )
        expect(mockCommitSecret).toHaveBeenCalledWith({
            id: expect.any(String),
            bytes: expect.any(Uint8Array),
            metadata: { parentKeyId: 'hd-1', entropyKey: true },
        })
        expect(mockMintPasskeyMainKey).toHaveBeenCalledWith('hd-1')
        expect(prepared.rootKey.every(byte => byte === 0)).toBe(true)
        expect(prepared.entropy.every(byte => byte === 0)).toBe(true)
    })

    it('rewrites an unreadable entropy child in place, keeping its id', async () => {
        seedBip39Root('hd-1')
        childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        entropyChildOf('hd-1', 'entropy-unreadable')

        await restore('hd-1-c0')

        expect(mockCommitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'entropy-unreadable' }),
        )
    })

    it('refuses a phrase that derives a different wallet and writes nothing', async () => {
        seedBip39Root('hd-1')
        childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        prepared.rootKey = OTHER_ROOT.slice()

        await expect(restore('hd-1-c0')).rejects.toThrow(
            PassphraseMismatchError,
        )
        expect(mockCommitSecret).not.toHaveBeenCalled()
        expect(mockMintPasskeyMainKey).not.toHaveBeenCalled()
        expect(prepared.entropy.every(byte => byte === 0)).toBe(true)
    })

    it('refuses a mistyped phrase before deriving anything', async () => {
        seedBip39Root('hd-1')
        childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        mockIsValidBip39Indices.mockReturnValue(false)

        await expect(restore('hd-1-c0')).rejects.toThrow(
            PassphraseMismatchError,
        )
        expect(mockPrepareHDMasterKey).not.toHaveBeenCalled()
        expect(mockCommitSecret).not.toHaveBeenCalled()
    })

    it('refuses a wallet that is not a Universal Wallet', async () => {
        seedAlgo25Root('algo-1')
        childOf('algo-1-ed25519', 'algo-1')

        await expect(restore('algo-1-ed25519')).rejects.toThrow(InvalidKeyError)
        expect(mockPrepareHDMasterKey).not.toHaveBeenCalled()
    })

    it('fails as missing entropy when the saved record does not read back', async () => {
        seedBip39Root('hd-1')
        childOf('hd-1-c0', 'hd-1', 'hd-derived-ed25519')
        mockWithSecret.mockResolvedValue(null)

        await expect(restore('hd-1-c0')).rejects.toThrow(MissingEntropyError)
        expect(mockMintPasskeyMainKey).not.toHaveBeenCalled()
    })
})

describe('useKMS secp256k1 primitives', () => {
    const publicKey = new Uint8Array(65).fill(4)
    const addEntry = (id: string, type: string, parentKeyId?: string) => {
        mockKeystoreKeys.push({
            id,
            type,
            algorithm: 'ECDSA-secp256k1',
            extractable: false,
            publicKey,
            metadata: parentKeyId ? { parentKeyId } : {},
        })
        return id
    }

    beforeEach(() => {
        vi.clearAllMocks()
        mockKeystoreKeys = []
        mockKeyStoreDerive.mockImplementation(
            async (_parent: string, _path: string, opts: any) =>
                addEntry(opts.id, 'hd-derived-secp256k1', 'hd-1'),
        )
        mockKeyStoreImport.mockImplementation(async (data: any) =>
            addEntry(data.id, 'secp256k1'),
        )
        mockKeyStoreSign.mockResolvedValue(new Uint8Array(65))
    })

    it('derives a child from the HD seed through the keystore', async () => {
        seedBip39Root('hd-1')
        mockKeystoreKeys.push({
            id: 'hd-1-entropy',
            type: 'secret-key',
            algorithm: 'raw',
            extractable: false,
            metadata: { parentKeyId: 'hd-1', entropyKey: true },
        })
        const { result } = renderHook(() => useKMS())

        const child = await result.current.deriveSecp256k1Child(
            'hd-1',
            { path: "m/44'/60'/0'/0/0", id: 'hd-1-bip32-acc0-idx0' },
            'pera.accounts',
        )

        expect(child).toEqual({ keyPairId: 'hd-1-bip32-acc0-idx0', publicKey })
        expect(mockKeyStoreDerive).toHaveBeenCalledWith(
            'hd-1-entropy',
            "m/44'/60'/0'/0/0",
            expect.objectContaining({
                curve: 'secp256k1',
                metadata: { parentKeyId: 'hd-1' },
            }),
        )
    })

    it('imports and signs with a key through the keystore', async () => {
        const { result } = renderHook(() => useKMS())
        const input = new Uint8Array(32).fill(1)

        await result.current.importSecp256k1Key(
            input,
            { id: 'imported-1' },
            'pera.accounts',
        )
        const signature = await result.current.signSecp256k1Digest(
            'imported-1',
            new Uint8Array(32).fill(9),
            'pera.accounts',
        )

        expect(input.every(b => b === 0)).toBe(true)
        expect(mockKeyStoreImport).toHaveBeenCalledTimes(1)
        expect(signature.recovery).toBe(0)
        expect(mockKeyStoreSign).toHaveBeenCalledTimes(1)
    })

    it('rejects a digest that is not 32 bytes before the keystore signs', async () => {
        const { result } = renderHook(() => useKMS())

        await expect(
            result.current.signSecp256k1Digest(
                'imported-1',
                new Uint8Array(33),
                'pera.accounts',
            ),
        ).rejects.toBeInstanceOf(KeyManagementError)
        expect(mockKeyStoreSign).not.toHaveBeenCalled()
    })
})
