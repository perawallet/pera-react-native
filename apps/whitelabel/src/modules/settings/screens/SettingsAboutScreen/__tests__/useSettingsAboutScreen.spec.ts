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
import { Linking } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { brand } from '../../../../../brand'
import { useSettingsAboutScreen } from '../useSettingsAboutScreen'

describe('useSettingsAboutScreen', () => {
    beforeEach(() => {
        vi.mocked(Linking.openURL).mockResolvedValue(true)
    })

    it("shows the brand's name with the app version and build", () => {
        const { result } = renderHook(() => useSettingsAboutScreen())

        expect(result.current.appName).toBe(brand.displayName)
        expect(result.current.version).toBe('1.0.0')
        expect(result.current.build).toBe('1')
    })

    it("opens the brand's support, terms and privacy links", () => {
        const { result } = renderHook(() => useSettingsAboutScreen())

        act(() => {
            result.current.links.forEach(link => link.open())
        })

        expect(vi.mocked(Linking.openURL).mock.calls).toEqual([
            [brand.links.support],
            [brand.links.terms],
            [brand.links.privacy],
        ])
    })
})
