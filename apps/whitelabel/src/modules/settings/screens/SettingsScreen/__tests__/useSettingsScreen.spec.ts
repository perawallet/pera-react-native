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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    locales: ['en'] as string[],
    navigation: { navigate: vi.fn() },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({ preferredCurrency: 'EUR' }),
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettings: () => ({ language: 'system' }),
}))

vi.mock('../../../../../brand', async importOriginal => {
    const original =
        await importOriginal<typeof import('../../../../../brand')>()
    return {
        ...original,
        useBrand: () => ({ ...original.brand, locales: mocks.locales }),
    }
})

import { useSettingsScreen } from '../useSettingsScreen'

const routesOf = (rows: { route: string }[]) => rows.map(row => row.route)

describe('useSettingsScreen', () => {
    beforeEach(() => {
        mocks.locales = ['en']
    })

    it('has no language row when the brand offers one locale', () => {
        const { result } = renderHook(() => useSettingsScreen())

        expect(routesOf(result.current.rows)).not.toContain('SettingsLanguage')
    })

    it('offers the language row when the brand offers several locales', () => {
        mocks.locales = ['en', 'es']

        const { result } = renderHook(() => useSettingsScreen())

        expect(routesOf(result.current.rows)).toContain('SettingsLanguage')
    })

    it('shows the preferred currency and marks only removal destructive', () => {
        const { result } = renderHook(() => useSettingsScreen())
        const { rows } = result.current

        expect(rows.find(row => row.route === 'SettingsCurrency')?.value).toBe(
            'EUR',
        )
        expect(
            rows.filter(row => row.isDestructive).map(row => row.route),
        ).toEqual(['SettingsRemoveWallet'])
    })

    it('opens the row it is given', () => {
        const { result } = renderHook(() => useSettingsScreen())

        act(() => result.current.openRow('SettingsAbout'))

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('SettingsAbout')
    })
})
