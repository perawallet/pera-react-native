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

import React from 'react'
import { vi } from 'vitest'
import { useTheme } from '@rneui/themed'
import { useColorScheme } from 'react-native'
import { render } from '@test-utils/render'
import { brand } from '../../brand'

const Probe = ({ onTheme }: { onTheme: (primary: string) => void }) => {
    const { theme } = useTheme()
    onTheme(theme.colors.primary)
    return null
}

describe('ThemeRoot', () => {
    it('provides the brand theme through render()', () => {
        const seen = vi.fn()

        render(<Probe onTheme={seen} />)

        expect(seen).toHaveBeenCalledWith(brand.theme.palette.light.primary)
    })

    it('keeps the light palette in a dark system when the brand has no dark', () => {
        vi.mocked(useColorScheme).mockReturnValue('dark')
        const seen = vi.fn()
        const original = brand.theme.palette.dark
        ;(brand.theme.palette as { dark?: unknown }).dark = undefined

        render(<Probe onTheme={seen} />)

        brand.theme.palette.dark = original
        expect(seen).toHaveBeenCalledWith(brand.theme.palette.light.primary)
    })
})
