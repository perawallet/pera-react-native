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

export const migratePreferences = (
    preferences: LegacyPreferences,
    chainId: ChainId,
    mode: PreferenceWriteMode = 'overwrite',
): void => {
    applyAppearance(preferences, mode)
    applyCurrency(preferences, mode)
    applyAssetFilters(preferences, mode)
    applyCollectiblePreferences(preferences, mode)
    applyAccountSort(preferences, mode)
    applyPromptDismissals(preferences, mode)
    applyMiscFlags(preferences, chainId, mode)
}

const applyAppearance = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    const settings = useSettingsStore.getState()
    if (
        preferences.theme !== null &&
        canWrite(useSettingsStore, s => s.theme, mode)
    ) {
        settings.setTheme(preferences.theme)
    }
    if (
        preferences.privacyMode !== null &&
        canWrite(useSettingsStore, s => s.privacyMode, mode)
    ) {
        settings.setPrivacyMode(preferences.privacyMode)
    }
}

const applyCurrency = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    if (!preferences.currency) return
    if (!canWrite(useCurrenciesStore, s => s.preferredCurrency, mode)) return
    useCurrenciesStore.getState().setPreferredCurrency(preferences.currency)
}

const applyAssetFilters = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    const store = useAssetPreferencesStore.getState()
    const writable = (select: (s: typeof store) => unknown) =>
        canWrite(useAssetPreferencesStore, select, mode)
    if (
        preferences.assetFilterZeroBalance !== null &&
        writable(s => s.hideZeroBalance)
    ) {
        store.setHideZeroBalance(preferences.assetFilterZeroBalance)
    }
    if (
        preferences.assetFilterDisplayNFT !== null &&
        writable(s => s.displayNfts)
    ) {
        store.setDisplayNfts(preferences.assetFilterDisplayNFT)
    }
    if (
        preferences.assetFilterDisplayOptedInNFT !== null &&
        writable(s => s.displayOptedInNfts)
    ) {
        store.setDisplayOptedInNfts(preferences.assetFilterDisplayOptedInNFT)
    }
    if (
        preferences.assetSortPreference !== null &&
        writable(s => s.assetSortMode)
    ) {
        store.setAssetSortMode(preferences.assetSortPreference)
    }
}

const applyCollectiblePreferences = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    const store = useCollectiblePreferencesStore.getState()
    const writable = (select: (s: typeof store) => unknown) =>
        canWrite(useCollectiblePreferencesStore, select, mode)
    if (
        preferences.collectibleFilterNotOwned !== null &&
        writable(s => s.showOptedIn)
    ) {
        store.setShowOptedIn(!preferences.collectibleFilterNotOwned)
    }
    if (
        preferences.nftFilterDisplayWatchAccountNFTs !== null &&
        writable(s => s.showWatchAccounts)
    ) {
        store.setShowWatchAccounts(preferences.nftFilterDisplayWatchAccountNFTs)
    }
    if (
        preferences.nftListingViewType !== null &&
        writable(s => s.galleryLayout)
    ) {
        store.setGalleryLayout(preferences.nftListingViewType)
    }
    if (
        preferences.collectibleSortPreference !== null &&
        writable(s => s.collectibleSortMode)
    ) {
        store.setCollectibleSortMode(preferences.collectibleSortPreference)
    }
}

const applyAccountSort = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    if (
        preferences.accountSortPreference !== null &&
        canWrite(useAccountsStore, s => s.sortMode, mode)
    ) {
        useAccountsStore
            .getState()
            .setSortMode(preferences.accountSortPreference)
    }
}

const applyPromptDismissals = (
    preferences: LegacyPreferences,
    mode: PreferenceWriteMode,
): void => {
    if (
        preferences.pinSetupPromptDismissed === true &&
        canWritePreference(SECURITY_PIN_SETUP_PROMPT_KEY, mode)
    ) {
        useSettingsStore
            .getState()
            .setPreference(SECURITY_PIN_SETUP_PROMPT_KEY, true)
    }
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
): void => {
    const settings = useSettingsStore.getState()

    const writeIfPresent = (key: string, value: Maybe<Persistable>): void => {
        if (value == null) return
        const fullKey = `${LEGACY_NAMESPACE}${key}`
        if (!canWritePreference(fullKey, mode)) return
        settings.setPreference(fullKey, value)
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
}
