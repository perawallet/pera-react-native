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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'

export type ColorRole =
    | 'background'
    | 'surface'
    | 'surfaceRaised'
    | 'textPrimary'
    | 'textSecondary'
    | 'textMuted'
    | 'primary'
    | 'onPrimary'
    | 'positive'
    | 'negative'
    | 'warning'
    | 'border'
    | 'overlay'

export type BrandPalette = Record<ColorRole, string>

export type BrandConfig = {
    id: string
    displayName: string
    ios: { bundleId: string }
    android: { package: string }
    theme: {
        palette: { light: BrandPalette; dark?: BrandPalette }
        /** Locks the app to one palette; unset follows the system when `dark` exists. */
        appearance?: 'light' | 'dark'
        typography: {
            fontFamily: { regular?: string; medium?: string; bold?: string }
            fontFiles?: string[]
        }
        radius: { sm: number; md: number; lg: number; pill: number }
        spacingUnit: number
    }
    chains: readonly ChainId[]
    links: { terms: string; privacy: string; support: string }
    termsVersion: string
    locales: readonly string[]
}

export type AppEnv = 'development' | 'staging'
