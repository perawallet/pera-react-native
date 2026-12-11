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

import { useSettingsStore } from '@perawallet/wallet-core-settings'
import { useSwapsStore } from '@perawallet/wallet-core-swaps'
import type { LegacyPreferences } from '@perawallet/wallet-extension-platform'
import {
    canWrite,
    canWritePreference,
    type PreferenceWriteMode,
} from './writeMode'

const SWAP_INTRODUCTION_SEEN_KEY = 'swap-introduction-seen'

/** Returns how many Pera 6 values it wrote. */
export const migrateSwaps = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode = 'overwrite',
): number => {
    let written = 0
    if (
        preferences.swapSlippageTolerance !== null &&
        canWrite(useSwapsStore, s => s.slippage, mode)
    ) {
        useSwapsStore
            .getState()
            .setSlippage(String(preferences.swapSlippageTolerance))
        written++
    }

    const settings = useSettingsStore.getState()
    const write = (key: string, value: string | boolean | null) => {
        if (value === null || !canWritePreference(key, mode)) return
        settings.setPreference(key, value)
        written++
    }
    if (preferences.swapTermsAccepted === true) {
        write(SWAP_INTRODUCTION_SEEN_KEY, true)
    }
    write('legacy.swap.lastUsedAddress', preferences.swapLastUsedAddress)
    write('legacy.swap.useLocalCurrency', preferences.swapUseLocalCurrency)
    return written
}
