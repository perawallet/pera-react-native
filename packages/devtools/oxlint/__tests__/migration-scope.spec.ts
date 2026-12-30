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

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    MIGRATION_LINT_PATHS,
    isInGuardedPersistMigrate,
    isMigrationSourcePath,
} from '../shared/migration-scope.js'
import { call, id, member, withParents, type Node } from './helpers.js'

const REPO_ROOT = join(__dirname, '../../../..')

describe('isMigrationSourcePath', () => {
    it.each([
        '/repo/packages/migrate/src/migrate/runMigration.ts',
        '/repo/packages/database/src/migrator.ts',
        '/repo/packages/database/src/migrations/0007.ts',
        '/repo/extensions/provider/src/keystore/migrations/repairs/0003-x.ts',
        '/repo/extensions/provider/src/keystore/withPeraKeystoreRepairs.ts',
        '/repo/extensions/provider/src/keystore/resealLegacyMaterial.web.ts',
        '/repo/packages/accounts/src/accounts.v2.migration.ts',
        '/repo/packages/accounts/src/store/accounts-store.migration.ts',
        'packages/migrate/src/index.ts',
        'C:\\repo\\packages\\migrate\\src\\index.ts',
    ])('is true for %s', filename => {
        expect(isMigrationSourcePath(filename)).toBe(true)
    })

    it.each([
        '/repo/packages/migrate/src/migrate/__tests__/step.spec.ts',
        '/repo/packages/migrate/src/migrate/step.spec.ts',
        '/repo/packages/migrate/src/__fixtures__/blob.ts',
        '/repo/extensions/provider/src/keystore/migrations/__fixtures__/a.ts',
        '/repo/packages/migrate/src/FixtureBlob.ts',
        '/repo/packages/shared/src/migration/verified-delete.ts',
        '/repo/packages/accounts/src/store.ts',
        '/repo/extensions/provider/src/keystore/maintenance.ts',
        '/repo/packages/migrate-other/src/index.ts',
    ])('is false for %s', filename => {
        expect(isMigrationSourcePath(filename)).toBe(false)
    })

    it('lists only paths that exist', () => {
        for (const entry of MIGRATION_LINT_PATHS) {
            expect(existsSync(join(REPO_ROOT, entry)), entry).toBe(true)
        }
    })
})

describe('isInGuardedPersistMigrate', () => {
    const fn = (): Node => ({
        type: 'ArrowFunctionExpression',
        params: [],
        body: id('state'),
    })
    const property = (name: string, value: Node): Node => ({
        type: 'Property',
        computed: false,
        key: id(name),
        value,
    })
    const guarded = (callee: Node, option: string) => {
        const inner = fn()
        const body = id('x')
        inner.body = body
        withParents(
            call(callee, [
                id('create'),
                {
                    type: 'ObjectExpression',
                    properties: [property(option, inner)],
                },
            ]),
        )
        return body
    }

    it('is true inside the migrate option of guardedPersist', () => {
        expect(
            isInGuardedPersistMigrate(guarded(id('guardedPersist'), 'migrate')),
        ).toBe(true)
    })

    it('is true for a member call named guardedPersist', () => {
        expect(
            isInGuardedPersistMigrate(
                guarded(member(id('shared'), 'guardedPersist'), 'migrate'),
            ),
        ).toBe(true)
    })

    it('is false in a sibling option', () => {
        expect(
            isInGuardedPersistMigrate(
                guarded(id('guardedPersist'), 'onRehydrate'),
            ),
        ).toBe(false)
    })

    it('is false for a migrate option of another call', () => {
        expect(
            isInGuardedPersistMigrate(guarded(id('persist'), 'migrate')),
        ).toBe(false)
    })
})
