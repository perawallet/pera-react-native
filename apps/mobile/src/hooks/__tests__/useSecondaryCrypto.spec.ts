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
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { UserPreferences } from '@constants/user-preferences'

const mocks = vi.hoisted(() => ({
    preferences: new Map<string, unknown>(),
    setPreference: vi.fn(),
    nativeUsdPrice: undefined as Decimal | undefined,
    useNativeUsdPriceQuery: vi.fn(),
}))

const CHAINS: Record<string, { displayName: string; symbol: string }> = {
    algorand: { displayName: 'Algorand', symbol: 'ALGO' },
    ethereum: { displayName: 'Ethereum', symbol: 'ETH' },
    base: { displayName: 'Base', symbol: 'ETH' },
    polygon: { displayName: 'Polygon', symbol: 'POL' },
}

vi.mock('@perawallet/wallet-core-settings', () => ({
    usePreferences: () => ({
        getPreference: (key: string) => mocks.preferences.get(key) ?? null,
        setPreference: mocks.setPreference,
    }),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        chains: { list: () => Object.keys(CHAINS).map(id => ({ id })) },
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    getChainDescriptor: (id: string) => ({
        displayName: CHAINS[id].displayName,
        nativeAsset: { symbol: CHAINS[id].symbol },
    }),
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    nativeAssetFor: (id: string) => ({ assetId: `${id}-native` }),
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useNativeUsdPriceQuery: (...args: unknown[]) => {
        mocks.useNativeUsdPriceQuery(...args)
        return { data: mocks.nativeUsdPrice }
    },
}))

import { useSecondaryCrypto } from '../useSecondaryCrypto'

describe('useSecondaryCrypto', () => {
    beforeEach(() => {
        mocks.preferences.clear()
        mocks.setPreference.mockReset()
        mocks.useNativeUsdPriceQuery.mockReset()
        mocks.nativeUsdPrice = new Decimal('0.25')
    })

    it('offers ALGO and ETH once each, from the first chain that has them', () => {
        const { result } = renderHook(() => useSecondaryCrypto())

        expect(result.current.options).toEqual([
            {
                chainId: 'algorand',
                symbol: 'ALGO',
                name: 'Algorand',
                assetId: 'algorand-native',
            },
            {
                chainId: 'ethereum',
                symbol: 'ETH',
                name: 'Ethereum',
                assetId: 'ethereum-native',
            },
        ])
    })

    it('selects nothing and fetches no price until enabled', () => {
        mocks.preferences.set(UserPreferences.secondaryCryptoSymbol, 'ETH')
        mocks.preferences.set(UserPreferences.secondaryCryptoShownFirst, true)

        const { result } = renderHook(() => useSecondaryCrypto())

        expect(result.current.isEnabled).toBe(false)
        expect(result.current.selected).toBeNull()
        expect(result.current.isShownFirst).toBe(false)
        expect(mocks.useNativeUsdPriceQuery).toHaveBeenLastCalledWith(
            expect.anything(),
            false,
        )
    })

    it('falls back to the first option when enabled with no stored or an unoffered choice', () => {
        mocks.preferences.set(UserPreferences.secondaryCryptoEnabled, true)
        mocks.preferences.set(UserPreferences.secondaryCryptoSymbol, 'POL')

        const { result } = renderHook(() => useSecondaryCrypto())

        expect(result.current.selected?.symbol).toBe('ALGO')
    })

    it('converts USD into the selected coin at its native price', () => {
        mocks.preferences.set(UserPreferences.secondaryCryptoEnabled, true)
        mocks.preferences.set(UserPreferences.secondaryCryptoSymbol, 'ETH')
        mocks.nativeUsdPrice = new Decimal('2000')

        const { result } = renderHook(() => useSecondaryCrypto())

        expect(mocks.useNativeUsdPriceQuery).toHaveBeenLastCalledWith(
            { chainId: 'ethereum', networkId: 'mainnet' },
            true,
        )
        expect(result.current.usdToSelected(new Decimal('5000'))).toEqual(
            new Decimal('2.5'),
        )
    })

    it('has no crypto value while the price is unknown or zero', () => {
        mocks.preferences.set(UserPreferences.secondaryCryptoEnabled, true)
        mocks.nativeUsdPrice = undefined
        const { result, rerender } = renderHook(() => useSecondaryCrypto())
        expect(result.current.usdToSelected(new Decimal('5'))).toBeNull()

        mocks.nativeUsdPrice = new Decimal(0)
        rerender()
        expect(result.current.usdToSelected(new Decimal('5'))).toBeNull()
    })

    it('writes the switch, the choice and the swap to preferences', () => {
        mocks.preferences.set(UserPreferences.secondaryCryptoEnabled, true)
        const { result } = renderHook(() => useSecondaryCrypto())

        result.current.setIsEnabled(false)
        result.current.select('ETH')
        result.current.toggleShownFirst()

        expect(mocks.setPreference.mock.calls).toEqual([
            [UserPreferences.secondaryCryptoEnabled, false],
            [UserPreferences.secondaryCryptoSymbol, 'ETH'],
            [UserPreferences.secondaryCryptoShownFirst, true],
        ])
    })
})
