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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { usePreferences } from '@perawallet/wallet-core-settings'
import { usePreferenceFlag } from '../usePreferenceFlag'

vi.mock('@perawallet/wallet-core-settings', () => ({
    usePreferences: vi.fn(),
}))

const setPreference = vi.fn()

const storePreferences = (values: Record<string, boolean>) =>
    vi.mocked(usePreferences).mockReturnValue({
        getPreference: (key: string) => values[key] ?? null,
        setPreference,
    } as unknown as ReturnType<typeof usePreferences>)

describe('usePreferenceFlag', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('is unset until the preference is stored', () => {
        storePreferences({ other: true })

        expect(
            renderHook(() => usePreferenceFlag('flag')).result.current.isSet,
        ).toBe(false)
    })

    it('is set once the preference is stored', () => {
        storePreferences({ flag: true })

        expect(
            renderHook(() => usePreferenceFlag('flag')).result.current.isSet,
        ).toBe(true)
    })

    it('stores the preference as true', () => {
        storePreferences({})
        const { result } = renderHook(() => usePreferenceFlag('flag'))

        act(() => result.current.set())

        expect(setPreference).toHaveBeenCalledWith('flag', true)
    })
})
