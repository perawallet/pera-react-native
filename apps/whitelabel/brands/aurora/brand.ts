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

import { defineBrand } from '../../src/brand/schema.ts'

export const brand = defineBrand({
    id: 'aurora',
    displayName: 'Aurora',
    ios: { bundleId: 'com.example.whitelabel.aurora' },
    android: { package: 'com.example.whitelabel.aurora' },
    theme: {
        palette: {
            light: {
                background: '#F7F6FF',
                surface: '#EEEBFF',
                surfaceRaised: '#FFFFFF',
                textPrimary: '#14112B',
                textSecondary: '#4B4670',
                textMuted: '#807BA3',
                primary: '#6A47F5',
                onPrimary: '#FFFFFF',
                positive: '#0FA98A',
                negative: '#E0445A',
                warning: '#D98E1F',
                border: '#DAD5F5',
                overlay: '#14112B66',
            },
            dark: {
                background: '#0B1020',
                surface: '#141A30',
                surfaceRaised: '#1C2340',
                textPrimary: '#F2F3FA',
                textSecondary: '#B4B9D4',
                textMuted: '#7D84A8',
                primary: '#7C5CFF',
                onPrimary: '#FFFFFF',
                positive: '#3DE0C0',
                negative: '#FF6B81',
                warning: '#FFBE55',
                border: '#262E50',
                overlay: '#000000AA',
            },
        },
        typography: {
            fontFamily: {
                regular: 'Poppins-Regular',
                medium: 'Poppins-Medium',
                bold: 'Poppins-Bold',
            },
            fontFiles: [
                './brands/aurora/assets/fonts/Poppins-Regular.ttf',
                './brands/aurora/assets/fonts/Poppins-Medium.ttf',
                './brands/aurora/assets/fonts/Poppins-Bold.ttf',
            ],
        },
        radius: { sm: 8, md: 16, lg: 24, pill: 999 },
        spacingUnit: 4,
    },
    // base is an EVM chain with a sepolia testnet, which development builds use.
    chains: ['algorand', 'base'],
    links: {
        terms: 'https://example.com/aurora/terms',
        privacy: 'https://example.com/aurora/privacy',
        support: 'https://example.com/aurora/support',
    },
    termsVersion: '1',
    locales: ['en'],
})
