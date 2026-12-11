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

/**
 * `fillDefaults` is for a step re-run on a wallet the user has been using: a
 * Pera 6 value lands only where the setting still holds the store's initial
 * value, so nothing the user changed in Pera 7 is overwritten.
 */
export type PreferenceWriteMode = 'overwrite' | 'fillDefaults'

type InitialStateStore<S> = {
    getState: () => S
    getInitialState: () => S
    persist?: { hasHydrated: () => boolean }
}

// Before rehydration (or after it failed) a store holds its initial values, so every
// setting would read as untouched and the saved choice would be overwritten.
const isLoaded = (store: { persist?: { hasHydrated: () => boolean } }) =>
    store.persist?.hasHydrated() ?? true

export const canWrite = <S>(
    store: InitialStateStore<S>,
    select: (state: S) => unknown,
    mode: PreferenceWriteMode,
): boolean =>
    mode === 'overwrite' ||
    (isLoaded(store) &&
        Object.is(select(store.getState()), select(store.getInitialState())))

export const canWritePreference = (
    key: string,
    mode: PreferenceWriteMode,
): boolean =>
    mode === 'overwrite' ||
    (isLoaded(useSettingsStore) &&
        useSettingsStore.getState().getPreference(key) == null)
