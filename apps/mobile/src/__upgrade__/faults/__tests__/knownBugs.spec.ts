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

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    applyPatches,
    BROKEN_MIGRATION_NAMES,
    BROKEN_MIGRATIONS,
    KNOWN_BUG_NAMES,
    KNOWN_BUGS,
    knownBugPlugin,
    patchCacheKey,
} from '../knownBugs'
import { BOOT_REQUEST_ENV } from '../../bootContract'

const repoRoot = resolve(__dirname, '../../../../../..')

describe('source patches', () => {
    for (const [name, bug] of Object.entries({
        ...KNOWN_BUGS,
        ...BROKEN_MIGRATIONS,
    })) {
        for (const patch of bug.patches) {
            it(`${name}: the anchor in ${patch.file} occurs once`, () => {
                const code = readFileSync(join(repoRoot, patch.file), 'utf8')

                expect(code.split(patch.find)).toHaveLength(2)
                expect(applyPatches(code, patch.file, [patch])).toContain(
                    patch.replace,
                )
            })

            // The fault injection names an await by its line.
            it(`${name}: the patch of ${patch.file} keeps the line count`, () => {
                expect(patch.replace.split('\n')).toHaveLength(
                    patch.find.split('\n').length,
                )
            })
        }
    }
})

describe('patchCacheKey', () => {
    it('differs per patch and is empty without one', () => {
        const keys = [...KNOWN_BUG_NAMES, ...BROKEN_MIGRATION_NAMES].map(
            patchCacheKey,
        )

        expect(patchCacheKey(null)).toBe('')
        expect(new Set([...keys, '']).size).toBe(keys.length + 1)
    })
})

describe('knownBugPlugin', () => {
    let dir: string | undefined

    afterEach(() => {
        vi.unstubAllEnvs()
        if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    })

    // Vitest keeps transformed modules on disk, so without this a patched
    // module would be served to a later clean boot.
    it('adds the active patch to the module cache key', () => {
        dir = mkdtempSync(join(tmpdir(), 'known-bugs-spec-'))
        const request = join(dir, 'request.json')
        writeFileSync(request, JSON.stringify({ patch: 'drop-key-record' }))
        vi.stubEnv(BOOT_REQUEST_ENV, request)
        const defineCacheKeyGenerator = vi.fn()

        const plugin = knownBugPlugin(repoRoot) as unknown as {
            configureVitest: (context: {
                defineCacheKeyGenerator: typeof defineCacheKeyGenerator
            }) => void
        }
        plugin.configureVitest({ defineCacheKeyGenerator })

        const [generate] = defineCacheKeyGenerator.mock.calls[0]
        expect(generate()).toBe(patchCacheKey('drop-key-record'))
    })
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
