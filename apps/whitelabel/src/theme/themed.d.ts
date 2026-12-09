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

import '@rneui/themed'
import type { TextStyle } from 'react-native'
import type { BrandConfig, ColorRole } from '../brand/types'
import type { TextVariant } from './typography'

declare module '@rneui/themed' {
    // An interface is required here: module augmentation can't merge a type alias.
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    export interface Colors extends Record<ColorRole, string> {}

    export interface ThemeSpacing {
        xxl: number
    }

    export interface Theme {
        colors: Colors
        radius: BrandConfig['theme']['radius']
        typography: Record<TextVariant, TextStyle>
        controlHeight: { md: number; lg: number }
        borders: { none: number; sm: number; md: number }
        sizes: { pinDot: number; logo: { sm: number; lg: number } }
        qr: { foreground: string; background: string }
    }
}
