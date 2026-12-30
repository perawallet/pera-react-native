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

/**
 * The TypeScript rows of "Migration code (lint scope)" in docs/MIGRATIONS.md,
 * repo-relative. A trailing slash marks a directory.
 */
export const MIGRATION_LINT_PATHS = [
    'packages/database/src/migrations/',
    'packages/database/src/migrator.ts',
    'packages/migrate/src/',
    'packages/chain-algorand/src/backup/migrate/',
    'extensions/platform-react-native/src/services/migration.ts',
    'extensions/provider/src/keystore/migrations/',
    'extensions/provider/src/keystore/withPeraKeystorePreflight.ts',
    'extensions/provider/src/keystore/withPeraKeystoreRepairs.ts',
    'extensions/provider/src/keystore/repairQuantumMaterial.ts',
    'extensions/provider/src/keystore/passkeyCredentials/',
    'extensions/provider/src/keystore/resealLegacyMaterial.web.ts',
    'packages/shared/src/utils/guarded-persist-core.ts',
]

// The gate, reader and snapshot work here, so the rules never apply to them.
const KIT_DIR = 'packages/shared/src/migration/'
const STORE_MIGRATION_FILE = /\.(?:v\d+\.)?migration\.ts$/
const EXCLUDED =
    /\/(?:__tests__|__fixtures__)\/|\.(?:spec|test)\.[cm]?[jt]sx?$|Fixture/

const normalise = filename => `/${filename.replace(/\\/g, '/')}`

const isExcluded = path => EXCLUDED.test(path) || path.includes(`/${KIT_DIR}`)

/** Tests, fixtures and the kit: never in scope, even through a `guardedPersist` migrate option. */
export const isExcludedMigrationPath = filename =>
    isExcluded(normalise(filename))

export const isMigrationSourcePath = filename => {
    const path = normalise(filename)
    if (isExcluded(path)) return false
    if (STORE_MIGRATION_FILE.test(path)) return true
    return MIGRATION_LINT_PATHS.some(entry =>
        entry.endsWith('/')
            ? path.includes(`/${entry}`)
            : path.endsWith(`/${entry}`),
    )
}

const FUNCTIONS = new Set([
    'ArrowFunctionExpression',
    'FunctionExpression',
    'FunctionDeclaration',
])

const isGuardedPersistCallee = callee =>
    (callee.type === 'Identifier' && callee.name === 'guardedPersist') ||
    (callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property.name === 'guardedPersist')

const isMigrateKey = property =>
    !property.computed &&
    ((property.key.type === 'Identifier' && property.key.name === 'migrate') ||
        (property.key.type === 'Literal' && property.key.value === 'migrate'))

/** True inside the function given as the `migrate` option of a `guardedPersist(...)` call. */
export const isInGuardedPersistMigrate = node => {
    for (let up = node.parent; up; up = up.parent) {
        if (!FUNCTIONS.has(up.type)) continue
        const property = up.parent
        if (property?.type !== 'Property' || property.value !== up) continue
        if (!isMigrateKey(property)) continue
        const options = property.parent
        const call = options?.parent
        if (
            options?.type === 'ObjectExpression' &&
            call?.type === 'CallExpression' &&
            call.arguments.includes(options) &&
            isGuardedPersistCallee(call.callee)
        ) {
            return true
        }
    }
    return false
}
