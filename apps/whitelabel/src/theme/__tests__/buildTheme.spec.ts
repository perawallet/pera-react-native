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

import { buildTheme } from '../buildTheme'
import type { BrandConfig } from '../../brand/types'
import { brand } from '../../brand'

const palette = brand.theme.palette.light
const darkPalette = { ...palette, primary: '#123456' }

const make = (overrides: Partial<BrandConfig['theme']> = {}): BrandConfig => ({
    ...brand,
    theme: {
        ...brand.theme,
        palette: { light: palette, dark: darkPalette },
        spacingUnit: 4,
        ...overrides,
    },
})

describe('buildTheme', () => {
    it('takes colours from the palette for the mode', () => {
        expect(buildTheme(make(), 'light').colors.primary).toBe(palette.primary)
        expect(buildTheme(make(), 'dark').colors.primary).toBe('#123456')
    })

    it('scales spacing from the unit', () => {
        expect(buildTheme(make(), 'light').spacing).toEqual({
            xs: 4,
            sm: 8,
            md: 12,
            lg: 16,
            xl: 24,
            xxl: 32,
        })
    })

    it('uses the brand bold family, or the system font when unset', () => {
        const withBold = make({
            typography: { fontFamily: { bold: 'Brand-Bold' } },
        })
        const without = make({ typography: { fontFamily: {} } })

        expect(
            buildTheme(withBold, 'light').typography.bodyStrong.fontFamily,
        ).toBe('Brand-Bold')
        expect(
            buildTheme(without, 'light').typography.bodyStrong.fontFamily,
        ).toBeUndefined()
    })

    it('carries the fixed border and size tokens', () => {
        const theme = buildTheme(make(), 'light')

        expect(theme.borders).toEqual({ none: 0, sm: 1, md: 2 })
        expect(theme.sizes).toEqual({ pinDot: 14, logo: { sm: 32, lg: 96 } })
    })

    it('passes the radius through', () => {
        const radius = { sm: 1, md: 2, lg: 3, pill: 99 }
        expect(buildTheme(make({ radius }), 'light').radius).toEqual(radius)
    })
})
