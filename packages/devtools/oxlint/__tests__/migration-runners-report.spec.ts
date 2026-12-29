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
import { migrationRunnersReport } from '../rules/migration-runners-report.js'
import { overridesWith, readOxlintConfig } from './helpers.js'

RuleTester.describe = describe
RuleTester.it = it
RuleTester.itOnly = it.only

const RULE = 'pera/migration-runners-report'
const runner = (...runners: string[]) => [{ runners }]
const IMPORT = "import { reportMigrationOutcome } from '@perawallet/shared'\n"
const exitUnreported = { messageId: 'exitUnreported', data: { runner: 'run' } }

new RuleTester({
    languageOptions: { sourceType: 'module', parserOptions: { lang: 'ts' } },
}).run(RULE, migrationRunnersReport, {
    valid: [
        {
            name: 'a reporter in finally covers every exit',
            code: `${IMPORT}
                export const run = async () => {
                    try {
                        if (a) return 1
                        await work()
                        return 2
                    } finally {
                        reportMigrationOutcome(event)
                    }
                }`,
            options: runner('run'),
        },
        {
            name: 'a reporter before the exit, on a nested path',
            code: `${IMPORT}
                export async function run() {
                    if (a) {
                        reportMigrationOutcome(event)
                        return 1
                    }
                    reportMigrationOutcome(other)
                    return 2
                }`,
            options: runner('run'),
        },
        {
            name: 'a same-file helper that reports, called before the exit and as the return',
            code: `${IMPORT}
                const report = (e) => { try { reportMigrationOutcome(e) } catch {} }
                const reportMany = (es) => { for (const e of es) report(e) }
                export const run = async () => {
                    if (a) {
                        reportMany(es)
                        throw new Error('x')
                    }
                    const result = report(event)
                    return result
                }`,
            options: runner('run'),
        },
        {
            name: 'return await of a reporting runner',
            code: `${IMPORT}
                const inner = async () => { reportMigrationOutcome(event) }
                export const run = async () => {
                    return await inner()
                }`,
            options: runner('run'),
        },
        {
            name: 'a throw caught by its own try is no exit',
            code: `${IMPORT}
                export const run = async () => {
                    try {
                        throw new Error('x')
                    } catch {}
                    reportMigrationOutcome(event)
                    return 1
                }`,
            options: runner('run'),
        },
        {
            name: 'a return in a nested callback belongs to the callback',
            code: `${IMPORT}
                export const run = async () => {
                    reportMigrationOutcome(event)
                    items.forEach(item => { if (item) return })
                }`,
            options: runner('run'),
        },
        {
            name: 'if and else that both report cover the exit after them',
            code: `${IMPORT}
                export const run = (a) => {
                    if (a) { reportMigrationOutcome(x) } else { reportMigrationOutcome(y) }
                    return 1
                }`,
            options: runner('run'),
        },
        {
            name: 'a try whose block and handler both report',
            code: `${IMPORT}
                export const run = () => {
                    try { reportMigrationOutcome(x) } catch { reportMigrationOutcome(y) }
                    return 1
                }`,
            options: runner('run'),
        },
        {
            name: 'a switch case that reports before it returns',
            code: `${IMPORT}
                export const run = (a) => {
                    switch (a) {
                        case 1:
                            reportMigrationOutcome(x)
                            return 1
                    }
                    reportMigrationOutcome(y)
                }`,
            options: runner('run'),
        },
        {
            name: 'an expression-bodied runner that returns the reporter call',
            code: `${IMPORT}
                export const run = () => reportMigrationOutcome(event)`,
            options: runner('run'),
        },
        {
            name: 'an implicit end after a reporter statement',
            code: `${IMPORT}
                export const run = () => { reportMigrationOutcome(event) }`,
            options: runner('run'),
        },
        {
            name: 'no reporter call at all, with no runner registered',
            code: 'export const migrate = () => 1',
        },
    ],
    invalid: [
        {
            name: 'a direct call outside a registered runner',
            code: `${IMPORT}export const migrate = () => { reportMigrationOutcome(event) }`,
            errors: [{ messageId: 'outsideRunner' }],
        },
        {
            name: 'a call through an import alias',
            code: `import { reportMigrationOutcome as emit } from '@perawallet/shared'
                export const migrate = () => { emit(event) }`,
            errors: [{ messageId: 'outsideRunner' }],
        },
        {
            name: 'a registered name with no module-scope function',
            code: `${IMPORT}
                export const other = () => { reportMigrationOutcome(event) }`,
            options: runner('run'),
            errors: [{ messageId: 'runnerMissing', data: { runner: 'run' } }],
        },
        {
            name: 'an if without else that reports does not cover the next return',
            code: `${IMPORT}
                export const run = (a) => {
                    if (a) { reportMigrationOutcome(event) }
                    return 1
                }`,
            options: runner('run'),
            errors: [exitUnreported],
        },
        {
            name: 'a reporter only inside a loop',
            code: `${IMPORT}
                export const run = (items) => {
                    for (const item of items) { reportMigrationOutcome(item) }
                    return 1
                }`,
            options: runner('run'),
            errors: [exitUnreported],
        },
        {
            name: 'an implicit end that reports nothing',
            code: `${IMPORT}
                export const run = async () => {
                    if (a) { reportMigrationOutcome(event); return 1 }
                    await work()
                }`,
            options: runner('run'),
            errors: [exitUnreported],
        },
        {
            name: 'an empty runner body',
            code: `${IMPORT}
                export function run() {}`,
            options: runner('run'),
            errors: [exitUnreported],
        },
        {
            name: 'a throw in a catch with no reporter',
            code: `${IMPORT}
                export const run = async () => {
                    try {
                        reportMigrationOutcome(event)
                    } catch (error) {
                        throw error
                    }
                    return 1
                }`,
            options: runner('run'),
            errors: [exitUnreported, exitUnreported],
        },
        {
            name: 'an exit before the reporter, and one after it',
            code: `${IMPORT}
                export const run = (marker) => {
                    if (marker) return 1
                    reportMigrationOutcome(event)
                    return 2
                }`,
            options: runner('run'),
            errors: [exitUnreported],
        },
        {
            name: 'an expression-bodied runner that reports nothing',
            code: `${IMPORT}
                const helper = () => reportMigrationOutcome(event)
                export const run = () => 1`,
            options: runner('run'),
            errors: [exitUnreported],
        },
    ],
})

