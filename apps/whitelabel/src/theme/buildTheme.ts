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

import { createTheme, type Theme } from '@rneui/themed'
import type { BrandConfig } from '../brand/types'
import type { ColorMode } from './colorMode'
import { QR_COLORS } from './qr'
import { buildTypography } from './typography'

const CONTROL_HEIGHT = { md: 48, lg: 56 }
const BORDERS = { none: 0, sm: 1, md: 2 }
const SIZES = { pinDot: 14, logo: { sm: 32, lg: 96 } }

export const buildTheme = (brand: BrandConfig, mode: ColorMode): Theme => {
    const { palette, radius, spacingUnit: u, typography } = brand.theme
    const colors =
        mode === 'dark' && palette.dark ? palette.dark : palette.light

    return createTheme({
        colors,
        // The app has already resolved the mode; rneui must not pick a palette.
        lightColors: colors,
        darkColors: colors,
        mode,
        spacing: {
            xs: u,
            sm: u * 2,
            md: u * 3,
            lg: u * 4,
            xl: u * 6,
            xxl: u * 8,
        },
        radius,
        typography: buildTypography(typography.fontFamily),
        controlHeight: CONTROL_HEIGHT,
        borders: BORDERS,
        sizes: SIZES,
        qr: QR_COLORS,
    }) as Theme
}
