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

import { sql } from 'drizzle-orm'
import {
    deleteDatabase,
    getDatabase,
    initializeDatabase,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { toError } from '@perawallet/wallet-core-shared'
import type { DatabaseService } from '@perawallet/wallet-extension-platform'
import type { UpgradeCheckCaseRecord } from './protocol'
import type { ReleaseFixtureDatabase } from './releaseFixtureDatabases'

// The name packages/database opens; it keeps the constant private.
export const DATABASE_NAME = 'pera.db'

export type MigratedDatabaseReport = {
    sqliteVersion: string
    appliedTags: string[]
    integrity: string
    foreignKeyViolations: number
}

export const bundledMigrationTags = (): string[] =>
    Object.keys(migrations).sort()

export const readAppliedTags = async (db: Database): Promise<string[]> =>
    (
        await db.values<[string]>(
            sql`SELECT tag FROM __drizzle_migrations ORDER BY id`,
        )
    ).map(([tag]) => tag)

export const readMigratedDatabase = async (
    db: Database,
): Promise<MigratedDatabaseReport> => {
    const [[sqliteVersion]] = await db.values<[string]>(
        sql`SELECT sqlite_version()`,
    )
    const integrityRows = await db.values<[string]>(sql`PRAGMA integrity_check`)
    const foreignKeyRows = await db.values(sql`PRAGMA foreign_key_check`)
    return {
        sqliteVersion,
        appliedTags: await readAppliedTags(db),
        integrity: integrityRows.map(([line]) => line).join('; '),
        foreignKeyViolations: foreignKeyRows.length,
    }
}

export const findMigrationProblems = (
    report: MigratedDatabaseReport,
    bundledTags: readonly string[],
): string[] => {
    const problems: string[] = []
    const expected = [...bundledTags].sort()
    const missing = expected.filter(tag => !report.appliedTags.includes(tag))
    const unexpected = report.appliedTags.filter(tag => !expected.includes(tag))
    if (missing.length > 0) {
        problems.push(`migrations not applied: ${missing.join(', ')}`)
    }
    if (unexpected.length > 0) {
        problems.push(`unknown migrations applied: ${unexpected.join(', ')}`)
    }
    const isOrdered =
        report.appliedTags.length === expected.length &&
        report.appliedTags.every((tag, i) => tag === expected[i])
    if (missing.length === 0 && unexpected.length === 0 && !isOrdered) {
        problems.push('migrations were applied out of order')
    }
    if (report.integrity !== 'ok') {
        problems.push(`integrity_check reported: ${report.integrity}`)
    }
    if (report.foreignKeyViolations > 0) {
        problems.push(
            `foreign_key_check found ${report.foreignKeyViolations} violations`,
        )
    }
    return problems
}

type RawSqliteDriver = { execAsync: (source: string) => Promise<void> }

const isRawSqliteDriver = (driver: unknown): driver is RawSqliteDriver =>
    typeof driver === 'object' &&
    driver !== null &&
    typeof (driver as { execAsync?: unknown }).execAsync === 'function'

/**
 * Runs a SQL dump on the host's own driver. The caller deletes the file first,
 * or the dump's CREATE TABLEs collide with what is there.
 */
export const loadDump = async (
    service: DatabaseService,
    dumpSql: string,
): Promise<void> => {
    const { driver } = await service.open(DATABASE_NAME)
    if (!isRawSqliteDriver(driver)) {
        throw new Error('The database service has no raw driver to load a dump')
    }
    await driver.execAsync(dumpSql)
}

/**
 * An empty `pera.db`. It opens the file first because deleting one that does
 * not exist yet throws on device.
 */
export const resetDatabaseFile = async (
    service: DatabaseService,
): Promise<void> => {
    await service.open(DATABASE_NAME)
    await deleteDatabase(service)
}

export const failedCase = (
    caseId: string,
    problems: string[],
    detail: Record<string, unknown> = {},
    phase: UpgradeCheckCaseRecord['phase'] = 'sqlite',
): UpgradeCheckCaseRecord => ({
    event: 'case',
    phase,
    caseId,
    passed: false,
    problems,
    detail,
})

// Migrations run with no `recovery` policy, so a failure surfaces here instead of being rebuilt away.
const migrateAndReport = async (
    service: DatabaseService,
    caseId: string,
    detail: Record<string, unknown>,
): Promise<UpgradeCheckCaseRecord> => {
    const startedAt = Date.now()
    try {
        await initializeDatabase(service)
        const report = await readMigratedDatabase(getDatabase())
        const problems = findMigrationProblems(report, bundledMigrationTags())
        return {
            event: 'case',
            phase: 'sqlite',
            caseId,
            passed: problems.length === 0,
            problems,
            detail: {
                ...detail,
                sqliteVersion: report.sqliteVersion,
                appliedCount: report.appliedTags.length,
                elapsedMs: Date.now() - startedAt,
            },
        }
    } catch (error) {
        const { name, message } = toError(error)
        return failedCase(
            caseId,
            [`migration run threw ${name}: ${message}`],
            detail,
        )
    }
}

export const checkFromEmpty = async (
    service: DatabaseService,
): Promise<UpgradeCheckCaseRecord> => {
    await resetDatabaseFile(service)
    return migrateAndReport(service, 'sqlite/empty', {})
}

export const checkFromFixture = async (
    service: DatabaseService,
    fixture: ReleaseFixtureDatabase,
): Promise<UpgradeCheckCaseRecord> => {
    const caseId = `sqlite/fixture/${fixture.tag}`
    await resetDatabaseFile(service)
    try {
        await loadDump(service, fixture.dumpSql)
    } catch (error) {
        const { name, message } = toError(error)
        return failedCase(caseId, [
            `the dump did not load: ${name}: ${message}`,
        ])
    }
    return migrateAndReport(service, caseId, { fromTag: fixture.tag })
}
