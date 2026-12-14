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

import { describe, expect, it, vi } from 'vitest'
import type { MigratedDatabaseReport } from '../sqliteChecks'

vi.mock('@perawallet/wallet-core-database', () => ({
    deleteDatabase: vi.fn(),
    getDatabase: vi.fn(),
    initializeDatabase: vi.fn(),
    migrations: {},
}))

const { findMigrationProblems } = await import('../sqliteChecks')

const bundled = ['0000_a', '0001_b', '0002_c']

const healthy: MigratedDatabaseReport = {
    sqliteVersion: '3.50.0',
    appliedTags: bundled,
    integrity: 'ok',
    foreignKeyViolations: 0,
}

describe('findMigrationProblems', () => {
    it('passes a full run applied in order', () => {
        expect(findMigrationProblems(healthy, bundled)).toEqual([])
    })

    it('names a tag that was not applied', () => {
        const report = { ...healthy, appliedTags: ['0000_a', '0001_b'] }

        expect(findMigrationProblems(report, bundled)).toEqual([
            'migrations not applied: 0002_c',
        ])
    })

    it('names a tag the build does not bundle', () => {
        const report = { ...healthy, appliedTags: [...bundled, '0009_z'] }

        expect(findMigrationProblems(report, bundled)).toEqual([
            'unknown migrations applied: 0009_z',
        ])
    })

    it('reports tags applied out of order', () => {
        const report = {
            ...healthy,
            appliedTags: ['0001_b', '0000_a', '0002_c'],
        }

        expect(findMigrationProblems(report, bundled)).toEqual([
            'migrations were applied out of order',
        ])
    })

    it('reports an integrity check that did not say ok', () => {
        const report = { ...healthy, integrity: 'row 3 missing from index' }

        expect(findMigrationProblems(report, bundled)).toEqual([
            'integrity_check reported: row 3 missing from index',
        ])
    })

    it('reports foreign key violations', () => {
        const report = { ...healthy, foreignKeyViolations: 2 }

        expect(findMigrationProblems(report, bundled)).toEqual([
            'foreign_key_check found 2 violations',
        ])
    })
})
