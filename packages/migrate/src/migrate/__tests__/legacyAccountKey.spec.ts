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

const { hasSecret, getSecretMetadata, entropyChildIdOf } = vi.hoisted(() => ({
    hasSecret: vi.fn<(id: string) => boolean>(),
    getSecretMetadata: vi.fn<() => Record<string, string>>(),
    entropyChildIdOf: vi.fn<() => string | undefined>(),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    hasSecret,
    getSecretMetadata,
    entropyChildIdOf,
}))

import { walletAccountHoldsLegacyKey } from '../legacyAccountKey'

const account = (custody: unknown) =>
    ({
        id: 'id-1',
        custody,
        chains: { algorand: { address: 'ADDR', keyPairId: 'kp-1' } },
    }) as unknown as WalletAccount

describe('walletAccountHoldsLegacyKey', () => {
    beforeEach(() => {
        hasSecret.mockReturnValue(false)
        getSecretMetadata.mockReturnValue({})
        entropyChildIdOf.mockReturnValue(undefined)
    })

    it.each([
        ['watch', { kind: 'watch' }],
        ['hardware', { kind: 'hardware' }],
    ])(
        'is false for a %s account, whatever the keystore holds',
        (_, custody) => {
            hasSecret.mockReturnValue(true)

            expect(
                walletAccountHoldsLegacyKey(account(custody), 'algorand'),
            ).toBe(false)
        },
    )

    it('is true for a local account whose key is held', () => {
        hasSecret.mockReturnValue(true)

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
        hasSecret.mockReturnValue(true)

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: null }),
                'ethereum',
            ),
        ).toBe(false)
    })

    it('is false for an HD account whose seed entropy is missing', () => {
        hasSecret.mockReturnValue(true)
        getSecretMetadata.mockReturnValue({ parentKeyId: 'parent-1' })

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: 'bip39' }),
                'algorand',
            ),
        ).toBe(false)
    })

    it('is true for an HD account whose key, seed and entropy are held', () => {
        hasSecret.mockReturnValue(true)
        getSecretMetadata.mockReturnValue({ parentKeyId: 'parent-1' })
        entropyChildIdOf.mockReturnValue('entropy-1')

        expect(
            walletAccountHoldsLegacyKey(
                account({ kind: 'local', seed: 'bip39' }),
                'algorand',
            ),
        ).toBe(true)
    })
})
