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

import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    useAssetPreferencesStore,
    useCollectiblePreferencesStore,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useCurrenciesStore } from '@perawallet/wallet-core-currencies'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import type { LegacyPreferences } from '@perawallet/wallet-extension-platform'
import type { Maybe } from '@perawallet/wallet-core-shared'
import { migrationChainAdapters } from '../chain-adapter'
import {
    canWrite,
    canWritePreference,
    type PreferenceWriteMode,
} from './writeMode'

const SECURITY_PIN_SETUP_PROMPT_KEY = 'security_pin_setup_prompt'

/** Returns how many Pera 6 values it wrote. */
export const migratePreferences = (
    preferences: LegacyPreferences,
    chainId: ChainId,
    mode: PreferenceWriteMode = 'overwrite',
): number =>
    applyAppearance(preferences, mode) +
    applyCurrency(preferences, mode) +
    applyAssetFilters(preferences, mode) +
    applyCollectiblePreferences(preferences, mode) +
    applyAccountSort(preferences, mode) +
    applyPromptDismissals(preferences, mode) +
    applyMiscFlags(preferences, chainId, mode)

const applyAppearance = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    const settings = useSettingsStore.getState()
    let written = 0
    if (
        preferences.theme !== null &&
        canWrite(useSettingsStore, s => s.theme, mode)
    ) {
        settings.setTheme(preferences.theme)
        written++
    }
    if (
        preferences.privacyMode !== null &&
        canWrite(useSettingsStore, s => s.privacyMode, mode)
    ) {
        settings.setPrivacyMode(preferences.privacyMode)
        written++
    }
    return written
}

const applyCurrency = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    if (!preferences.currency) return 0
    if (!canWrite(useCurrenciesStore, s => s.preferredCurrency, mode)) return 0
    useCurrenciesStore.getState().setPreferredCurrency(preferences.currency)
    return 1
}

const applyAssetFilters = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    const store = useAssetPreferencesStore.getState()
    const writable = (select: (s: typeof store) => unknown) =>
        canWrite(useAssetPreferencesStore, select, mode)
    let written = 0
    if (
        preferences.assetFilterZeroBalance !== null &&
        writable(s => s.hideZeroBalance)
    ) {
        store.setHideZeroBalance(preferences.assetFilterZeroBalance)
        written++
    }
    if (
        preferences.assetFilterDisplayNFT !== null &&
        writable(s => s.displayNfts)
    ) {
        store.setDisplayNfts(preferences.assetFilterDisplayNFT)
        written++
    }
    if (
        preferences.assetFilterDisplayOptedInNFT !== null &&
        writable(s => s.displayOptedInNfts)
    ) {
        store.setDisplayOptedInNfts(preferences.assetFilterDisplayOptedInNFT)
        written++
    }
    if (
        preferences.assetSortPreference !== null &&
        writable(s => s.assetSortMode)
    ) {
        store.setAssetSortMode(preferences.assetSortPreference)
        written++
    }
    return written
}

const applyCollectiblePreferences = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    const store = useCollectiblePreferencesStore.getState()
    const writable = (select: (s: typeof store) => unknown) =>
        canWrite(useCollectiblePreferencesStore, select, mode)
    let written = 0
    if (
        preferences.collectibleFilterNotOwned !== null &&
        writable(s => s.showOptedIn)
    ) {
        store.setShowOptedIn(!preferences.collectibleFilterNotOwned)
        written++
    }
    if (
        preferences.nftFilterDisplayWatchAccountNFTs !== null &&
        writable(s => s.showWatchAccounts)
    ) {
        store.setShowWatchAccounts(preferences.nftFilterDisplayWatchAccountNFTs)
        written++
    }
    if (
        preferences.nftListingViewType !== null &&
        writable(s => s.galleryLayout)
    ) {
        store.setGalleryLayout(preferences.nftListingViewType)
        written++
    }
    if (
        preferences.collectibleSortPreference !== null &&
        writable(s => s.collectibleSortMode)
    ) {
        store.setCollectibleSortMode(preferences.collectibleSortPreference)
        written++
    }
    return written
}

const applyAccountSort = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    if (
        preferences.accountSortPreference === null ||
        !canWrite(useAccountsStore, s => s.sortMode, mode)
    ) {
        return 0
    }
    useAccountsStore.getState().setSortMode(preferences.accountSortPreference)
    return 1
}

const applyPromptDismissals = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): number => {
    if (
        preferences.pinSetupPromptDismissed !== true ||
        !canWritePreference(SECURITY_PIN_SETUP_PROMPT_KEY, mode)
    ) {
        return 0
    }
    useSettingsStore
        .getState()
        .setPreference(SECURITY_PIN_SETUP_PROMPT_KEY, true)
    return 1
}

const LEGACY_NAMESPACE = 'legacy.'

type Persistable = string | number | boolean

const isPersistable = (value: unknown): value is Persistable => {
    const t = typeof value
    return t === 'string' || t === 'number' || t === 'boolean'
}

const applyMiscFlags = (
    preferences: LegacyPreferences,
    chainId: ChainId,
    mode: PreferenceWriteMode,
): number => {
    const settings = useSettingsStore.getState()
    let written = 0

    const writeIfPresent = (key: string, value: Maybe<Persistable>): void => {
        if (value == null) return
        const fullKey = `${LEGACY_NAMESPACE}${key}`
        if (!canWritePreference(fullKey, mode)) return
        settings.setPreference(fullKey, value)
        written++
    }

    writeIfPresent('termsAcceptedVersion', preferences.termsAcceptedVersion)
    writeIfPresent('biometricEnabled', preferences.biometricEnabled)
    for (const [key, value] of Object.entries(
        migrationChainAdapters.get(chainId).legacyPreferenceFlags(preferences),
    )) {
        writeIfPresent(key, value)
    }
    writeIfPresent('applicationOpenCount', preferences.applicationOpenCount)
    writeIfPresent('appAtBackgroundMs', preferences.appAtBackgroundMs)
    writeIfPresent(
        'notificationRefreshTimestampMs',
        preferences.notificationRefreshTimestampMs,
    )
    writeIfPresent('copyAddressCount', preferences.copyAddressCount)

    for (const [key, value] of Object.entries(preferences.rawFlags)) {
        if (isPersistable(value)) writeIfPresent(`rawFlags.${key}`, value)
    }
    return written
}
