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

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The repo runs no Android unit tests, so this reads the file Gradle compiles.
const source = readFileSync(
    resolve(
        __dirname,
        '../node_modules/@react-native-firebase/messaging/android/src/main/java/io/invertase/firebase/messaging/ReactNativeFirebaseMessagingReceiver.java',
    ),
    'utf8',
).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')

const firebaseConfig: Record<string, unknown> = JSON.parse(
    readFileSync(resolve(__dirname, '../firebase.json'), 'utf8'),
)['react-native']

const guard =
    /if \(!ReactNativeFirebaseJSON\.getSharedInstance\(\)\s*\.getBooleanValue\(HEADLESS_TASK_ENABLED_JSON_KEY, true\)\) \{[^{}]*\breturn;\s*\}/

const positionOf = (code: string): number => {
    const position = source.indexOf(code)
    expect(
        position,
        `ReactNativeFirebaseMessagingReceiver.java has no "${code}"`,
    ).not.toBe(-1)
    return position
}

const guardPosition = (): number => {
    const position = source.search(guard)
    expect(
        position,
        'ReactNativeFirebaseMessagingReceiver.java has no headless task guard',
    ).not.toBe(-1)
    return position
}

describe('Android background push', () => {
    it('turns the headless task off in firebase.json', () => {
        const key = source.match(
            /HEADLESS_TASK_ENABLED_JSON_KEY =\s*"([^"]+)";/,
        )?.[1]

        expect(key).toBeDefined()
        expect(firebaseConfig[key as string]).toBe(false)
    })

    it('returns before the only place that starts the headless service', () => {
        expect(source.match(/\bstartService\(/g)).toHaveLength(1)
        expect(guardPosition()).toBeLessThan(positionOf('startService('))
    })

    it.each(['notifications.putReplacing(', 'storeFirebaseMessage('])(
        'runs %s first, so a tap still finds its payload',
        call => {
            expect(positionOf(call)).toBeLessThan(guardPosition())
        },
    )

    it.each(['SharedUtils.isAppInForeground(', 'emitter.sendEvent('])(
        'runs %s first, so foreground messages ignore the switch',
        call => {
            expect(positionOf(call)).toBeLessThan(guardPosition())
        },
    )
})
