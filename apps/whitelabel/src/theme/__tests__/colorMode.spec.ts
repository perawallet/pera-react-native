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

import { resolveColorMode } from '../colorMode'
import type { BrandConfig } from '../../brand/types'
import { brand } from '../../brand'

const withDark = (hasDark: boolean): BrandConfig => ({
    ...brand,
    theme: {
        ...brand.theme,
        palette: {
            light: brand.theme.palette.light,
            dark: hasDark ? brand.theme.palette.light : undefined,
        },
    },
})

describe('resolveColorMode', () => {
    it('stays light when the brand has no dark palette', () => {
        expect(resolveColorMode(withDark(false), 'dark')).toBe('light')
    })

    it('follows the system scheme when the brand has a dark palette', () => {
        expect(resolveColorMode(withDark(true), 'dark')).toBe('dark')
        expect(resolveColorMode(withDark(true), 'light')).toBe('light')
    })

    it('is light when the system scheme is unknown', () => {
        expect(resolveColorMode(withDark(true), null)).toBe('light')
    })

    it('ignores the system scheme when the brand locks its appearance', () => {
        const dark = withDark(true)
        const locked = {
            ...dark,
            theme: { ...dark.theme, appearance: 'dark' as const },
        }
        expect(resolveColorMode(locked, 'light')).toBe('dark')
        expect(resolveColorMode(locked, null)).toBe('dark')
    })
})
