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
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyPatches, KNOWN_BUGS } from '../knownBugs'

const repoRoot = resolve(__dirname, '../../../../../..')

describe('KNOWN_BUGS', () => {
    for (const [name, bug] of Object.entries(KNOWN_BUGS)) {
        for (const patch of bug.patches) {
            it(`${name}: the anchor in ${patch.file} occurs once`, () => {
                const code = readFileSync(join(repoRoot, patch.file), 'utf8')

                expect(code.split(patch.find)).toHaveLength(2)
                expect(applyPatches(code, patch.file, [patch])).toContain(
                    patch.replace,
                )
            })
        }
    }
})

describe('applyPatches', () => {
    const patch = { file: 'a.ts', find: 'x', replace: 'y' }

    it('replaces the anchor and ignores other files', () => {
        expect(applyPatches('a x b', 'a.ts', [patch])).toBe('a y b')
        expect(applyPatches('a x b', 'b.ts', [patch])).toBe('a x b')
    })

    it('throws on a missing or repeated anchor', () => {
        expect(() => applyPatches('a b', 'a.ts', [patch])).toThrow()
        expect(() => applyPatches('x x', 'a.ts', [patch])).toThrow()
    })
})
