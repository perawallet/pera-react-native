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

import type { Extension } from '@algorandfoundation/wallet-provider'
import type {
    Migration,
    MigrationLedger,
    MigrationsApi,
} from '@algorandfoundation/provider-migrations'
import {
    MasterKeyNotFoundError,
    readMasterKey,
    storage as defaultStorage,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    AppError,
    ErrorCategory,
    ErrorSeverity,
    reportMigrationOutcome,
    type MigrationCounts,
    type MigrationOutcomeResult,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { preflightMigrations } from './migrations/preflight'
import { migration as retireHdRootShadow } from './migrations/preflight/0001-retire-hd-root-shadow'
import { isHdRootShadow } from './hdRootShadow'
import { createDeclinedRegister } from './migrations/declined'
import { ensureKeystoreSnapshot } from './migrations/keystoreSnapshot'
import {
    deferRevisionToNextLaunch,
    isModuleDeferred,
} from './migrations/deferredRevisions'
import { peraMigrationNoteStore } from './migrationsLedger'
import { FREED_SPACE_FILLER_KEY } from './overwriteFreedSpace'
import {
    PREFLIGHT_MODULE_ID,
    REPAIRS_MODULE_ID,
    UPSTREAM_KEYSTORE_MODULE_ID,
    keystoreRevisionId,
} from './migrations/moduleIds'
import {
    PREFLIGHT_SUPERVISION,
    REPAIRS_SUPERVISION,
    SHADOW_RETIREMENT_SUPERVISION,
    superviseRevision,
    type RevisionRun,
    type RevisionVerdict,
} from './migrations/supervision'

type PreflightOptions = {
    keystore?: { storage?: KeychainStorage }
    migrations?: { ledger: MigrationLedger }
}

const ADOPT_FLAT_RECORDS = 'adopt-flat-records'

const APPLIED: RevisionVerdict = { result: { outcome: 'applied' } }
const WAITING_ON_STEP: RevisionVerdict = {
    result: { outcome: 'skipped', reason: 'waiting-on-step' },
}
const DEFERRED_WRITE_FAILED: RevisionVerdict = {
    result: { outcome: 'deferred', reason: 'write-failed' },
}

const unsupervised =
    <Ctx>(migration: Migration<Ctx>): RevisionRun<Ctx> =>
    async (context, utils) => {
        await migration.up(context, utils)
        return APPLIED
    }

/**
 * Hides every HD-root shadow from `storage.getAllKeys()`. Adoption writes a
 * flat record over both `k/<id>` and `m/<id>`, and the only shadows left by the
 * time it runs are ones 0001 declined because they did not match. Decided
 * afresh from plaintext `k/`, so it holds even when the decline note was lost.
 */
const hidingHdRootShadows = <Ctx>(
    migration: Migration<Ctx>,
): Migration<Ctx> => ({
    ...migration,
    up: (context, utils) => {
        const storage: unknown = (context as { storage?: unknown }).storage
        if (typeof storage !== 'object' || storage === null) {
            return migration.up(context, utils)
        }
        const shown = new Proxy(storage as KeychainStorage, {
            get: (target, property) => {
                if (property === 'getAllKeys') {
                    return () =>
                        target
                            .getAllKeys()
                            .filter(key => !isHdRootShadow(target, key))
                }
                const value: unknown = Reflect.get(target, property, target)
                return typeof value === 'function' ? value.bind(target) : value
            },
        })
        return migration.up(
            { ...(context as object as Ctx & object), storage: shown },
            utils,
        )
    },
})

const reportRun = (
    module: string,
    revision: number,
    result: MigrationOutcomeResult,
    counts?: Partial<MigrationCounts>,
): void => {
    reportMigrationOutcome({
        mechanism: 'keystore',
        migrationId: keystoreRevisionId(module, revision),
        operation: 'run',
        ...(counts === undefined ? {} : { counts }),
        ...result,
    })
}

/**
 * Turns a verdict-returning run back into a `Migration` that reports one
 * `run` event for the revision, plus one per record a preflight body could not
 * decrypt. The runner is the only reporter: the revision bodies and
 * upstream's module cannot emit. A rejection is reported and rethrown, so a
 * preflight failure still fails boot.
 */
const reportedRevision = <Ctx>(
    module: string,
    migration: Migration<Ctx>,
    run: RevisionRun<Ctx>,
): Migration<Ctx> => ({
    ...migration,
    up: async (context, utils) => {
        let verdict: RevisionVerdict
        try {
            verdict = await run(context, utils)
        } catch (error) {
            reportRun(module, migration.id, {
                outcome: 'failed',
                reason: 'threw',
            })
            throw error
        }

        reportRun(module, migration.id, verdict.result, verdict.counts)
        for (let index = 0; index < (verdict.undecryptable ?? 0); index += 1) {
            reportRun(module, migration.id, {
                outcome: 'deferred',
                reason: 'undecryptable',
            })
        }
    },
})

/**
 * A keystore migration was held back because one it depends on did not finish
 * this launch: adoption waits for preflight, repairs wait for adoption. All
 * retry together on the next launch.
 */
export class KeystorePreflightIncompleteError extends AppError {
    constructor(module: string) {
        super(
            `keystore migration ${module} held back: an earlier keystore migration did not finish`,
            {
                category: ErrorCategory.KMS,
                severity: ErrorSeverity.HIGH,
                retryable: true,
            },
        )
    }
}

/**
 * Registers Pera's own keystore revisions, which must run **before** the
 * keystore package's.
 *
 * Position in the provider's extensions array is the only thing that enforces
 * that: modules run sequentially in registration order, registration order is
 * extension order, and there is no declared-dependency mechanism. This must sit
 * immediately before `WithKeyStore`, or upstream's `adopt-flat-records` runs
 * first and mangles the records revision 0001 exists to protect.
 *
 * Contributes nothing to the provider's public shape — it is a registrant, not
 * a service.
 */
export const WithPeraKeystorePreflight: Extension<object> = (
    provider: { migrations?: MigrationsApi },
    options: PreflightOptions = {},
) => {
    const migrations = provider.migrations
    if (!migrations) return {}

    // Same resolution as `WithKeyStore`, so the two can never end up pointed at
    // different MMKV instances.
    const storage = options.keystore?.storage ?? defaultStorage

    // A process killed while scrubbing leaves the filler behind, and the engine
    // mints a missing master key only while this store is empty. On every
    // launch, since a removal at any time can leave one.
    if (storage.getString(FREED_SPACE_FILLER_KEY) !== undefined) {
        storage.remove(FREED_SPACE_FILLER_KEY)
    }

    // The runner resolves a module and runs its revisions only when one is
    // pending, so the first revision of any of the three modules to run takes
    // the copy, once per launch and before any keystore write. Without a copy
    // every revision defers: migrating with no way back is never the fallback.
    let snapshotHeld: Optional<boolean>
    const holdUntilSnapshotted =
        <Ctx>(run: RevisionRun<Ctx>): RevisionRun<Ctx> =>
        async (context, utils) => {
            snapshotHeld ??= ensureKeystoreSnapshot({ keystore: storage })
            if (!snapshotHeld) {
                deferRevisionToNextLaunch(
                    utils.revision.module,
                    utils.revision.id,
                )
                return DEFERRED_WRITE_FAILED
            }
            return run(context, utils)
        }

    migrations.register({
        module: PREFLIGHT_MODULE_ID,
        // Resolved lazily, only when a revision is pending. `react-native-quick
        // -crypto` is imported here rather than at module scope so composing the
        // provider costs nothing: revision 0001 reads the plaintext `k/` bucket
        // only and never touches `subtle`, and later revisions that do will
        // already be running inside the runner.
        context: async () => {
            const { subtle } = await import('react-native-quick-crypto')

            return {
                storage,
                subtle: subtle as unknown as SubtleCrypto,
                masterKeyForRead: () => readMasterKey(),
                // The ledger's instance, deliberately: a note in the keystore's
                // would leave it non-empty and block a fresh install from
                // minting its master key.
                declined: createDeclinedRegister(peraMigrationNoteStore()),
            }
        },
        migrations: preflightMigrations.map(migration =>
            reportedRevision(
                PREFLIGHT_MODULE_ID,
                migration,
                holdUntilSnapshotted(
                    superviseRevision(
                        migration,
                        migration.id === retireHdRootShadow.id
                            ? SHADOW_RETIREMENT_SUPERVISION
                            : PREFLIGHT_SUPERVISION,
                    ),
                ),
            ),
        ),
    })

    const ledger = options.migrations?.ledger

    // The runner starts upstream even when preflight failed this launch, and a
    // second master-key read that succeeds would let adoption copy a nested
    // root key into plaintext `k/`. Only that upstream revision is held, and only while
    // preflight is behind — which means it already failed this launch, so the
    // hold never blocks a boot that would otherwise succeed.
    //
    // Upstream also reads a falsey Keychain result as a fresh install and
    // resolves, which ledgers adoption with every flat record left behind,
    // invisible for good. It only reads the key when flat records exist, so
    // that read failing is never a fresh install: defer the revision instead.
    const requiredRevision = preflightMigrations.at(-1)!.id
    const guardAdoption =
        <Ctx>(
            ledger: MigrationLedger,
            migration: Migration<Ctx>,
        ): RevisionRun<Ctx> =>
        async (context, utils) => {
            const defer = () =>
                deferRevisionToNextLaunch(
                    utils.revision.module,
                    utils.revision.id,
                )
            if (isModuleDeferred(PREFLIGHT_MODULE_ID)) {
                defer()
                return WAITING_ON_STEP
            }

            const state = await ledger.read()
            if ((state[PREFLIGHT_MODULE_ID]?.id ?? 0) < requiredRevision) {
                throw new KeystorePreflightIncompleteError(
                    utils.revision.module,
                )
            }

            let masterKeyMissing = false
            const read = (context as { masterKeyForRead?: unknown })
                .masterKeyForRead
            const guarded: Ctx =
                typeof read === 'function'
                    ? {
                          ...(context as object as Ctx & object),
                          masterKeyForRead: async (...args: unknown[]) => {
                              try {
                                  return await read(...args)
                              } catch (error) {
                                  if (error instanceof MasterKeyNotFoundError) {
                                      masterKeyMissing = true
                                  }
                                  throw error
                              }
                          },
                      }
                    : context
            await migration.up(guarded, utils)
            if (masterKeyMissing) {
                defer()
                return {
                    result: { outcome: 'deferred', reason: 'undecryptable' },
                }
            }
            return APPLIED
        }

    // Repairs rewrite the records adoption produces. Run against a store
    // adoption has not reached, they would ledger as done and never see them.
    // Failing the context ledgers none of them, and leaves later modules alone.
    // Deferred adoption is not a failure, so repairs defer with it instead of
    // failing boot.
    let adoptRevision: Optional<number>
    const holdUntilAdopted = <Ctx>(
        ledger: MigrationLedger,
        context: () => Ctx | Promise<Ctx>,
    ): (() => Promise<Ctx>) => {
        return async () => {
            if (isModuleDeferred(UPSTREAM_KEYSTORE_MODULE_ID)) return context()
            const state = await ledger.read()
            if (
                adoptRevision !== undefined &&
                (state[UPSTREAM_KEYSTORE_MODULE_ID]?.id ?? 0) < adoptRevision
            ) {
                throw new KeystorePreflightIncompleteError(REPAIRS_MODULE_ID)
            }
            return context()
        }
    }
    const deferWithAdoption =
        <Ctx>(run: RevisionRun<Ctx>): RevisionRun<Ctx> =>
        async (context, utils) => {
            if (isModuleDeferred(UPSTREAM_KEYSTORE_MODULE_ID)) {
                deferRevisionToNextLaunch(
                    utils.revision.module,
                    utils.revision.id,
                )
                return WAITING_ON_STEP
            }
            return run(context, utils)
        }

    const register = migrations.register
    migrations.register = entry => {
        if (entry.module === UPSTREAM_KEYSTORE_MODULE_ID) {
            adoptRevision = entry.migrations.find(
                migration => migration.name === ADOPT_FLAT_RECORDS,
            )?.id
            // Not supervised: its deletes happen inside the upstream package.
            register.call(migrations, {
                ...entry,
                migrations: entry.migrations.map(migration => {
                    const isAdoption = migration.name === ADOPT_FLAT_RECORDS
                    const shown = isAdoption
                        ? hidingHdRootShadows(migration)
                        : migration
                    return reportedRevision(
                        UPSTREAM_KEYSTORE_MODULE_ID,
                        migration,
                        holdUntilSnapshotted(
                            ledger && isAdoption
                                ? guardAdoption(ledger, shown)
                                : unsupervised(shown),
                        ),
                    )
                }),
            })
        } else if (entry.module === REPAIRS_MODULE_ID) {
            migrations.register = register
            register.call(migrations, {
                ...entry,
                context: ledger
                    ? holdUntilAdopted(ledger, entry.context)
                    : entry.context,
                migrations: entry.migrations.map(migration => {
                    const supervised = superviseRevision(
                        migration,
                        REPAIRS_SUPERVISION,
                    )
                    return reportedRevision(
                        REPAIRS_MODULE_ID,
                        migration,
                        holdUntilSnapshotted(
                            ledger ? deferWithAdoption(supervised) : supervised,
                        ),
                    )
                }),
            })
        } else {
            register.call(migrations, entry)
        }
    }

    return {}
}
