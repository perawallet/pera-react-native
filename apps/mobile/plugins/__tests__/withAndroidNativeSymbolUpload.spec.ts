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

import { describe, expect, it } from 'vitest'
import { addNativeSymbolUpload } from '../withAndroidNativeSymbolUpload'

// Mirrors the relevant portion of the Expo / RN template app/build.gradle.
const TEMPLATE = `android {
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}`

const GENERATE_TASK = /tasks\.named\('generateCrashlyticsSymbolFileRelease'\)/g

describe('addNativeSymbolUpload', () => {
    it('emits FULL native debug symbols and enables Crashlytics native upload', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        expect(result).toContain("debugSymbolLevel 'FULL'")
        expect(result).toContain('nativeSymbolUploadEnabled true')
    })

    it('injects into the release buildType, not debug', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        const debugBlock = result.slice(
            result.indexOf('debug {'),
            result.indexOf('release {'),
        )
        expect(debugBlock).not.toContain('debugSymbolLevel')
    })

    it('is idempotent across repeated prebuilds', () => {
        const once = addNativeSymbolUpload(TEMPLATE)
        const twice = addNativeSymbolUpload(once)

        expect(twice).toBe(once)
        expect(twice.match(/debugSymbolLevel/g)).toHaveLength(1)
        expect(twice.match(GENERATE_TASK)).toHaveLength(1)
    })

    it('adds the prefab libs to the symbol generate task, after the android block', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        const androidBlockEnd = result.indexOf(
            '\n}\n',
            result.indexOf('android {'),
        )
        expect(result.indexOf('afterEvaluate {')).toBeGreaterThan(
            androidBlockEnd,
        )
        expect(result.match(GENERATE_TASK)).toHaveLength(1)
        expect(result).toMatch(
            /afterEvaluate \{[\s\S]*tasks\.named\('generateCrashlyticsSymbolFileRelease'\) \{\s*unstrippedNativeLibsDirs\.from\(prefabLibs\)/,
        )
        // The singular DSL option would replace the merged libs.
        expect(result).not.toMatch(/unstrippedNativeLibsDir\b/)
    })

    it('takes the prefab folders of external modules only, leniently', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        expect(result).toContain("named('releaseRuntimeClasspath')")
        expect(result).toContain("'android-prefab'")
        expect(result).toContain(
            'componentFilter { it instanceof org.gradle.api.artifacts.component.ModuleComponentIdentifier }',
        )
        expect(result).toContain('lenient(true)')
    })

    it('leaves out prefab folders with no library, which fail the generate task', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        expect(result).toMatch(
            /\.files\.filter \{ prefab ->[\s\S]*?prefab\.eachFileRecurse \{[\s\S]*?endsWith\('\.so'\)/,
        )
    })

    it('leaves the symbol upload to whoever asks for it', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        expect(result).not.toContain('uploadCrashlyticsSymbolFile')
    })

    it('starts the appended block on its own line when the file has no trailing newline', () => {
        const result = addNativeSymbolUpload(
            `${TEMPLATE}\n\napply plugin: 'com.google.gms.google-services'`,
        )

        expect(result).toMatch(
            /^apply plugin: 'com\.google\.gms\.google-services'\n\n\/\//m,
        )
    })

    it('throws if the release buildType cannot be found', () => {
        expect(() => addNativeSymbolUpload('android {\n}')).toThrow(
            /could not find the release buildType/,
        )
    })

    it('applies the crashlytics gradle plugin before the android block', () => {
        const result = addNativeSymbolUpload(TEMPLATE)

        const applyIdx = result.indexOf(
            "apply plugin: 'com.google.firebase.crashlytics'",
        )
        expect(applyIdx).toBeGreaterThanOrEqual(0)
        // The firebaseCrashlytics {} DSL is evaluated during android {}
        // configuration, so the plugin must be applied before that block.
        expect(applyIdx).toBeLessThan(result.indexOf('android {'))
    })

    it('hoists a bottom-applied crashlytics plugin above the android block', () => {
        // Mirrors reality: @react-native-firebase/crashlytics appends the apply
        // at the end of the file.
        const withBottomApply = `${TEMPLATE}\n\napply plugin: 'com.google.gms.google-services'\napply plugin: 'com.google.firebase.crashlytics'\n`

        const result = addNativeSymbolUpload(withBottomApply)

        expect(
            result.match(/apply plugin: 'com\.google\.firebase\.crashlytics'/g),
        ).toHaveLength(1)
        expect(
            result.indexOf("apply plugin: 'com.google.firebase.crashlytics'"),
        ).toBeLessThan(result.indexOf('android {'))
    })

    it('does not duplicate the apply when it is the last line with no trailing newline', () => {
        // Exactly what `expo prebuild` produces: the crashlytics apply is the
        // final line of app/build.gradle with no terminating newline.
        const noTrailingNewline = `${TEMPLATE}\n\napply plugin: 'com.google.gms.google-services'\napply plugin: 'com.google.firebase.crashlytics'`

        const result = addNativeSymbolUpload(noTrailingNewline)

        expect(
            result.match(/apply plugin: 'com\.google\.firebase\.crashlytics'/g),
        ).toHaveLength(1)
        expect(
            result.indexOf("apply plugin: 'com.google.firebase.crashlytics'"),
        ).toBeLessThan(result.indexOf('android {'))
    })
})
