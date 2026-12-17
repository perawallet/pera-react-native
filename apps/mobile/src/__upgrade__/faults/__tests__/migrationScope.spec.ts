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

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    isMigrationCode,
    loadMigrationScope,
    migrationPackageNames,
} from '../migrationScope'

const repoRoot = resolve(__dirname, '../../../../../..')

describe('migrationScope', () => {
    const scope = loadMigrationScope(repoRoot)

    it.each([
        'extensions/provider/src/keystore/migrations/repairs/0009-readopt-stranded-records.ts',
        'extensions/provider/src/keystore/migrations/repairs/0010-x.ts',
        'packages/database/src/migrator.ts',
        'packages/accounts/src/store/accounts.migration.ts',
        'packages/accounts/src/reconcile/reconcileAccountsAndKeys.ts',
    ])('treats %s as migration code', path => {
        expect(isMigrationCode(scope, path)).toBe(true)
    })

    it.each([
        'extensions/provider/src/keystore/migrations/__tests__/x.spec.ts',
        'packages/accounts/src/store/store.ts',
    ])('does not treat %s as migration code', path => {
        expect(isMigrationCode(scope, path)).toBe(false)
    })

    it('names the packages that own migration code', () => {
        const names = migrationPackageNames(scope, repoRoot)

        expect(names).toContain('@perawallet/wallet-core-database')
        expect(names).toContain('@perawallet/wallet-core-migrate')
    })

    it('reads a config with comments and trailing commas, and throws without the overrides', () => {
        const dir = mkdtempSync(join(tmpdir(), 'scope-'))
        writeFileSync(
            join(dir, '.oxlintrc.json'),
            '{ // note\n "overrides": [ { "files": ["a/**",], "rules": {} }, ], }',
        )

        expect(() => loadMigrationScope(dir)).toThrow()
    })
})
