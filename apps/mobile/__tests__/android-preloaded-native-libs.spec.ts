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

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dependencies } from '../package.json'
import { PRELOADED_NATIVE_LIBS } from '../plugins/withAndroidNativeLibPreload'

const nitroAndroidDir = (name: string): string =>
    resolve(__dirname, '../node_modules', name, 'nitrogen/generated/android')

const loadedNames = (name: string): string[] => {
    const kotlin = resolve(nitroAndroidDir(name), 'kotlin')
    return readdirSync(kotlin, { recursive: true, encoding: 'utf8' })
        .filter(file => file.endsWith('.kt'))
        .flatMap(file => [
            ...readFileSync(resolve(kotlin, file), 'utf8').matchAll(
                /System\.loadLibrary\("([^"]+)"\)/g,
            ),
        ])
        .map(([, library]) => library)
}

describe('preloaded Android native libraries', () => {
    it.each(Object.entries(PRELOADED_NATIVE_LIBS))(
        '%s loads "%s"',
        (name, library) => {
            expect(loadedNames(name)).toEqual([library])
        },
    )

    it('covers every Nitro dependency of the app', () => {
        const nitro = Object.keys(dependencies).filter(name =>
            existsSync(nitroAndroidDir(name)),
        )

        expect(Object.keys(PRELOADED_NATIVE_LIBS).sort()).toEqual(nitro.sort())
    })
})
