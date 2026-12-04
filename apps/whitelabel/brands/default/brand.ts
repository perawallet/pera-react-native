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
    id: 'default',
    displayName: 'Wallet',
    ios: { bundleId: 'com.example.whitelabel.default' },
    android: { package: 'com.example.whitelabel.default' },
    theme: {
        palette: {
            light: {
                background: '#FFFFFF',
                surface: '#F5F6F8',
                surfaceRaised: '#FFFFFF',
                textPrimary: '#111418',
                textSecondary: '#4A5160',
                textMuted: '#7B8494',
                primary: '#2F5BEA',
                onPrimary: '#FFFFFF',
                positive: '#1E9E5A',
                negative: '#D23B3B',
                warning: '#C98A0B',
                border: '#E1E4EA',
                overlay: '#00000066',
            },
        },
        typography: { fontFamily: {} },
        radius: { sm: 4, md: 8, lg: 12, pill: 999 },
        spacingUnit: 4,
    },
    chains: ['algorand'],
    links: {
        terms: 'https://example.com/terms',
        privacy: 'https://example.com/privacy',
        support: 'https://example.com/support',
    },
    termsVersion: '1',
    locales: ['en'],
})
