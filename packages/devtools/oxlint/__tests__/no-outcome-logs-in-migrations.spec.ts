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
import { RuleTester } from 'oxlint/plugins-dev'
import { noOutcomeLogsInMigrations } from '../rules/no-outcome-logs-in-migrations.js'
import { overridesWith, readOxlintConfig } from './helpers.js'

RuleTester.describe = describe
RuleTester.it = it
RuleTester.itOnly = it.only

const RULE = 'pera/no-outcome-logs-in-migrations'
const STORE_MIGRATE = [{ scope: 'store-migrate' }]

const outcomeLog = (method: string) => ({
    messageId: 'outcomeLog',
    data: { method },
})

new RuleTester({
    languageOptions: { sourceType: 'module', parserOptions: { lang: 'ts' } },
}).run(RULE, noOutcomeLogsInMigrations, {
    valid: [
        { code: "logger.debug('[Migration] read', { count })" },
        { code: "logger.error('[Migration] failed', { error })" },
        { code: "logger.critical('[Migration] failed', { error })" },
        { code: "utils.log?.warn('not the logger')" },
        { code: "console.warn('not the logger')" },
        { code: "logger[level]('computed method')" },
        {
            name: 'store-migrate leaves a warn outside migrate alone',
            code: `
                const note = () => logger.warn('elsewhere')
                export const store = guardedPersist('s', {
                    version: 2,
                    migrate: state => state,
                })`,
            options: STORE_MIGRATE,
        },
        {
            name: 'store-migrate ignores a migrate that is not a guardedPersist option',
            code: `
                const other = createStore({ migrate: () => logger.warn('x') })`,
            options: STORE_MIGRATE,
        },
        {
            name: 'store-migrate allows debug inside migrate',
            code: `
                export const store = guardedPersist('s', {
                    migrate: state => { logger.debug('moved'); return state },
                })`,
            options: STORE_MIGRATE,
        },
    ],
    invalid: [
        {
            code: "logger.info('[Migration] done', { count })",
            errors: [outcomeLog('info')],
        },
        {
            code: "if (skipped) { logger.warn('[Migration] skipped') }",
            errors: [outcomeLog('warn')],
        },
        {
            name: 'an optional-chained call is matched',
            code: "logger?.warn('[Migration] skipped')",
            errors: [outcomeLog('warn')],
        },
        {
            name: 'store-migrate flags a warn in an inline migrate',
            code: `
                export const store = guardedPersist('s', {
                    version: 2,
                    migrate: (state, version) => {
                        logger.warn('dropped a field', { version })
                        return state
                    },
                })`,
            options: STORE_MIGRATE,
            errors: [outcomeLog('warn')],
        },
        {
            name: 'store-migrate flags a warn in a method-shorthand migrate',
            code: `
                export const store = guardedPersist('s', {
                    migrate(state) {
                        logger.info('moved')
                        return state
                    },
                })`,
            options: STORE_MIGRATE,
            errors: [outcomeLog('info')],
        },
        {
            name: 'store-migrate follows migrate to a same-file function',
            code: `
                const migrateX = (state: unknown) => {
                    logger.warn('dropped a field')
                    return state
                }
                export const store = guardedPersist('s', { migrate: migrateX })`,
            options: STORE_MIGRATE,
            errors: [outcomeLog('warn')],
        },
        {
            name: 'store-migrate follows a shorthand migrate to a function declaration',
            code: `
                function migrate(state: unknown) {
                    return [1].map(() => logger.warn('nested'))
                }
                export const store = guardedPersist('s', { migrate })`,
            options: STORE_MIGRATE,
            errors: [outcomeLog('warn')],
        },
    ],
})

describe(RULE, () => {
    it('applies the store-migrate scope to every source file, ahead of the file-scope override that wins for migration code', () => {
        const overrides = overridesWith(
            readOxlintConfig('.oxlintrc.json'),
            RULE,
        )

        expect(overrides[0].files).toEqual([
            'apps/*/src/**',
            'packages/*/src/**',
            'extensions/*/src/**',
        ])
        expect(overrides[0].rules[RULE]).toEqual([
            'error',
            { scope: 'store-migrate' },
        ])
        expect(overrides[0].excludeFiles).toEqual(
            expect.arrayContaining([
                '**/__tests__/**',
                '**/*.spec.{ts,tsx}',
                'packages/shared/src/migration/**',
            ]),
        )
    })

    it('applies file scope to the migration code the design doc lists', () => {
        const [, fileScope] = overridesWith(
            readOxlintConfig('.oxlintrc.json'),
            RULE,
        )

        expect(fileScope.rules[RULE]).toBe('error')
        expect(fileScope.files).toEqual([
            'packages/database/src/migrations/**',
            'packages/database/src/migrator.ts',
            'packages/migrate/src/**',
            'packages/chain-algorand/src/backup/migrate/**',
            'extensions/platform-react-native/src/services/migration.ts',
            'extensions/provider/src/keystore/migrations/**',
            'extensions/provider/src/keystore/withPeraKeystorePreflight.ts',
            'extensions/provider/src/keystore/withPeraKeystoreRepairs.ts',
            'extensions/provider/src/keystore/repairQuantumMaterial.ts',
            'extensions/provider/src/keystore/passkeyCredentials/**',
            'extensions/provider/src/keystore/resealLegacyMaterial.web.ts',
            'packages/shared/src/utils/guarded-persist-core.ts',
            '**/*.migration.ts',
        ])
        expect(fileScope.excludeFiles).toContain('**/__fixtures__/**')
    })

    it('covers mobile migration files with their own override', () => {
        const mobile = overridesWith(
            readOxlintConfig('apps/mobile/.oxlintrc.json'),
            RULE,
        )

        expect(mobile.map(o => [o.files, o.rules[RULE]])).toEqual([
            [['src/**'], ['error', { scope: 'store-migrate' }]],
            [['src/**/*.migration.ts'], 'error'],
        ])
    })
})
