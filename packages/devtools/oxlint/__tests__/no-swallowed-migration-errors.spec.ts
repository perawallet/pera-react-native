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

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RuleTester } from 'oxlint/plugins-dev'
import {
    isMigrationSource,
    MIGRATION_LINT_LOCKED_FILES,
    MIGRATION_LINT_PATHS,
    noSwallowedMigrationErrors,
} from '../rules/no-swallowed-migration-errors.js'
import { overridesWith, readOxlintConfig } from './helpers.js'

RuleTester.describe = describe
RuleTester.it = it

const RULE = 'pera/no-swallowed-migration-errors'
const REPO_ROOT = join(__dirname, '../../../..')
const IN_SCOPE = '/repo/packages/migrate/src/migrate/step.ts'

const tester = new RuleTester({
    languageOptions: { sourceType: 'module', parserOptions: { lang: 'ts' } },
})

const swallow = (filename: string) => ({
    code: 'try { run() } catch { return null }',
    filename,
})

tester.run(RULE, noSwallowedMigrationErrors, {
    valid: [
        { code: 'try { run() } catch (e) { throw e }', filename: IN_SCOPE },
        {
            code: "try { run() } catch { return readFailed('corrupt') }",
            filename: IN_SCOPE,
        },
        {
            code: "try { run() } catch { return { status: 'failed', reason: 'unknown' } }",
            filename: IN_SCOPE,
        },
        {
            code: "try { run() } catch { report({ outcome: 'deferred', reason: 'unknown' }) }",
            filename: IN_SCOPE,
        },
        {
            code: "try { run() } catch { return { outcome: 'failed' } }",
            filename: IN_SCOPE,
        },
        {
            code: 'try { run() } catch { // allow-swallow: reporting never changes the outcome\n}',
            filename: IN_SCOPE,
        },
        {
            code: 'try { run() } catch { return null } // allow-swallow: an optional probe',
            filename: IN_SCOPE,
        },
        {
            code: "load().catch(() => readFailed('unknown'))",
            filename: IN_SCOPE,
        },
        {
            code: "load().catch(e => { throw new Error('x', { cause: e }) })",
            filename: IN_SCOPE,
        },
        { code: 'const a = readThing() ?? fallback', filename: IN_SCOPE },
        {
            code: 'const a = readThing() ?? other ?? fallback',
            filename: IN_SCOPE,
        },
        { code: 'const a = map.get(k) ?? []', filename: IN_SCOPE },
        { code: 'const a = parseThing() ?? []', filename: IN_SCOPE },
        { code: 'const a = readThing() ?? [1]', filename: IN_SCOPE },
        swallow('/repo/packages/accounts/src/x.ts'),
        {
            code: 'const a = readThing() ?? []',
            filename: '/repo/packages/accounts/src/x.ts',
        },
        {
            code: 'load().catch(() => null)',
            filename: '/repo/packages/accounts/src/x.ts',
        },
        swallow('/repo/packages/migrate/src/__tests__/x.spec.ts'),
        swallow('/repo/packages/migrate/src/__fixtures__/x.ts'),
        swallow('/repo/packages/migrate/src/step.test.ts'),
        swallow(
            '/repo/extensions/provider/src/keystore/migrations/repairs/0001-normalize-canary13-records.ts',
        ),
        {
            code: `
                const unrelated = () => { try { run() } catch { return null } }
                guardedPersist(creator, { name: 'x', migrate: s => s })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
        },
    ],
    invalid: [
        {
            code: 'try { run() } catch {}',
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        { ...swallow(IN_SCOPE), errors: [{ messageId: 'swallowedCatch' }] },
        {
            code: "try { run() } catch (e) { logger.warn('x') }",
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: "try { run() } catch { const later = () => { throw new Error('x') } }",
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: 'load().catch(() => null)',
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: 'load().catch(() => {})',
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: 'const a = (await readSnapshot()) ?? []',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'const a = readPrimary() ?? readFallback() ?? []',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'const a = (await readPrimary()) || (await loadFallback()) || {}',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'const a = loadX() || {}',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'const a = getItem(k) ?? null',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'const a = store.read()! ?? []',
            filename: IN_SCOPE,
            errors: [{ messageId: 'readDefault' }],
        },
        {
            code: 'try { run() } catch { return null }\n// allow-swallow: the marker belongs on the catch line',
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: '// allow-swallow: on the line above\ntry { run() } catch {\n    return null\n}',
            filename: IN_SCOPE,
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: 'try { run() } catch { return null } // allow-swallow:',
            filename: IN_SCOPE,
            errors: [{ messageId: 'missingReason' }],
        },
        {
            code: 'try { run() } catch { return null } // allow-swallow: 42',
            filename: IN_SCOPE,
            errors: [{ messageId: 'missingReason' }],
        },
        {
            code: 'try {\n    run()\n} catch {\n    // allow-swallow:\n}',
            filename: IN_SCOPE,
            errors: [{ messageId: 'missingReason' }],
        },
        {
            code: 'const a = readThing() ?? [] // allow-swallow:',
            filename: IN_SCOPE,
            errors: [{ messageId: 'missingReason' }],
        },
        {
            ...swallow(
                '/repo/packages/accounts/src/stores/useX.v2.migration.ts',
            ),
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: `
                guardedPersist(creator, {
                    name: 'x',
                    migrate: state => {
                        try { return convert(state) } catch { return null }
                    },
                })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: `
                const migrateX = state => {
                    try { return convert(state) } catch { return null }
                }
                guardedPersist(creator, { name: 'x', migrate: migrateX })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: `
                function migrateX(state) {
                    try { return convert(state) } catch { return null }
                }
                guardedPersist(creator, {
                    name: 'x',
                    migrate: (state, version) => migrateX(state),
                })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
            errors: [{ messageId: 'swallowedCatch' }],
        },
        {
            code: `
                function other() {
                    try { run() } catch { return null }
                }
                guardedPersist(creator, {
                    name: 'x',
                    migrate(state) {
                        try { return convert(state) } catch { return null }
                    },
                })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
            errors: [{ messageId: 'swallowedCatch', line: 8 }],
        },
        {
            code: `
                function migrateX(state) {
                    try { return convert(state) } catch { return null }
                }
                function wrapper() {
                    function migrateX(state) { return state }
                    return migrateX
                }
                guardedPersist(creator, { name: 'x', migrate: migrateX })
            `,
            filename: '/repo/packages/accounts/src/store.ts',
            errors: [{ messageId: 'swallowedCatch', line: 3 }],
        },
    ],
})

describe('isMigrationSource', () => {
    it.each([
        ['/repo/packages/migrate/src/migrate/runMigration.ts', true],
        ['/repo/packages/database/src/migrator.ts', true],
        ['/repo/packages/database/src/migrations/index.ts', true],
        ['/repo/extensions/provider/src/keystore/migrations/sealing.ts', true],
        [
            '/repo/extensions/provider/src/keystore/passkeyCredentials/a.ts',
            true,
        ],
        ['/repo/packages/accounts/src/stores/useX.v3.migration.ts', true],
        ['/repo/packages/accounts/src/store/accounts-store.migration.ts', true],
        ['packages/shared/src/utils/guarded-persist-core.ts', true],
        ['C:\\repo\\packages\\migrate\\src\\migrate\\runMigration.ts', true],
        ['/repo/packages/migrate/src/__tests__/runMigration.spec.ts', false],
        ['/repo/packages/migrate/src/__fixtures__/blob.ts', false],
        ['/repo/packages/migrate/src/legacyFixture.ts', false],
        ['/repo/packages/migrate/src/a.spec.ts', false],
        ['/repo/packages/migrate/src/a.test.tsx', false],
        ['/repo/packages/accounts/src/useAccounts.ts', false],
        ['/repo/packages/database/src/schema.ts', false],
        ['/repo/other-packages/migrate/src/a.ts', false],
        ['/repo/packages/shared/src/utils/guarded-persist.ts', false],
        [
            '/repo/extensions/provider/src/keystore/migrations/repairs/0009-readopt-stranded-records.ts',
            false,
        ],
    ])('%s -> %s', (filename, expected) => {
        expect(isMigrationSource(filename)).toBe(expected)
    })
})

describe(RULE, () => {
    it('is enabled as an error for source in the root config, tests excluded', () => {
        const root = readOxlintConfig('.oxlintrc.json')

        const overrides = overridesWith(root, RULE)

        expect(overrides).toHaveLength(1)
        expect(overrides[0].rules[RULE]).toBe('error')
        expect(overrides[0].files).toEqual([
            'apps/*/src/**',
            'packages/*/src/**',
            'extensions/*/src/**',
        ])
        expect(overrides[0].excludeFiles).toEqual(
            expect.arrayContaining([
                '**/__tests__/**',
                '**/*.spec.{ts,tsx}',
                '**/*.test.{ts,tsx}',
            ]),
        )
    })

    it('is enabled as an error for source in the mobile config', () => {
        const mobile = readOxlintConfig('apps/mobile/.oxlintrc.json')

        const overrides = overridesWith(mobile, RULE)

        expect(overrides).toHaveLength(1)
        expect(overrides[0].files).toEqual(['src/**'])
        expect(overrides[0].rules[RULE]).toBe('error')
    })

    it('lists only paths that exist', () => {
        const missing = [
            ...MIGRATION_LINT_PATHS,
            ...MIGRATION_LINT_LOCKED_FILES,
        ].filter(entry => !existsSync(join(REPO_ROOT, entry)))

        expect(missing).toEqual([])
    })

    it('leaves out only files whose step is locked in migrations.lock', () => {
        const lock = readFileSync(join(REPO_ROOT, 'migrations.lock'), 'utf8')

        const unlocked = MIGRATION_LINT_LOCKED_FILES.filter(entry => {
            const match =
                /migrations\/(preflight|repairs)\/(\d{4})-[^/]+\.ts$/.exec(
                    entry,
                )
            if (match === null) return true
            const line = `keystore keystore-${match[1]}/${Number(match[2])} `
            return !lock.split('\n').some(row => row.startsWith(line))
        })

        expect(unlocked).toEqual([])
    })
})
