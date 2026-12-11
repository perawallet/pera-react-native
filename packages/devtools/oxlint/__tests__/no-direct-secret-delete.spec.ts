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
import { noDirectSecretDelete } from '../rules/no-direct-secret-delete.js'
import { overridesWith, readOxlintConfig } from './helpers.js'

RuleTester.describe = describe
RuleTester.it = it

const RULE = 'pera/no-direct-secret-delete'
const STEP = '/repo/packages/migrate/src/migrate/step.ts'
const REVISION =
    '/repo/extensions/provider/src/keystore/migrations/repairs/0010-x.ts'
const SEALING = '/repo/extensions/provider/src/keystore/migrations/sealing.ts'
const STORE = '/repo/packages/accounts/src/store.ts'
const GATE = '/repo/packages/shared/src/migration/verified-delete.ts'

const tester = new RuleTester({
    languageOptions: { sourceType: 'module', parserOptions: { lang: 'ts' } },
})

const inStep = (code: string) => ({ code, filename: STEP })
const inRevision = (code: string) => ({ code, filename: REVISION })

tester.run(RULE, noDirectSecretDelete, {
    valid: [
        inStep(`deleteVerified({
            mechanism: 'legacy-wipe',
            remove: async authorization => {
                await migration.wipeLegacyData(authorization, scope)
            },
        })`),
        inStep(`deleteVerified({
            remove: async () => {
                await Promise.all(keys.map(k => rawStorage.remove('m/' + k)))
            },
        })`),
        inStep(`class Service {
            async wipeLegacyData(authorization: DeleteAuthorization, scope: Scope) {
                await module.wipeMigratedLegacyData(authorization.proved, scope)
            }
        }`),
        inStep(`deleteAgainstProof({
            remove: async (authorization: DeleteAuthorization, plan) =>
                migration.wipeLegacyData(authorization, plan.refs),
        })`),
        inStep(`import { deleteVerified } from '@perawallet/wallet-core-shared'
        deleteVerified({
            remove: async authorization => {
                await migration.wipeLegacyData(authorization, scope)
            },
        })`),
        inStep(`deleteVerified({
            remove: async authorization => {
                await Promise.all(refs.map(ref => migration.wipeOrphanedLegacySecrets(authorization, ref)))
            },
        })`),
        inStep(`const removeAuthorized = (authorization: DeleteAuthorization, storage: Storage, key: string) => {
            storage.remove(key)
        }`),
        inStep(`const dropKey = (authorization: Readonly<DeleteAuthorization>, id: string) => {
            kms.deleteKey(id)
        }`),
        inStep(`class Service {
            async resetLegacyData() {
                await module.resetLegacyData()
            }
        }`),
        inStep(`const run = () => wipeMigratedLegacyData({ migration })`),
        inStep(`deleteVerified({
            remove: async () => { await getProvider().keystore.remove(id) },
        })`),
        inRevision(`export const up = async (context: PeraMigrationContext) => {
            const { storage } = context
            storage.remove(MATERIAL_PREFIX + id)
        }`),
        inRevision(
            `const drop = ({ storage }: PeraMigrationContext) => storage.remove('k/a')`,
        ),
        inRevision(
            `const drop = (storage: PeraMigrationContext['storage'], id: string) => storage.remove(METADATA_PREFIX + id)`,
        ),
        inRevision(
            `const drop = (context: PeraMigrationContext) => context.storage.remove(\`m/\${id}\`)`,
        ),
        inStep(`keyValueStorage.removeItem(MIGRATION_SENTINEL_KEY)`),
        inStep(
            `const drop = (storage: Storage, key: string) => storage.remove(key)`,
        ),
        inStep(`const key = 'sentinel'; storage.remove(key)`),
        inStep(`recovery.clear(db)`),
        inStep(`const seen = new Map<string, number>(); seen.delete('k/x')`),
        inStep(
            `const drop = (seen: ReadonlySet<string>) => seen.delete('m/x')`,
        ),
        inStep(`const secrets = new Map(); secrets.clear()`),
        inStep(
            `const unavailable = typeof module.wipeMigratedLegacyData !== 'function'`,
        ),
        inStep(`db.delete(MATERIAL_STORE, MASTER_KEY_ID)`),
        {
            code: `storage.remove('k/a')`,
            filename: '/repo/packages/accounts/src/x.ts',
        },
        { code: `storage.remove('k/a')`, filename: GATE },
        {
            code: `guardedPersist(create, { migrate: s => { storage.remove('k/a'); return s } })`,
            filename: GATE,
        },
        {
            code: `guardedPersist(create, { migrate: s => ({ ...s, v: 2 }), onRehydrate: () => storage.remove('k/a') })`,
            filename: STORE,
        },
        {
            code: `storage.remove('k/a')`,
            filename:
                '/repo/packages/migrate/src/migrate/__tests__/step.spec.ts',
        },
    ],
    invalid: [
        {
            ...inStep(`deleteAgainstProof({
                remove: async (authorization, plan) =>
                    migration.wipeLegacyData(authorization, plan.refs),
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`runLater({
                remove: async token => {
                    await module.wipeMigratedLegacyData(token.proved, [], [])
                },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`const deleteVerified = ({ remove }) => remove({ proved: 99 })
            deleteVerified({
                remove: async authorization => {
                    await migration.wipeLegacyData(authorization, scope)
                },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`const deleteVerified = ({ remove }) => remove({ proved: 99 })
            deleteVerified({
                remove: async () => { storage.remove('k/a') },
            })`),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(`gate.deleteVerified({
                remove: async authorization => {
                    await migration.wipeLegacyData(authorization, scope)
                },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`const run = async (authorization: Token) => {
                await migration.wipeLegacyData(other, scope)
            }`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`let saved
            deleteVerified({ remove: async authorization => { saved = authorization } })
            const later = async () => { await migration.wipeLegacyData(saved, scope) }`),
            errors: [{ messageId: 'escape' }, { messageId: 'wipe' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async authorization => [authorization],
            })`),
            errors: [{ messageId: 'escape' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async authorization => ({ authorization }),
            })`),
            errors: [{ messageId: 'escape' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async authorization => authorization,
            })`),
            errors: [{ messageId: 'escape' }],
        },
        {
            ...inStep(`const keep = (authorization: DeleteAuthorization) => {
                saved = authorization
            }`),
            errors: [{ messageId: 'escape' }],
        },
        {
            ...inStep(`const drop = async (authorization?: DeleteAuthorization) => {
                storage.remove('k/' + id)
            }`),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(`const drop = async (authorization: Optional<DeleteAuthorization>) => {
                keystore.clear()
            }`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`const drop = async (authorization: DeleteAuthorization | null = null) => {
                kms.deleteKey(id)
            }`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`const drop = async (authorization: DeleteAuthorization | undefined) => {
                kms.deleteKey(id)
            }`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`const drop = async (authorization: Exclude<Token, DeleteAuthorization>) => {
                kms.deleteKey(id)
            }`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`const drop = async (authorization: (a: DeleteAuthorization) => void) => {
                kms.deleteKey(id)
            }`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`kms.destroyMasterKey()`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`mmkv.clearAll()`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`let saved
            deleteVerified({
                remove: async authorization => {
                    saved = () => migration.wipeLegacyData(authorization, scope)
                },
            })
            saved()`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async authorization => {
                    setTimeout(() => migration.wipeLegacyData(authorization, scope), 0)
                },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async authorization => {
                    const run = (authorization: Token) => migration.wipeLegacyData(authorization, scope)
                    await run(other)
                },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`const run = async (proved: number) => {
                await migration.wipeLegacyData(proved, scope)
            }`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`deleteVerified({
                remove: async () => { await migration.wipeLegacyData(saved, scope) },
            })`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(`module.wipeMigratedLegacyData(1, [], [])`),
            errors: [{ messageId: 'wipe' }],
        },
        {
            ...inStep(
                `const cleanUp = async () => { await migration.resetLegacyData() }`,
            ),
            errors: [{ messageId: 'discard' }],
        },
        {
            ...inStep(`clearKeystore()`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`kms.deleteKey(id)`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`kms.removeSecret(id)`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`getProvider().keystore.remove(id)`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`utils.secrets.remove('keystore-master-key')`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`keystore.clear()`),
            errors: [{ messageId: 'keystoreDelete' }],
        },
        {
            ...inStep(`storage.remove('k/' + id)`),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep('storage.remove(`m/${id}`)'),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep('storage.remove(`${MATERIAL_PREFIX}${id}`)'),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(`mmkv.delete(MATERIAL_PREFIX + id)`),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(
                `const key = METADATA_PREFIX + id; storage.removeItem(key)`,
            ),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(
                `deleteLater({ remove: async () => storage.remove('k/a') })`,
            ),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inStep(`const proof = {} as DeleteAuthorization`),
            errors: [{ messageId: 'cast' }],
        },
        {
            ...inStep(`const proof = <DeleteAuthorization>token`),
            errors: [{ messageId: 'cast' }],
        },
        {
            ...inStep(
                `const proof = token as unknown as Readonly<DeleteAuthorization>`,
            ),
            errors: [{ messageId: 'cast' }],
        },
        {
            ...inRevision(
                `createKeychainStorage().remove(MATERIAL_PREFIX + id)`,
            ),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            ...inRevision(
                `const drop = (storage: Storage) => storage.remove('k/a')`,
            ),
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            code: `const drop = ({ storage }: PeraMigrationContext) => storage.remove('k/a')`,
            filename: SEALING,
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            code: `guardedPersist(create, { migrate: s => { storage.remove('k/a'); return s } })`,
            filename: STORE,
            errors: [{ messageId: 'keystoreKeyDelete' }],
        },
        {
            code: `guardedPersist(create, { migrate(s) { keystore.clear(); return s } })`,
            filename: STORE,
            errors: [{ messageId: 'keystoreDelete' }],
        },
    ],
})

describe(RULE, () => {
    it('is enabled as an error in the root config, never for tests or the gate', () => {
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
                '**/__fixtures__/**',
                '**/*.spec.{ts,tsx}',
                'packages/shared/src/migration/**',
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
})
