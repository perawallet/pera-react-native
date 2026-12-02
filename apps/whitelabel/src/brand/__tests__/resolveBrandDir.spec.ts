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
import path from 'node:path'
import { resolveBrandDir } from '../resolveBrandDir'

const brandsRoot = path.resolve(__dirname, '../../../brands')

describe('resolveBrandDir', () => {
    it('resolves a known brand to its folder', () => {
        expect(resolveBrandDir(brandsRoot, 'default')).toBe(
            path.join(brandsRoot, 'default'),
        )
    })

    it('lists the known brands when the id is unknown', () => {
        expect(() => resolveBrandDir(brandsRoot, 'nope')).toThrow(
            /Unknown BRAND "nope", expected one of .*aurora.*default/,
        )
    })

    it('rejects a path that escapes the brands folder', () => {
        expect(() => resolveBrandDir(brandsRoot, '../default')).toThrow(
            /Unknown BRAND/,
        )
    })
})
