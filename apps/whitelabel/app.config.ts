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

import path from 'node:path'
import type { ExpoConfig } from 'expo/config'
import { brandIdentity } from './src/brand/identity.ts'
import { resolveBrandDir } from './src/brand/resolveBrandDir.ts'
import { parseBrand } from './src/brand/schema.ts'

const brandDir = resolveBrandDir(
    path.join(__dirname, 'brands'),
    process.env.BRAND ?? 'default',
)
const appEnv = process.env.APP_ENV ?? 'development'

if (appEnv !== 'development' && appEnv !== 'staging') {
    throw new Error(
        `APP_ENV must be "development" or "staging", got "${appEnv}"`,
    )
}

// oxlint-disable-next-line typescript/no-require-imports
const brand = parseBrand(require(path.join(brandDir, 'brand.ts')).brand)
const identity = brandIdentity(brand, appEnv)
const assets = `./brands/${brand.id}/assets`
const { palette, typography } = brand.theme

// `splash` is absent from SDK 58's ExpoConfig type but still read by the splash
// handling until the expo-splash-screen plugin takes over.
const config = {
    name: identity.name,
    slug: `whitelabel-${brand.id}`,
    version: '0.0.1',
    userInterfaceStyle: palette.dark ? 'automatic' : 'light',
    icon: `${assets}/icon.png`,
    splash: {
        image: `${assets}/splash.png`,
        resizeMode: 'contain',
        backgroundColor: (palette.dark ?? palette.light).background,
    },
    ios: { bundleIdentifier: identity.iosBundleId },
    android: {
        package: identity.androidPackage,
        adaptiveIcon: {
            foregroundImage: `${assets}/adaptive-icon.png`,
            backgroundColor: palette.light.primary,
        },
    },
    plugins: [['expo-font', { fonts: typography.fontFiles ?? [] }]],
} as ExpoConfig

export default config
