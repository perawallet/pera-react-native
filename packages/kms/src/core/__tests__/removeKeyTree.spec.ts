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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Key } from '@algorandfoundation/keystore-core'
import { SeedScheme } from '../../constants'

let mockKeystoreKeys: Key[] = []
// Ids with sealed material on the native provider, per `hasKeyMaterial`.
let mockMaterialIds = new Set<string>()

// Drops the key from the shared list, as the real keystore store does: a
// re-mint test would otherwise pass vacuously.
const mockKeyStoreRemove = vi.fn(async (id: string) => {
    mockKeystoreKeys = mockKeystoreKeys.filter(k => k.id !== id)
})
const mockKeyStoreGenerate = vi.fn(
    async (options: any) => options?.params?.id ?? 'generated-key',
)

const mockCompact = vi.fn()

vi.mock('@perawallet/wallet-extension-provider', () => ({
    compactKeystoreStorage: () => mockCompact(),
    getKeystoreStore: () => ({
        get state() {
            return { keys: mockKeystoreKeys, status: 'idle' as const }
        },
    }),
    getProvider: () => ({
        key: {
            store: {
                remove: (...args: [string]) => mockKeyStoreRemove(...args),
                generate: (...args: [any]) => mockKeyStoreGenerate(...args),
            },
        },
    }),
    PASSKEY_MAIN_KEY_SCHEME: 'pbkdf2-p256',
    passkeyMainKeyId: (seedKeyId: string) => `${seedKeyId}-passkey-main`,
    hasKeyMaterial: (id: string) => mockMaterialIds.has(id),
    isPasskeyCredentialType: (type: unknown) =>
        type === 'hd-derived-p256' || type === 'xhd-derived-p256',
}))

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

import { removeKeyTree } from '../removeKeyTree'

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

// Located by metadata (parentKeyId + entropyKey), not its id, which is opaque on purpose.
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

const passkeyMainOf = (seedId: string, entropyId: string): Key => {
    const key = {
        id: `${seedId}-passkey-main`,
        type: 'hd-root-key',
        algorithm: 'P256',
        extractable: false,
        metadata: { parentKeyId: entropyId, scheme: 'pbkdf2-p256' },
    } as Key
    mockKeystoreKeys.push(key)
    return key
}

const noAnchors = () => new Set<string>()

