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
import {
    addNativeLibPreload,
    PRELOADED_NATIVE_LIBS,
} from '../withAndroidNativeLibPreload'

// Mirrors the MainApplication.kt in the Expo 58 template.
const MAIN_APPLICATION = `package com.algorand.android

import android.app.Application
import android.content.res.Configuration

import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactPackage
import com.facebook.react.ReactHost
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint

import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        }
    )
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

const positionOf = (source: string, text: string): number => {
    const position = source.indexOf(text)
    expect(position, `missing "${text}"`).not.toBe(-1)
    return position
}

describe('addNativeLibPreload', () => {
    it('starts the thread after React Native is loaded and before the lifecycle dispatcher', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        const start = positionOf(result, 'nativeLibPreload.start()')
        expect(start).toBeGreaterThan(
            positionOf(result, 'loadReactNative(this)'),
        )
        expect(start).toBeLessThan(
            positionOf(
                result,
                'ApplicationLifecycleDispatcher.onApplicationCreate(this)',
            ),
        )
    })

    it('makes the React host wait for the thread before building the package list', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        expect(result).toContain(
            'override val reactHost: ReactHost by lazy {\n    nativeLibPreload.join()\n',
        )
        expect(positionOf(result, 'nativeLibPreload.join()')).toBeLessThan(
            positionOf(result, 'PackageList(this)'),
        )
    })

    it('declares an unstarted named thread above the React host', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        expect(
            positionOf(
                result,
                'private val nativeLibPreload: Thread = kotlin.concurrent.thread(start = false, name = "NativeLibPreload") {',
            ),
        ).toBeLessThan(positionOf(result, 'override val reactHost'))
    })

    it('loads every library, in the listed order', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        const names = Object.values(PRELOADED_NATIVE_LIBS)
            .map(name => `"${name}"`)
            .join(', ')
        expect(result).toContain(`for (name in listOf(${names})) {`)
        expect(result.match(/System\.loadLibrary\(name\)/g)).toHaveLength(1)
    })

    it('loads nothing unless the process is in the foreground', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        const check = positionOf(
            result,
            'android.app.ActivityManager.getMyMemoryState(process)',
        )
        const bail = positionOf(result, 'return@thread')
        expect(result).toContain(
            'process.importance != android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND',
        )
        expect(check).toBeLessThan(bail)
        expect(bail).toBeLessThan(positionOf(result, 'System.loadLibrary'))
    })

    it('catches anything a load or the foreground check throws', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        expect(result).toMatch(
            /try \{\s*System\.loadLibrary\(name\)\s*\} catch \(e: Throwable\) \{\s*android\.util\.Log\.w\("NativeLibPreload", .*\$name/,
        )
        expect(result.match(/catch \(e: Throwable\)/g)).toHaveLength(2)
        expect(positionOf(result, 'try {\n      val process')).toBeLessThan(
            positionOf(result, 'getMyMemoryState'),
        )
        expect(result.match(/android\.util\.Log\.i\(/g)).toHaveLength(1)
    })

    it('rethrows anything but a link error before the package list is built', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        expect(result).toContain(
            'private var nativeLibPreloadError: Throwable? = null',
        )
        expect(result).toMatch(
            /Log\.w\(.*\$name.*\n\s*if \(e !is UnsatisfiedLinkError && nativeLibPreloadError == null\) \{\s*nativeLibPreloadError = e\s*\}/,
        )
        expect(result).toContain(
            'nativeLibPreload.join()\n    nativeLibPreloadError?.let { throw it }\n',
        )
        expect(positionOf(result, 'throw it')).toBeLessThan(
            positionOf(result, 'PackageList(this)'),
        )
    })

    it('leaves the import block untouched', () => {
        const result = addNativeLibPreload(MAIN_APPLICATION)

        expect(importBlock(result)).toBe(importBlock(MAIN_APPLICATION))
    })

    it('is idempotent across repeated prebuilds', () => {
        const once = addNativeLibPreload(MAIN_APPLICATION)
        const twice = addNativeLibPreload(once)

        expect(twice).toBe(once)
    })

    it.each([
        [
            'after',
            (source: string) =>
                addNativeLibPreload(addNativeLibLoadContext(source)),
        ],
        [
            'before',
            (source: string) =>
                addNativeLibLoadContext(addNativeLibPreload(source)),
        ],
    ])(
        'keeps the load wrapped when it runs %s the load context plugin',
        (_, patch) => {
            const result = patch(MAIN_APPLICATION)

            expect(result.match(/loadReactNative\(this\)/g)).toHaveLength(1)
            expect(result).toContain(
                '    try {\n      loadReactNative(this)\n    } catch (e: UnsatisfiedLinkError) {',
            )
            expect(
                positionOf(result, 'nativeLibPreload.start()'),
            ).toBeGreaterThan(
                positionOf(result, 'catch (e: UnsatisfiedLinkError)'),
            )
        },
    )

    it.each([
        'override val reactHost: ReactHost by lazy {',
        'ApplicationLifecycleDispatcher.onApplicationCreate(this)',
        'loadReactNative(this)',
    ])('throws when the "%s" line is missing', anchor => {
        expect(() =>
            addNativeLibPreload(MAIN_APPLICATION.replace(`${anchor}\n`, '\n')),
        ).toThrow(
            `[withAndroidNativeLibPreload] could not find ${anchor} in MainApplication`,
        )
    })

    it('throws when React Native would load after the thread starts', () => {
        const load = '    loadReactNative(this)\n'
        const dispatch =
            '    ApplicationLifecycleDispatcher.onApplicationCreate(this)\n'
        const swapped = MAIN_APPLICATION.replace(
            load + dispatch,
            dispatch + load,
        )

        expect(swapped).not.toBe(MAIN_APPLICATION)
        expect(() => addNativeLibPreload(swapped)).toThrow(
            '[withAndroidNativeLibPreload] loadReactNative(this) must come before the lifecycle dispatcher in MainApplication',
        )
    })
})
