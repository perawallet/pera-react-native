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

import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn(), reset: vi.fn() },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

import { useBackupIntroScreen } from '../useBackupIntroScreen'

describe('useBackupIntroScreen', () => {
    it('opens the phrase on "Back up now"', () => {
        const { result } = renderHook(() => useBackupIntroScreen())

        result.current.backUpNow()

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('ShowPhrase')
    })

    it('leaves only Done in the stack on "Later", so back never returns to the backup screens', () => {
        const { result } = renderHook(() => useBackupIntroScreen())

        result.current.later()

        expect(mocks.navigation.reset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'OnboardingDone' }],
        })
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })
})
