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

import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const read = (file: string): string =>
    readFileSync(path.resolve(__dirname, '..', file), 'utf8')

// `import 'x'` with no bindings: the modules the entry loads for effect.
const sideEffectImports = (source: string): string[] =>
    [...source.matchAll(/^import ['"]([^'"]+)['"]/gm)].map(match => match[1])

const TRUNCATE_ON_LAUNCH =
    '@perawallet/benchmarks/src/upgrade-check/truncateOnLaunch'

describe('entry.upgrade-check.js', () => {
    const nativeEntry = read('entry.native.js')
    const checkEntry = read('entry.upgrade-check.js')
    const effects = sideEffectImports(checkEntry)

    it('loads the shipped entry polyfills first, in the same order', () => {
        const polyfills = sideEffectImports(nativeEntry)

        expect(effects.slice(0, polyfills.length)).toEqual(polyfills)
    })

    it('truncates the key-value file right after the polyfills, before any binding import', () => {
        expect(effects).toEqual([
            ...sideEffectImports(nativeEntry),
            TRUNCATE_ON_LAUNCH,
        ])
        expect(checkEntry.indexOf(TRUNCATE_ON_LAUNCH)).toBeLessThan(
            checkEntry.indexOf("from 'expo'"),
        )
        expect(checkEntry.indexOf(TRUNCATE_ON_LAUNCH)).toBeLessThan(
            checkEntry.indexOf("from '@perawallet/benchmarks/"),
        )
    })

    it('takes the check app by deep import so the bench barrel never loads the truncation', () => {
        expect(checkEntry).not.toContain("from '@perawallet/benchmarks'")
        expect(read('../benchmarks/src/index.ts')).not.toContain(
            'upgrade-check',
        )
    })

    it('runs initRuntime before registering the root component', () => {
        expect(checkEntry.indexOf('initRuntime()')).toBeGreaterThan(-1)
        expect(checkEntry.indexOf('initRuntime()')).toBeLessThan(
            checkEntry.indexOf('registerRootComponent(UpgradeCheckApp)'),
        )
    })
})
