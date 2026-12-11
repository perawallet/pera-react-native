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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const { entropyChildIdOfMock, getSecretMetadataMock, hasSecretMock, keys } =
    vi.hoisted(() => ({
        entropyChildIdOfMock: vi.fn(),
        getSecretMetadataMock: vi.fn(),
        hasSecretMock: vi.fn(),
        keys: [{ id: 'key-record' }],
    }))

vi.mock('@perawallet/wallet-core-kms', () => ({
    entropyChildIdOf: entropyChildIdOfMock,
    getSecretMetadata: getSecretMetadataMock,
    hasSecret: hasSecretMock,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({ state: { keys } }),
}))

import {
    holdsLegacyAccountKey,
    walletAccountHoldsLegacyKey,
} from '../legacyAccountKey'

const KEY = 'key-id'
const PARENT = 'parent-id'

const heldSecrets = (...ids: string[]) =>
    hasSecretMock.mockImplementation((id: string) => ids.includes(id))

describe('holdsLegacyAccountKey', () => {
    beforeEach(() => {
        vi.resetAllMocks()
        getSecretMetadataMock.mockReturnValue(undefined)
    })

    it('holds nothing when the account has no key id', () => {
        expect(holdsLegacyAccountKey(undefined, false)).toBe(false)
        expect(holdsLegacyAccountKey('', true)).toBe(false)
        expect(hasSecretMock).not.toHaveBeenCalled()
    })

    it('holds nothing when the keystore has no secret for the key', () => {
        heldSecrets()

        expect(holdsLegacyAccountKey(KEY, false)).toBe(false)
    })

    it('holds a non-HD key that has no parent', () => {
        heldSecrets(KEY)

        expect(holdsLegacyAccountKey(KEY, false)).toBe(true)
    })

    it('holds nothing for an HD account whose key has no parent seed', () => {
        heldSecrets(KEY)

        expect(holdsLegacyAccountKey(KEY, true)).toBe(false)
    })

    it('holds nothing when the key parent is missing from the keystore', () => {
        heldSecrets(KEY)
        getSecretMetadataMock.mockReturnValue({ parentKeyId: PARENT })

        expect(holdsLegacyAccountKey(KEY, true)).toBe(false)
        expect(holdsLegacyAccountKey(KEY, false)).toBe(false)
    })

    it('holds an HD account only while the seed has an entropy child', () => {
        heldSecrets(KEY, PARENT)
        getSecretMetadataMock.mockReturnValue({ parentKeyId: PARENT })
        entropyChildIdOfMock.mockReturnValue('entropy-id')

        expect(holdsLegacyAccountKey(KEY, true)).toBe(true)
        expect(entropyChildIdOfMock).toHaveBeenCalledWith(PARENT, keys)

        entropyChildIdOfMock.mockReturnValue(undefined)

        expect(holdsLegacyAccountKey(KEY, true)).toBe(false)
    })

    it('needs no entropy child for a non-HD key with a held parent', () => {
        heldSecrets(KEY, PARENT)
        getSecretMetadataMock.mockReturnValue({ parentKeyId: PARENT })

        expect(holdsLegacyAccountKey(KEY, false)).toBe(true)
        expect(entropyChildIdOfMock).not.toHaveBeenCalled()
    })
})

const account = (custody: unknown) =>
    ({
        id: 'id-1',
        custody,
        chains: { algorand: { address: 'ADDR', keyPairId: 'kp-1' } },
    }) as unknown as WalletAccount

describe('walletAccountHoldsLegacyKey', () => {
    beforeEach(() => {
        vi.resetAllMocks()
        hasSecretMock.mockReturnValue(false)
        getSecretMetadataMock.mockReturnValue({})
        entropyChildIdOfMock.mockReturnValue(undefined)
    })

    it.each([
        ['watch', { kind: 'watch' }],
        ['hardware', { kind: 'hardware' }],
    ])(
        'is false for a %s account, whatever the keystore holds',
        (_, custody) => {
            hasSecretMock.mockReturnValue(true)

            expect(
                walletAccountHoldsLegacyKey(account(custody), 'algorand'),
            ).toBe(false)
        },
    )

    it('is true for a local account whose key is held', () => {
        hasSecretMock.mockReturnValue(true)

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: null }),
                'algorand',
            ),
        ).toBe(true)
    })

    it('is false for a local account whose key is missing', () => {
        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: null }),
                'algorand',
            ),
        ).toBe(false)
    })

    it('is false for an account with no entry on the chain', () => {
        hasSecretMock.mockReturnValue(true)

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: null }),
                'ethereum',
            ),
        ).toBe(false)
    })

    it('is false for an HD account whose seed entropy is missing', () => {
        hasSecretMock.mockReturnValue(true)
        getSecretMetadataMock.mockReturnValue({ parentKeyId: 'parent-1' })

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: 'bip39' }),
                'algorand',
            ),
        ).toBe(false)
    })

    it('is true for an HD account whose key, seed and entropy are held', () => {
        hasSecretMock.mockReturnValue(true)
        getSecretMetadataMock.mockReturnValue({ parentKeyId: 'parent-1' })
        entropyChildIdOfMock.mockReturnValue('entropy-1')

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: 'bip39' }),
                'algorand',
            ),
        ).toBe(true)
    })
})
