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
import {
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'

vi.mock('@perawallet/wallet-core-kms', () => ({
    algo25SecretKeyToIndices: vi.fn(),
    entropyToIndices: vi.fn(
        (entropy: Uint8Array) => new Uint16Array(entropy.length),
    ),
}))

import { entropyToIndices } from '@perawallet/wallet-core-kms'
import type { LegacyHDWallet } from '@perawallet/wallet-extension-platform'
import { LegacyKeyUnreadError } from '@perawallet/wallet-core-migrate'
import { hdWalletEntropyToIndices } from '../legacyKeyConversion'

beforeEach(() => {
    vi.mocked(entropyToIndices).mockClear()
})

describe('hdWalletEntropyToIndices', () => {
    const buildWallet = (
        overrides: Partial<LegacyHDWallet> = {},
    ): LegacyHDWallet => ({
        walletId: 'wallet-1',
        name: null,
        entropy: readValue(new Uint8Array(32).fill(1)),
        keys: [],
        ...overrides,
    })

    it('delegates to kms entropyToIndices with the entropy bytes', () => {
        const entropy = new Uint8Array(32).fill(0xab)

        const indices = hdWalletEntropyToIndices(
            buildWallet({ entropy: readValue(entropy) }),
        )

        expect(indices).toBeInstanceOf(Uint16Array)
        const arg = vi.mocked(entropyToIndices).mock.calls[0][0]
        expect(arg).toBeInstanceOf(Uint8Array)
        expect(arg).toHaveLength(32)
    })

    it('wipes the transient entropy copy after deriving the indices', () => {
        hdWalletEntropyToIndices(
            buildWallet({ entropy: readValue(new Uint8Array(32).fill(0xab)) }),
        )

        const passedCopy = vi.mocked(entropyToIndices).mock.calls[0][0]
        expect(passedCopy.every(b => b === 0)).toBe(true)
    })

    it('leaves the source entropy on the wallet intact for the caller to wipe', () => {
        const entropy = new Uint8Array(32).fill(0xab)

        hdWalletEntropyToIndices(buildWallet({ entropy: readValue(entropy) }))

        expect(entropy.every(b => b === 0xab)).toBe(true)
    })

    it('throws when entropy is null', () => {
        expect(() =>
            hdWalletEntropyToIndices(
                buildWallet({ walletId: 'w-null', entropy: readAbsent() }),
            ),
        ).toThrow(LegacyKeyUnreadError)
    })

    it.each([
        [readFailed('locked'), 'locked'],
        [readFailed('corrupt'), 'corrupt'],
        [readAbsent(), 'unknown'],
        [readValue(new Uint8Array(0)), 'corrupt'],
    ] as const)(
        'throws LegacyKeyUnreadError with the mapped reason when the entropy is not a non-empty read (%j)',
        (entropy, reason) => {
            expect(() =>
                hdWalletEntropyToIndices(
                    buildWallet({ walletId: 'w-failed', entropy }),
                ),
            ).toThrow(expect.objectContaining({ reason }))
        },
    )

    it('throws when entropy is empty', () => {
        expect(() =>
            hdWalletEntropyToIndices(
                buildWallet({
                    walletId: 'w-empty',
                    entropy: readValue(new Uint8Array(0)),
                }),
            ),
        ).toThrow(LegacyKeyUnreadError)
    })
})
