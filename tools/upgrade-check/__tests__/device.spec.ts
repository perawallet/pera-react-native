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
import { buildAppConfig } from '../../../apps/mobile/app.config.builder.js'
import {
    CHECK_APP_IDS,
    UpgradeCheckDeviceError,
    buildSteps,
    pickDevice,
} from '../device.js'

describe('CHECK_APP_IDS', () => {
    it('are the ids the bench variant installs under', () => {
        const bench = buildAppConfig({
            BENCH: '1',
            APP_ENV: 'development',
        }) as {
            ios: { bundleIdentifier: string }
            android: { package: string }
        }

        expect(CHECK_APP_IDS.ios).toBe(bench.ios.bundleIdentifier)
        expect(CHECK_APP_IDS.android).toBe(bench.android.package)
    })
})

describe('buildSteps', () => {
    it.each(['ios', 'android'] as const)(
        'builds the %s bench variant with the check entry on every step',
        platform => {
            const steps = buildSteps(platform, 'device-1')

            expect(steps.length).toBeGreaterThan(1)
            for (const step of steps) {
                expect(step.env).toMatchObject({
                    BENCH: '1',
                    UPGRADE_CHECK: '1',
                    APP_ENV: 'development',
                })
            }
        },
    )

    it('installs a Release build on the simulator the run picked', () => {
        const install = buildSteps('ios', 'UDID-1').at(-1)

        expect(install?.args).toEqual(
            expect.arrayContaining([
                'run:ios',
                '--configuration',
                'Release',
                '--device',
                'UDID-1',
            ]),
        )
    })

    it('installs the Android release on the emulator the run picked', () => {
        const install = buildSteps('android', 'emulator-5554').at(-1)

        expect(install).toMatchObject({
            command: './gradlew',
            args: [':app:installRelease'],
            env: { ANDROID_SERIAL: 'emulator-5554' },
        })
        expect(install?.cwd.endsWith('apps/mobile/android')).toBe(true)
    })
})

describe('pickDevice', () => {
    it('takes the only device', () => {
        expect(pickDevice(['emulator-5554'])).toBe('emulator-5554')
    })

    it('takes the requested one among several', () => {
        expect(pickDevice(['a', 'b'], 'b')).toBe('b')
    })

    it('names the choices when several are booted and none was requested', () => {
        expect(() => pickDevice(['a', 'b'])).toThrow(/a, b.*--device/)
        expect(() => pickDevice(['a', 'b'])).toThrow(UpgradeCheckDeviceError)
    })

    it('refuses when none is booted', () => {
        expect(() => pickDevice([])).toThrow(/No booted/)
    })

    it('refuses a requested device that is not listed', () => {
        expect(() => pickDevice(['a'], 'z')).toThrow(/z is not a booted device/)
    })
})
