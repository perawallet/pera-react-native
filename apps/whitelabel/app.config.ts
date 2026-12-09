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
const brandFolder = path.basename(brandDir)
// Metro and `@brand` resolve the folder, so a mismatched id would ship one
// brand's code under another brand's icon, splash and slug.
if (brand.id !== brandFolder) {
    throw new Error(
        `brands/${brandFolder}/brand.ts has id "${brand.id}"; it must match its folder name`,
    )
}
const identity = brandIdentity(brand, appEnv)
const assets = `./brands/${brandFolder}/assets`
const { palette, typography } = brand.theme

const config: ExpoConfig = {
    name: identity.name,
    slug: `whitelabel-${brand.id}`,
    version: '0.0.1',
    orientation: 'portrait',
    userInterfaceStyle:
        brand.theme.appearance ?? (palette.dark ? 'automatic' : 'light'),
    icon: `${assets}/icon.png`,
    ios: {
        bundleIdentifier: identity.iosBundleId,
        infoPlist: {
            NSCameraUsageDescription: `${brand.displayName} uses the camera to scan addresses.`,
            NSFaceIDUsageDescription: `${brand.displayName} uses Face ID to unlock your wallet.`,
            // react-native-screens drives the status bar per screen and
            // RNSScreenWindowTraits errors out without it.
            UIViewControllerBasedStatusBarAppearance: true,
        },
    },
    android: {
        package: identity.androidPackage,
        adaptiveIcon: {
            foregroundImage: `${assets}/adaptive-icon.png`,
            backgroundColor: palette.light.primary,
        },
        permissions: ['android.permission.CAMERA'],
        allowBackup: false,
    },
    plugins: [
        ['expo-font', { fonts: typography.fontFiles ?? [] }],
        [
            'expo-splash-screen',
            {
                image: `${assets}/splash.png`,
                imageWidth: 120,
                resizeMode: 'contain',
                backgroundColor: (palette.dark ?? palette.light).background,
            },
        ],
        [
            'expo-build-properties',
            {
                // Mobile's linkage and SDK levels, so the pod and Gradle graph
                // is one mobile already builds.
                ios: {
                    deploymentTarget: '16.4',
                    useFrameworks: 'dynamic',
                    flipper: false,
                    // The dev-build network inspector swizzles NSURLSession and
                    // bypasses TrustKit, silently disabling SSL pinning.
                    networkInspector: false,
                },
                android: {
                    minSdkVersion: 29,
                    targetSdkVersion: 36,
                    compileSdkVersion: 37,
                    buildToolsVersion: '37.0.0',
                    kotlinVersion: '2.2.10',
                },
            },
        ],
        './plugins/withPodfileModifications.js',
        './plugins/withPublicSwiftImports.js',
        './plugins/withFalconNitro.js',
        './plugins/withExcludeDataFromBackup.js',
        './plugins/withAndroidRemoveAdIdPermissions.js',
        // Only its Android Maven repo fix applies: the iOS fixes target the
        // AutoFill extension, which this app doesn't build.
        './plugins/withPasskeyAutofillFixes.js',
    ],
}

export default config
