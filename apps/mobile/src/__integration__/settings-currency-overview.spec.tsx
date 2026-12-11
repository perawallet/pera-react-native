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

import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { useCurrenciesStore } from '@perawallet/wallet-core-currencies'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import { UserPreferences } from '@constants/user-preferences'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { SettingsCurrencyOverviewScreen } from '@modules/settings/screens/SettingsCurrencyOverviewScreen'

describe('Flow: Settings → Currency overview', () => {
    beforeEach(() => {
        useCurrenciesStore.getState().resetState()
        useSettingsStore.getState().clearAllPreferences()
    })

    it('Given a fresh install, when the screen mounts, then it shows the main currency, the crypto switch off, and no crypto row', () => {
        renderWithNavigation(SettingsCurrencyOverviewScreen, 'CurrencySettings')

        expect(
            screen.getByTestId('settings_currency_main_item').textContent,
        ).toContain('USD')
        expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(
            false,
        )
        expect(screen.queryByTestId('settings_currency_crypto_item')).toBeNull()
    })

    it('Given the switch is off, when the user turns it on, then it is saved and the crypto row offers ALGO', () => {
        renderWithNavigation(SettingsCurrencyOverviewScreen, 'CurrencySettings')

        fireEvent.click(screen.getByRole('switch'))

        expect(
            useSettingsStore
                .getState()
                .getPreference(UserPreferences.secondaryCryptoEnabled),
        ).toBe(true)
        expect(
            screen.getByTestId('settings_currency_crypto_item').textContent,
        ).toContain('ALGO')
    })
})
