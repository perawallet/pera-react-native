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

import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { TEST_SIGNING_SCHEMES } from '../../__tests__/signing-schemes'
import type { ChainDescriptor } from '../descriptor'
import {
    assetRefKey,
    feePresetOf,
    isNativeAsset,
    isPostQuantumScheme,
    isSameSigningScheme,
    signingSchemeKey,
    type FeeEstimate,
    type FeePreset,
    type SigningScheme,
} from '../domain'
import { i18nKey } from '../i18n'
import type { ChainId } from '../identity'

// ChainId has one member today; a second chain is simulated with a cast.
const OTHER = 'other' as ChainId

const algorandDescriptor: Pick<ChainDescriptor, 'id' | 'nativeAsset'> = {
    id: 'algorand',
    nativeAsset: {
        ref: { chainId: 'algorand', assetId: '0' },
        symbol: 'ALGO',
        name: 'Algo',
        decimals: 6,
    },
}

describe('assetRefKey', () => {
    it('joins the chain id and asset id', () => {
        expect(assetRefKey({ chainId: 'algorand', assetId: '0' })).toBe(
            'algorand/0',
        )
    })

    it('keeps the same asset id on two chains apart', () => {
        const algorandKey = assetRefKey({ chainId: 'algorand', assetId: '0' })
        const otherKey = assetRefKey({ chainId: OTHER, assetId: '0' })

        expect(algorandKey).not.toBe(otherKey)
    })

    it('keys a base58 id apart from its lower case twin', () => {
        const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

        expect(assetRefKey({ chainId: OTHER, assetId: mint })).toBe(
            `other/${mint}`,
        )
        expect(
            assetRefKey({ chainId: OTHER, assetId: mint.toLowerCase() }),
        ).toBe(`other/${mint.toLowerCase()}`)
    })
})

describe('isNativeAsset', () => {
    it('is true for the chain native asset', () => {
        expect(
            isNativeAsset(
                { chainId: 'algorand', assetId: '0' },
                algorandDescriptor,
            ),
        ).toBe(true)
    })

    it('is false for the same asset id on another chain', () => {
        expect(
            isNativeAsset({ chainId: OTHER, assetId: '0' }, algorandDescriptor),
        ).toBe(false)
    })

    it('is false for another asset on the same chain', () => {
        expect(
            isNativeAsset(
                { chainId: 'algorand', assetId: '31566704' },
                algorandDescriptor,
            ),
        ).toBe(false)
    })
})

describe('isPostQuantumScheme', () => {
    it('classes Falcon as post-quantum and the elliptic-curve schemes as not', () => {
        const { ed25519, secp256k1, postQuantum } = TEST_SIGNING_SCHEMES

        expect(isPostQuantumScheme(postQuantum)).toBe(true)
        expect(isPostQuantumScheme(ed25519)).toBe(false)
        expect(isPostQuantumScheme(secp256k1)).toBe(false)
    })
})

describe('isSameSigningScheme', () => {
    const { ed25519 } = TEST_SIGNING_SCHEMES

    it('is true for two separate objects with equal values', () => {
        expect(isSameSigningScheme(ed25519, { ...ed25519 })).toBe(true)
    })

    it.each<[string, Partial<SigningScheme>]>([
        ['curve', { curve: 'secp256k1' }],
        ['algorithm', { algorithm: 'ecdsa' }],
        ['derivation', { derivation: 'bip32' }],
    ])('is false when only the %s differs', (_, difference) => {
        expect(
            isSameSigningScheme(ed25519, { ...ed25519, ...difference }),
        ).toBe(false)
    })
})

describe('slip10 derivation', () => {
    const slip10: SigningScheme = {
        curve: 'ed25519',
        algorithm: 'eddsa',
        derivation: 'slip10',
    }

    it('is a different scheme from the BIP32-Ed25519 one', () => {
        expect(isSameSigningScheme(TEST_SIGNING_SCHEMES.ed25519, slip10)).toBe(
            false,
        )
        expect(signingSchemeKey(slip10)).toBe('ed25519/eddsa/slip10')
    })
})

describe('signingSchemeKey', () => {
    it('is different for each scheme', () => {
        const keys = Object.values(TEST_SIGNING_SCHEMES).map(signingSchemeKey)

        expect(new Set(keys).size).toBe(keys.length)
    })

    it('spells the three values, with none for a missing one', () => {
        expect(signingSchemeKey(TEST_SIGNING_SCHEMES.ed25519)).toBe(
            'ed25519/eddsa/bip32-ed25519',
        )
        expect(signingSchemeKey(TEST_SIGNING_SCHEMES.postQuantum)).toBe(
            'none/falcon-1024/none',
        )
    })
})

describe('feePresetOf', () => {
    const preset = (id: string, amount: number): FeePreset => ({
        id,
        label: { key: i18nKey('send_funds.fee.normal') },
        amount: new Decimal(amount),
    })
    const estimate: FeeEstimate = {
        assetRef: algorandDescriptor.nativeAsset.ref,
        presets: [preset('low', 1), preset('mid', 2), preset('high', 3)],
        defaultPresetId: 'mid',
    }

    it('finds the preset with that id', () => {
        expect(feePresetOf(estimate, 'high').id).toBe('high')
    })

    it.each([undefined, 'normal'])(
        'falls back to the default preset for %s',
        presetId => {
            expect(feePresetOf(estimate, presetId).id).toBe('mid')
        },
    )

    it('falls back to the first preset when the default is missing too', () => {
        const broken = { ...estimate, defaultPresetId: 'gone' }

        expect(feePresetOf(broken).id).toBe('low')
    })
})
