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
import { renderHook, act } from '@testing-library/react'
import { useSettingsCurrencyOverviewScreen } from '../useSettingsCurrencyOverviewScreen'

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    request: vi.fn(),
    select: vi.fn(),
    setIsEnabled: vi.fn(),
    selected: null as unknown,
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ push: mocks.push }),
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({ preferredCurrency: 'EUR' }),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mocks.request }),
}))

vi.mock('../SecondaryCryptoSheet', () => ({
    SecondaryCryptoSheet: () => null,
}))

const ETH = {
    chainId: 'ethereum',
    symbol: 'ETH',
    name: 'Ethereum',
    assetId: 'native',
}

vi.mock('@hooks/useSecondaryCrypto', () => ({
    useSecondaryCrypto: () => ({
        options: [ETH],
        isEnabled: mocks.selected !== null,
        setIsEnabled: mocks.setIsEnabled,
        selected: mocks.selected,
        select: mocks.select,
    }),
}))

describe('useSettingsCurrencyOverviewScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.selected = null
    })

    it('opens the fiat list from the main currency row', () => {
        const { result } = renderHook(() => useSettingsCurrencyOverviewScreen())

        expect(result.current.preferredCurrency).toBe('EUR')
        result.current.openMainCurrency()

        expect(mocks.push).toHaveBeenCalledWith('MainCurrencySettings')
    })

    it('has no crypto row while the switch is off', () => {
        const { result } = renderHook(() => useSettingsCurrencyOverviewScreen())

        expect(result.current.isCryptoEnabled).toBe(false)
        expect(result.current.selectedCrypto).toBeNull()
    })

    it('saves the crypto picked in the sheet', async () => {
        mocks.selected = ETH
        mocks.request.mockResolvedValue('ETH')
        const { result } = renderHook(() => useSettingsCurrencyOverviewScreen())

        await act(() => result.current.openCryptoPicker())

        expect(mocks.request).toHaveBeenCalledWith(
            expect.objectContaining({
                options: { size: 'auto', enablePanDownToClose: true },
            }),
        )
        expect(mocks.select).toHaveBeenCalledWith('ETH')
    })

    it('keeps the choice when the sheet is dismissed', async () => {
        mocks.selected = ETH
        mocks.request.mockResolvedValue(undefined)
        const { result } = renderHook(() => useSettingsCurrencyOverviewScreen())

        await act(() => result.current.openCryptoPicker())

        expect(mocks.select).not.toHaveBeenCalled()
    })
})
