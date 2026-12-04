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
    setLanguage: vi.fn(),
    changeLanguage: vi.fn(),
    deviceLocales: ['es-ES'] as string[],
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettings: () => ({ language: 'es', setLanguage: mocks.setLanguage }),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        deviceInfo: { getDeviceLocales: () => mocks.deviceLocales },
    }),
}))

vi.mock('../../../../../i18n', () => ({
    i18n: { changeLanguage: mocks.changeLanguage },
}))

vi.mock('../../../../../brand', () => ({
    useBrand: () => ({ locales: ['es', 'en', 'de'] }),
}))

import { useSettingsLanguageScreen } from '../useSettingsLanguageScreen'

describe('useSettingsLanguageScreen', () => {
    beforeEach(() => {
        mocks.deviceLocales = ['es-ES']
    })

    it("offers the brand's locales, English first", () => {
        const { result } = renderHook(() => useSettingsLanguageScreen())

        expect(result.current.language).toBe('es')
        expect(result.current.supportedLocales).toEqual(['en', 'de', 'es'])
    })

    it('stores an explicit choice and switches to it', () => {
        const { result } = renderHook(() => useSettingsLanguageScreen())

        act(() => result.current.selectLanguage('de'))

        expect(mocks.setLanguage).toHaveBeenCalledWith('de')
        expect(mocks.changeLanguage).toHaveBeenCalledWith('de')
    })

    it('resolves the system choice through the device locales', () => {
        const { result } = renderHook(() => useSettingsLanguageScreen())

        act(() => result.current.selectLanguage('system'))

        expect(mocks.setLanguage).toHaveBeenCalledWith('system')
        expect(mocks.changeLanguage).toHaveBeenCalledWith('es')
    })
})
