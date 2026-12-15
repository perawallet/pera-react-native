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
import { addNativeLibLoadContext } from '../withAndroidNativeLibLoadContext'

// Mirrors the shape of the Expo-generated MainApplication.kt.
const MAIN_APPLICATION = `package com.algorand.android

import android.app.Application
import android.content.res.Configuration

import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ReactNativeHostWrapper

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ReactNativeHostWrapper.createReactHost(applicationContext, emptyList())
  }

  override fun onCreate() {
    super.onCreate()
    DefaultNewArchitectureEntryPoint.releaseLevel = try {
      ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
    } catch (e: IllegalArgumentException) {
      ReleaseLevel.STABLE
    }
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
`

const importBlock = (source: string) =>
    source.slice(0, source.indexOf('class MainApplication'))

describe('addNativeLibLoadContext', () => {
    it('wraps the native lib load so a link error carries the install context', () => {
        const result = addNativeLibLoadContext(MAIN_APPLICATION)

        expect(result).toContain('catch (e: UnsatisfiedLinkError)')
        expect(result).toMatch(
            /throw IllegalStateException\(.*describeNativeLibInstall\(\), e\)/,
        )
        expect(result.match(/loadReactNative\(this\)/g)).toHaveLength(1)
        expect(result).toContain(
            '    try {\n      loadReactNative(this)\n    } catch (e: UnsatisfiedLinkError) {',
        )
        const load = result.indexOf('loadReactNative(this)')
        expect(load).toBeGreaterThan(result.indexOf('super.onCreate()'))
        expect(load).toBeLessThan(
            result.indexOf(
                'ApplicationLifecycleDispatcher.onApplicationCreate',
            ),
        )
    })

    it('adds the describe function once, inside the class, and never lets it throw', () => {
        const result = addNativeLibLoadContext(MAIN_APPLICATION)

        expect(
            result.match(/private fun describeNativeLibInstall\(\): String/g),
        ).toHaveLength(1)
        expect(result.endsWith('  }\n}\n')).toBe(true)
        for (const field of [
            'installer=',
            'splits=',
            'abis=',
            'pageSize=',
            'extractNativeLibs=',
        ]) {
            expect(result).toContain(field)
        }
        expect(result.match(/runCatching \{/g)).toHaveLength(5)
        expect(result.match(/\.getOrDefault\("unknown"\)/g)).toHaveLength(5)
    })

    it('leaves the import block untouched', () => {
        const result = addNativeLibLoadContext(MAIN_APPLICATION)

        expect(importBlock(result)).toBe(importBlock(MAIN_APPLICATION))
    })

    it('is idempotent across repeated prebuilds', () => {
        const once = addNativeLibLoadContext(MAIN_APPLICATION)
        const twice = addNativeLibLoadContext(once)

        expect(twice).toBe(once)
    })

    it('throws when loadReactNative(this) is missing', () => {
        expect(() =>
            addNativeLibLoadContext(
                MAIN_APPLICATION.replace('    loadReactNative(this)\n', ''),
            ),
        ).toThrow(/could not find loadReactNative\(this\)/)
    })

    it('throws when the class close is missing', () => {
        expect(() =>
            addNativeLibLoadContext('    loadReactNative(this)\n'),
        ).toThrow(/could not find the MainApplication class close/)
    })
})