describe('removeKeyTree', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockKeystoreKeys = []
        mockMaterialIds = new Set()
    })

    it('compacts the storage once the last key is gone', async () => {
        seedBip39Root('hd-1')
        childOf('child-1', 'hd-1')
        mockCompact.mockImplementationOnce(() => {
            expect(mockKeystoreKeys).toEqual([])
        })

        await removeKeyTree('hd-1')

        expect(mockCompact).toHaveBeenCalledOnce()
    })

    it('removes the seed and any keys whose parentKeyId points to it', async () => {
        seedBip39Root('hd-1')
        childOf('child-a', 'hd-1', 'hd-derived-ed25519')
        childOf('child-b', 'hd-1', 'hd-derived-ed25519')
        childOf('hd-1-bip39-entropy', 'hd-1', 'secret-key')
        seedBip39Root('hd-2')
        childOf('child-c', 'hd-2', 'hd-derived-ed25519')

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('child-a')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('child-b')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-bip39-entropy')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('child-c')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('hd-2')
    })

    it('removes the root last', async () => {
        seedBip39Root('hd-1')
        childOf('child-a', 'hd-1', 'hd-derived-ed25519')

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove.mock.calls.map(([id]) => id)).toEqual([
            'child-a',
            'hd-1',
        ])
    })

    // The passkey main key hangs off the entropy child, so a single-level
    // cascade leaves it behind for the next wallet to adopt.
    it('removes a grandchild such as the passkey main key', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        childOf('hd-1-passkey-main', entropy.id, 'hd-root-key')
        seedBip39Root('hd-2')
        const otherEntropy = entropyChildOf('hd-2')
        childOf('hd-2-passkey-main', otherEntropy.id, 'hd-root-key')

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith(entropy.id)
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('hd-2-passkey-main')
        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith(otherEntropy.id)
    })

    it('spares a passkey credential that owns sealed material', async () => {
        seedBip39Root('hd-1')
        const entropy = entropyChildOf('hd-1')
        childOf('hd-1-passkey-main', entropy.id, 'hd-root-key')
        childOf('native-cred', 'hd-1-passkey-main', 'hd-derived-p256')
        childOf('extension-cred', 'hd-1-passkey-main', 'hd-derived-p256')
        childOf('account-key', 'hd-1', 'hd-derived-ed25519')
        mockMaterialIds = new Set(['native-cred', 'account-key'])

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove).not.toHaveBeenCalledWith('native-cred')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('extension-cred')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('account-key')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
    })

    // The device has one main key, on whichever root sorted lowest; deleting
    // that wallet takes it from the survivors, and nothing else re-mints it.
    it('re-mints the passkey main key from a surviving wallet', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedBip39Root('hd-2')
        const survivingEntropy = entropyChildOf('hd-2')

        await removeKeyTree('hd-1', () => new Set(['hd-2']))

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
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

    it('re-mints from the lowest-sorted survivor, whatever the store order', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedBip39Root('hd-3')
        entropyChildOf('hd-3')
        seedBip39Root('hd-2')
        const lowestEntropy = entropyChildOf('hd-2')

        await removeKeyTree('hd-1', () => new Set(['hd-2', 'hd-3']))

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: { parentKeyId: lowestEntropy.id, id: 'hd-2-passkey-main' },
        })
    })

    it('skips an unmarked orphan when selecting a passkey anchor', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')
        seedBip39Root('hd-3')
        const confirmedEntropy = entropyChildOf('hd-3')

        await removeKeyTree('hd-1', () => new Set(['hd-3']))

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: {
                parentKeyId: confirmedEntropy.id,
                id: 'hd-3-passkey-main',
            },
        })
    })

    it('does not re-mint when the deleted wallet was the last one', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
        expect(mockLoggerError).not.toHaveBeenCalled()
    })

    it('leaves a surviving main key alone rather than minting a second', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedBip39Root('hd-2')
        passkeyMainOf('hd-2', entropyChildOf('hd-2').id)

        await removeKeyTree('hd-1', noAnchors)

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1-passkey-main')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
    })

    it('mints nothing when the device had no main key at all', async () => {
        seedBip39Root('hd-1')
        entropyChildOf('hd-1')
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')

        await removeKeyTree('hd-1', () => new Set(['hd-2']))

        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
        expect(mockKeyStoreGenerate).not.toHaveBeenCalled()
    })

    // An Algo25 or watch-only survivor has no BIP39 entropy to PBKDF2.
    it('skips a survivor with no entropy child and takes the next eligible root', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedAlgo25Root('hd-2')
        seedBip39Root('hd-3')
        const eligibleEntropy = entropyChildOf('hd-3')

        await removeKeyTree('hd-1', () => new Set(['hd-2', 'hd-3']))

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockKeyStoreGenerate.mock.calls[0]?.[0]).toMatchObject({
            params: {
                parentKeyId: eligibleEntropy.id,
                id: 'hd-3-passkey-main',
            },
        })
    })

    // The deletion is already committed when the re-mint runs, so a Keychain
    // failure there must not surface as a failed wallet removal.
    it('completes even when the re-mint rejects', async () => {
        seedBip39Root('hd-1')
        passkeyMainOf('hd-1', entropyChildOf('hd-1').id)
        seedBip39Root('hd-2')
        entropyChildOf('hd-2')
        mockKeyStoreGenerate.mockRejectedValueOnce(
            new Error('keychain unavailable'),
        )

        await expect(
            removeKeyTree('hd-1', () => new Set(['hd-2'])),
        ).resolves.toBeUndefined()

        expect(mockKeyStoreGenerate).toHaveBeenCalledTimes(1)
        expect(mockLoggerError).toHaveBeenCalledWith(
            'passkey main key re-mint failed',
            expect.anything(),
        )
        expect(mockKeyStoreRemove).toHaveBeenCalledWith('hd-1')
    })

    it('resolves the anchors before the first delete, so a throw removes nothing', async () => {
        seedBip39Root('hd-1')
        childOf('child-a', 'hd-1', 'hd-derived-ed25519')
        const resolver = vi.fn(() => {
            throw new Error('accounts store unavailable')
        })

        await expect(removeKeyTree('hd-1', resolver)).rejects.toThrow(
            'accounts store unavailable',
        )

        expect(mockKeyStoreRemove).not.toHaveBeenCalled()
        expect(resolver).toHaveBeenCalledWith([])
    })

    it('passes the resolver only the keys that survive', async () => {
        seedBip39Root('hd-1')
        childOf('child-a', 'hd-1', 'hd-derived-ed25519')
        seedBip39Root('hd-2')
        const resolver = vi.fn(() => new Set<string>())

        await removeKeyTree('hd-1', resolver)

        expect(resolver.mock.calls[0][0].map((key: Key) => key.id)).toEqual([
            'hd-2',
        ])
    })
})