describe(RULE, () => {
    const overrides = overridesWith(readOxlintConfig('.oxlintrc.json'), RULE)

    it('turns the outside-runner check on for every source file but the kit and tests', () => {
        const [broad] = overrides

        expect(broad.rules[RULE]).toBe('error')
        expect(broad.files).toEqual([
            'apps/*/src/**',
            'packages/*/src/**',
            'extensions/*/src/**',
        ])
        expect(broad.excludeFiles).toEqual(
            expect.arrayContaining([
                '**/__tests__/**',
                '**/*.spec.{ts,tsx}',
                'packages/shared/src/migration/**',
            ]),
        )
    })

    it('registers each runner file with a non-empty runner list, after the broad override', () => {
        const registered = overrides.slice(1)

        expect(
            registered.map(o => [o.files, (o.rules[RULE] as unknown[])[1]]),
        ).toEqual([
            [
                ['packages/migrate/src/migrate/runMigration.ts'],
                { runners: ['runMigration', 'runMigrationWithLegacyData'] },
            ],
            [
                ['packages/migrate/src/migrate/wipeMigratedLegacyData.ts'],
                { runners: ['wipeMigratedLegacyData'] },
            ],
            [
                [
                    'packages/migrate/src/migrate/reportLegacyImportGateDecision.ts',
                ],
                { runners: ['reportLegacyImportGateDecision'] },
            ],
            [
                ['extensions/provider/src/singleton.ts'],
                { runners: ['assertMasterKeyReadable'] },
            ],
            [
                [
                    'extensions/platform-react-native/src/services/key-value-file-integrity.ts',
                ],
                { runners: ['reportKeyValueFileIntegrity'] },
            ],
            [
                ['extensions/provider/src/keystore/keystoreFiles.ts'],
                { runners: ['reportDamagedKeystoreFile'] },
            ],
            [
                [
                    'extensions/provider/src/keystore/withPeraKeystorePreflight.ts',
                ],
                { runners: ['reportRun'] },
            ],
            [
                [
                    'extensions/provider/src/keystore/migrations/reportedLedger.ts',
                ],
                { runners: ['reportLedgerWriteFailed'] },
            ],
            [
                ['packages/accounts/src/reconcile/reconcileAccountsAndKeys.ts'],
                { runners: ['report'] },
            ],
            [
                ['packages/accounts/src/store/hydrateAccountChainStates.ts'],
                { runners: ['reportSettleAuthoritiesFailed'] },
            ],
            [
                ['packages/database/src/database.ts'],
                { runners: ['reportDatabaseOutcome'] },
            ],
            [
                ['packages/card/src/session/settleLegacyCardSession.ts'],
                { runners: ['reportSettleNetwork'] },
            ],
        ])
    })

    it('covers mobile sources with their own override', () => {
        const mobile = overridesWith(
            readOxlintConfig('apps/mobile/.oxlintrc.json'),
            RULE,
        )

        expect(mobile.map(o => [o.files, o.rules[RULE]])).toEqual([
            [['src/**'], 'error'],
        ])
    })
})
