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

import { describe, it, expect, vi } from 'vitest'

const { preferences, settingsLoad } = vi.hoisted(() => ({
    preferences: {} as Record<string, string | boolean | number>,
    settingsLoad: { hydrated: true },
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettingsStore: {
        getState: () => ({
            getPreference: (key: string) => preferences[key] ?? null,
        }),
        persist: { hasHydrated: () => settingsLoad.hydrated },
    },
}))

import { canWrite, canWritePreference } from '../writeMode'

const storeWith = (current: string, initial: string, hydrated = true) => ({
    getState: () => ({ theme: current }),
    getInitialState: () => ({ theme: initial }),
    persist: { hasHydrated: () => hydrated },
})

describe('canWrite', () => {
    it('always writes on a first run', () => {
        expect(
            canWrite(storeWith('dark', 'system'), s => s.theme, 'overwrite'),
        ).toBe(true)
    })

    it('fills a setting still at its default on a re-run', () => {
        expect(
            canWrite(
                storeWith('system', 'system'),
                s => s.theme,
                'fillDefaults',
            ),
        ).toBe(true)
    })

    it('keeps a setting the user changed on a re-run', () => {
        expect(
            canWrite(storeWith('dark', 'system'), s => s.theme, 'fillDefaults'),
        ).toBe(false)
    })

    it('never fills a store that has not loaded its saved values', () => {
        expect(
            canWrite(
                storeWith('system', 'system', false),
                s => s.theme,
                'fillDefaults',
            ),
        ).toBe(false)
    })
})

describe('canWritePreference', () => {
    it('fills a preference that was never set on a re-run', () => {
        expect(canWritePreference('legacy.unset', 'fillDefaults')).toBe(true)
    })

    it('keeps a preference that is already set on a re-run, even when false', () => {
        preferences['legacy.set'] = false

        expect(canWritePreference('legacy.set', 'fillDefaults')).toBe(false)
        expect(canWritePreference('legacy.set', 'overwrite')).toBe(true)
    })

    it('never fills a preference before the settings store has loaded', () => {
        settingsLoad.hydrated = false

        expect(canWritePreference('legacy.unset', 'fillDefaults')).toBe(false)
        settingsLoad.hydrated = true
    })
})
