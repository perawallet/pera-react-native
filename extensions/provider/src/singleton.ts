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

import { Store } from '@tanstack/store'
import Hook from 'before-after-hook'
import type { HookCollection } from 'before-after-hook'
import type { KeyStoreState } from '@algorandfoundation/keystore-core'
import type { ReactNativeKeyStore } from '@algorandfoundation/react-native-keystore'
import type { MigrationReport } from '@algorandfoundation/provider-migrations'
import {
    AppError,
    ErrorCategory,
    logger,
    migrationId,
    reportMigrationOutcome,
    type MigrationOutcomeResult,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { subtle } from './keystore/subtle'
import { createPeraKeystore } from './keystore/createKeystore'
import {
    clearKeystoreStorage,
    discardUnreadableMasterKey,
    hasSealedMaterial,
    isKeystoreFileUnopened,
    isOnlyDeviceSecretSealed,
    isReplacementKeystore,
    openReplacementKeystore,
    readMasterKeyStatus,
    readPersistedKeys,
    readSharedKeys,
    recoverMasterKeyFromSpare,
    removeUnreadableDeviceSecrets,
    runMaterialRepair,
    runPasskeyCredentialSplit,
    wipeKeystoreStorage,
    type MasterKeyFault,
} from './keystore/maintenance'
import type { SpareKeyOutcome } from './keystore/spareKey'
import type { PasskeySplitResult } from './keystore/passkeyCredentials/splitFlatPasskeyCredentials'
import type { QuantumMaterialRepairResult } from './keystore/repairQuantumMaterial'
import { DEVICE_SECRET_PREFIX } from './keystore/deviceSecretPrefix'
import { resolveEngineKey } from './keystore/engineKeySource'
import {
    checkLegacyMaterialWith,
    discardLegacyKeyWith,
    resealLegacyMaterialWith,
} from './keystore/resealLegacyMaterial'
import type {
    LegacyCheckReport,
    LegacyDiscardReport,
    ResealReport,
} from './keystore/resealTypes'
import {
    PQ_DERIVATION_LEGACY,
    PQ_DERIVATION_CANONICAL,
} from './keystore/pqDerivation'
import { createPeraMigrationLedger } from './keystore/migrationsLedger'
import { withDeferredRevisions } from './keystore/migrations/deferredRevisions'
import { withReportedLedgerWrites } from './keystore/migrations/reportedLedger'
import {
    clearKeystoreSnapshots,
    maintainKeystoreSnapshot,
} from './keystore/migrations/keystoreSnapshot'
import { safeErrorMessage, safeWarn } from './keystore/migrations/safeLog'
import { PeraProvider } from './pera-provider'

const keystoreStore = new Store<KeyStoreState>({
    keys: [],
    status: 'idle',
})
const keystoreHooks = new Hook.Collection()

// The keystore needs `provider.migrations.ready` to gate its hydration, but
// the provider needs a concrete keystore to construct (it's injected through
// `options.api.keystore`). A deferred promise breaks the cycle: the keystore
// is built against it first, and it's wired to the real
// `provider.migrations.ready` once the provider exists. `WithMigrations`
// runs its first pass on a microtask, which can't fire until this
// synchronous module body — including the `.then` below — has finished, so
// nothing races.
let resolveMigrations!: (report: MigrationReport) => void
let rejectMigrations!: (error: unknown) => void
const migrationsReady = new Promise<MigrationReport>((resolve, reject) => {
    resolveMigrations = resolve
    rejectMigrations = reject
})

const keystore = createPeraKeystore({
    store: keystoreStore,
    hooks: keystoreHooks,
    before: migrationsReady,
})

const instance = new PeraProvider(
    {
        id: 'pera-wallet',
        name: 'Pera Wallet',
    },
    {
        api: { keystore },
        keystore: {
            store: keystoreStore,
            hooks: keystoreHooks,
            // Upstream builds its migration context as
            // `subtle: options.keystore.subtle`. Without this its adoption pass
            // throws on every record, swallows each one, and ledgers itself as
            // applied — permanently.
            subtle,
        },
        migrations: {
            ledger: withReportedLedgerWrites(
                withDeferredRevisions(createPeraMigrationLedger()),
            ),
        },
    },
)

instance.migrations.ready.then(resolveMigrations, rejectMigrations)

/**
 * Resolves once the startup migration run settles, mirroring
 * `provider.migrations.ready`. Exists as a module-level export because the
 * keystore is built (and gated on this) before the provider — the one that
 * owns `migrations` — exists.
 */
export const getMigrationsReady = (): Promise<MigrationReport> =>
    migrationsReady

/**
 * The app-wide provider. It is constructed when this module first loads, so
 * there is no initialisation step to call and it is never absent.
 */
export const getProvider = (): PeraProvider => instance

/**
 * The same instance the {@link KeyStoreExtension} holds, so it reflects every
 * keystore mutation. Subscribe via `useSyncExternalStore`.
 */
export const getKeystoreStore = (): Store<KeyStoreState> => keystoreStore

/**
 * The keystore the provider was built with. Await its `ready` during bootstrap:
 * it resolves once the shim stack is layered and persisted metadata has been
 * loaded into {@link getKeystoreStore}.
 */
export const getKeystore = (): ReactNativeKeyStore => keystore

/**
 * Where wallet-domain packages can register hooks to intercept keystore
 * operations: `before`, `after`, `error`, or `wrap` to replace one outright.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const getKeystoreHooks = (): HookCollection<any> => keystoreHooks

/**
 * Clears all keys from the keystore's persistent storage and reactive store,
 * then the storage's leftovers and master key. Used during "delete all data"
 * flows as a safety net after individual key deletion.
 */
export const clearKeystore = async (): Promise<void> => {
    try {
        await keystore.clear?.()
    } catch (error) {
        // `clear()` first awaits `ready`, so a keystore that failed to hydrate
        // rejects on every attempt. With its records gone the step is done.
        if (!clearKeystoreStorage()) throw error
        logger.warn('Keystore cleared from storage after clear() failed', {
            error,
        })
    }
    await wipeKeystoreStorage()
    clearKeystoreSnapshots()
}

/**
 * Moves material sealed under keystore-web's old auto-generated key onto the
 * vault-derived engine key. Passed to the vault's unlock, which runs it only
 * until its blob records a finished re-seal; native has nothing to move and
 * never calls it, which is why the web globals below are read only on call.
 */
export const resealLegacyMaterial = async (
    engineKey: CryptoKey,
): Promise<ResealReport> => {
    const report = await resealLegacyMaterialWith({
        engineKey,
        subtle,
        indexedDB: globalThis.indexedDB,
        databaseName: 'keystore',
    })
    if (report.unrecoverable.length > 0) {
        logger.warn('Keystore records unrecoverable after re-seal', {
            ids: report.unrecoverable,
        })
    }
    if (report.resealed > 0) {
        logger.info('Keystore records re-sealed', {
            resealed: report.resealed,
        })
    }
    return report
}

/**
 * Removes a legacy key the vault's unlock has ruled out: its blob already
 * records a finished re-seal. Logs any record the vault key can't open.
 */
export const discardLegacyKey = async (
    engineKey: CryptoKey,
): Promise<LegacyDiscardReport> => {
    const report = await discardLegacyKeyWith({
        engineKey,
        subtle,
        indexedDB: globalThis.indexedDB,
        databaseName: 'keystore',
    })
    if (report.legacyKeyRemoved) {
        logger.warn('Keystore legacy key discarded on a re-sealed vault', {
            ids: report.unrecoverable,
        })
    }
    return report
}

/**
 * Re-mints leftover native-CryptoKey children and reports material the vault
 * key can't open. The web shell runs it right after unlock, before any other
 * material operation.
 */
export const checkLegacyMaterial = (): Promise<LegacyCheckReport> =>
    checkLegacyMaterialWith({
        keystore,
        resolveEngineKey,
        subtle,
        indexedDB: globalThis.indexedDB,
        databaseName: 'keystore',
    })

export type KeystoreReconcileResult = {
    /** `k/`-prefixed storage keys whose records were present but undecodable. */
    failedIds: string[]
}

/**
 * Re-seeds the store to pick up out-of-process writes. The Android passkey
 * credential provider runs in its own process and writes straight to the MMKV
 * namespace — both new keys and metadata updates on existing ones — and nothing
 * in the engine re-reads: its `ready` hydration runs once per launch.
 *
 * Re-reading every entry (rather than merging only the ids not yet present) is
 * what surfaces metadata updates on keys already in the store.
 *
 * No master key and no biometric prompt: the driver keeps metadata in the `k/`
 * bucket as plaintext and only material under `m/` is sealed.
 */
export const reconcileKeystore = async (): Promise<KeystoreReconcileResult> => {
    const { keys, failedIds } = readPersistedKeys()

    // Deliberately stale-over-empty: MMKV is multi-process, and replacing the
    // reactive keys with [] here would render an empty wallet on a transient
    // or spurious empty read — which is what prompts users to wipe and
    // re-onboard on top of keys still on disk. In-process deletion flows
    // update the store through the engine, so they never rely on this pass.
    if (keys.length === 0) return { failedIds }

    keystoreStore.setState(state => ({ ...state, keys }))
    return { failedIds }
}

/**
 * Re-seeds the store with the keys other extension pages added or deleted.
 * Unlike {@link reconcileKeystore} it accepts an empty read: IndexedDB rejects
 * when it can't be read, and a wipe in another page really leaves no keys.
 */
export const refreshSharedKeys = async (): Promise<void> => {
    let before: KeyStoreState['keys']
    let keys: KeyStoreState['keys']
    // A key this page wrote during the read may be missing from it.
    do {
        before = keystoreStore.state.keys
        keys = await readSharedKeys()
    } while (keystoreStore.state.keys !== before)
    keystoreStore.setState(state => ({ ...state, keys }))
}

/**
 * `deriveKeygenSeed` is injected rather than imported: the chain package that
 * owns the real seed derivation depends on this package, so an import here
 * would close a build-order cycle. Same reasoning as the marker
 * constants in `./keystore/pqDerivation`.
 */
export type QuantumMaterialRepairDependencies = {
    deriveKeygenSeed: (entropy: Uint8Array) => Uint8Array
}

/**
 * Not `@perawallet/wallet-core-kms`'s `zeroBytes`: importing it here closes
 * the same build-order cycle as `deriveKeygenSeed` above.
 */
const zeroSensitiveBytes = (buf: Optional<Uint8Array>): void => {
    buf?.fill(0)
}

/**
 * Re-mints Falcon children that never had sealed material. Must run after the
 * engine has hydrated, since it works off the reactive key snapshot.
 */
export const runQuantumMaterialRepair = (
    deps: QuantumMaterialRepairDependencies,
): Promise<QuantumMaterialRepairResult> =>
    runMaterialRepair({
        keys: () => keystoreStore.state.keys,
        regenerate: async (childId, parentKeyId, derivation) => {
            if (derivation === PQ_DERIVATION_LEGACY) {
                // `parentKeyId` (not the seed itself): the engine resolves
                // the parent through the driver, so the raw entropy never
                // reaches JS — and raw entropy IS the legacy keygen seed.
                await keystore.generate({
                    type: 'falcon-1024',
                    algorithm: 'Falcon-1024',
                    extractable: false,
                    keyUsages: ['sign', 'verify'],
                    params: {
                        parentKeyId,
                        id: childId,
                        pqDerivation: derivation,
                    },
                })
                return
            }

            if (derivation !== PQ_DERIVATION_CANONICAL) {
                // `PQDerivation` is a closed union today, but this callback
                // is reachable from an injected dep — a third member added
                // later must not silently fall into the canonical branch,
                // which would re-derive the wrong keypair.
                throw new Error(
                    `quantum repair: unrecognised derivation "${derivation}" for ${childId}`,
                )
            }

            // Canonical children need the derived seed, which the keystore
            // cannot compute — so the entropy is briefly in JS here. Same
            // exposure the mint path already accepts; zeroed either way.
            const exported = await keystore.export(parentKeyId)
            const entropy = exported.privateKey
            if (!entropy) {
                throw new Error(
                    `quantum repair: seed ${parentKeyId} exported no private key`,
                )
            }
            let seed: Optional<Uint8Array>
            try {
                seed = deps.deriveKeygenSeed(entropy)
                await keystore.generate({
                    type: 'falcon-1024',
                    algorithm: 'Falcon-1024',
                    extractable: false,
                    keyUsages: ['sign', 'verify'],
                    params: {
                        seed,
                        id: childId,
                        parentKeyId,
                        pqDerivation: derivation,
                    },
                })
            } finally {
                zeroSensitiveBytes(seed)
                zeroSensitiveBytes(entropy)
            }
        },
    })

/**
 * The engine refused to hydrate because specific metadata records would not
 * decode. Distinguished from other bootstrap failures so the app can show a
 * data-integrity message (and support gets record ids) instead of a generic
 * "try again" that can never succeed.
 */
export class KeystoreHydrationError extends AppError {
    readonly failedIds: string[]
    readonly cause: unknown

    constructor(failedIds: string[], cause: unknown) {
        super(
            `keystore hydration failed: undecodable metadata record(s): ${failedIds.join(', ')}`,
            { category: ErrorCategory.KMS },
            cause instanceof Error ? cause : undefined,
        )
        this.name = 'KeystoreHydrationError'
        this.failedIds = failedIds
        this.cause = cause
    }
}

/**
 * Sealed records exist but no master key copy can open them. Reported as a
 * boot failure rather than left to surface as a failed signature, and carries
 * only fault names: never key bytes or a raw Keychain message.
 */
export class KeystoreMasterKeyError extends AppError {
    readonly reason: MasterKeyFault
    readonly copyFaults: readonly MasterKeyFault[]
    /** What the passkey module's copy was worth; absent when it wasn't tried. */
    readonly spareKey: Optional<SpareKeyOutcome>

    constructor(
        reason: MasterKeyFault,
        copyFaults: readonly MasterKeyFault[],
        spareKey?: SpareKeyOutcome,
    ) {
        super(
            `keystore master key unreadable while sealed material exists: ${reason}` +
                (copyFaults.length > 1
                    ? ` (copies: ${copyFaults.join(', ')})`
                    : '') +
                (spareKey ? ` (spare: ${spareKey})` : '') +
                (isReplacementKeystore() ? ' (replacement store)' : ''),
            {
                category: ErrorCategory.KMS,
                reportCode: `keystore.master_key.${reason}`,
            },
        )
        this.name = 'KeystoreMasterKeyError'
        this.reason = reason
        this.copyFaults = copyFaults
        this.spareKey = spareKey
    }
}

/**
 * With no sealed material, a master key that can't be decrypted opens nothing,
 * and the engine mints a new one only once it is gone. Boot carries on either
 * way, since nothing depends on the key.
 */
const discardMasterKeyThatSealsNothing = async (): Promise<void> => {
    const report = (result: MigrationOutcomeResult): void =>
        reportMigrationOutcome({
            mechanism: 'keystore',
            migrationId: migrationId('keystore-maintenance/master-key'),
            operation: 'delete',
            ...result,
        })
    let isDiscarded: boolean
    try {
        isDiscarded = await discardUnreadableMasterKey()
    } catch {
        report({ outcome: 'failed', reason: 'threw' })
        return
    }
    // oxlint-disable-next-line pera/migration-runners-report -- maintenance pass with nothing to do: no unreadable key
    if (!isDiscarded) return
    report({ outcome: 'applied' })
}

// Only for copies that won't read again: `locked` and `unavailable` can clear.
const trySpareKey = async (
    copyFaults: readonly MasterKeyFault[],
): Promise<Optional<SpareKeyOutcome>> => {
    if (
        copyFaults.some(
            fault =>
                fault !== 'missing' &&
                fault !== 'undecryptable' &&
                fault !== 'corrupt',
        ) ||
        isReplacementKeystore()
    ) {
        return undefined
    }
    const outcome = await recoverMasterKeyFromSpare(
        () => instance.passkeyAutofill.readMasterKey(),
        copyFaults,
    )
    if (outcome !== 'absent') return outcome
    const mainKeyId = await instance.passkeyAutofill
        .getMainKeyId()
        .catch(() => null)
    return mainKeyId ? 'lost' : 'absent'
}

// Android's read also throws for a key that is broken for good, so only iOS
// takes `unreadable` as "try again later".
const mayOpenWithSpareLater = (spareKey: Optional<SpareKeyOutcome>): boolean =>
    spareKey === 'not-stored' ||
    (spareKey === 'unreadable' &&
        instance.deviceInfo.getDevicePlatform() === 'ios')

/** Also reports it. A restored key opens the device secrets as well. */
const restoreFromSpareKey = async (
    copyFaults: readonly MasterKeyFault[],
): Promise<{ isRestored: boolean; spareKey: Optional<SpareKeyOutcome> }> => {
    const spareKey = await trySpareKey(copyFaults)
    const isRestored = spareKey === 'restored' || spareKey === 'restored-some'
    if (isRestored) {
        reportMigrationOutcome({
            mechanism: 'keystore',
            migrationId: migrationId('keystore-maintenance/master-key'),
            operation: 'restore',
            outcome: 'applied',
        })
    }
    return { isRestored, spareKey }
}

/** The outcome of deleting them, or undefined when they stay. */
const deleteDeadDeviceSecrets = (
    copyFaults: readonly MasterKeyFault[],
): Optional<MigrationOutcomeResult> => {
    try {
        if (!removeUnreadableDeviceSecrets(copyFaults)) return undefined
    } catch {
        // allow-swallow: the caller reports it, and the next launch retries
        return { outcome: 'failed', reason: 'threw' }
    }
    // The reconcile never empties the store, so a deleted secret would stay listed.
    keystoreStore.setState(state => ({
        ...state,
        keys: state.keys.filter(
            ({ id }) => !id.startsWith(DEVICE_SECRET_PREFIX),
        ),
    }))
    return { outcome: 'applied' }
}

/** Whether nothing sealed is meant to be left. False when they stay. */
const discardDeadDeviceSecrets = async (
    copyFaults: readonly MasterKeyFault[],
): Promise<boolean> => {
    const deleted = deleteDeadDeviceSecrets(copyFaults)
    if (!deleted) return false
    reportMigrationOutcome({
        mechanism: 'keystore',
        migrationId: migrationId('keystore-maintenance/device-secret'),
        operation: 'delete',
        ...deleted,
    })
    await discardMasterKeyThatSealsNothing()
    return true
}

/**
 * The engine mints a master key only while the store is empty, so a device
 * secret under a key that is gone would block every new key. One can be left by
 * a start that waits for the spare key, or by a wipe.
 */
const makeRoomForNewKey = async (): Promise<void> => {
    if (!isOnlyDeviceSecretSealed()) return
    const { result, copyFaults } = await readMasterKeyStatus()
    if (result.status === 'read') return
    const { isRestored } = await restoreFromSpareKey(copyFaults)
    if (!isRestored) await discardDeadDeviceSecrets(copyFaults)
}

let makingRoom: Optional<Promise<void>>
const makeRoomOnce = (): Promise<void> => {
    makingRoom ??= makeRoomForNewKey().finally(() => {
        makingRoom = undefined
    })
    return makingRoom
}

for (const operation of ['generate', 'import', 'importSeed']) {
    keystoreHooks.before(operation, makeRoomOnce)
}

// The engine has no hook for secrets, such as the PIN record. A device secret
// is no reason to give up on another one.
if (keystore.secrets) {
    const { secrets } = keystore
    const put = secrets.put.bind(secrets)
    secrets.put = async (value, options, context) => {
        if (!options?.id?.startsWith(DEVICE_SECRET_PREFIX)) await makeRoomOnce()
        return put(value, options, context)
    }
}

/**
 * Never mints a key: with sealed records present, a new master key would
 * orphan them for good. `missing` is reported as `undecryptable`, the
 * outcome vocabulary's word for ciphertext present and key gone.
 *
 * Device secrets alone never fail the boot: the app can make new ones. While
 * the key may come back they stay, until `makeRoomForNewKey` needs their place.
 *
 * Returns false when sealed records existed and the key did not read.
 */
const assertMasterKeyReadable = async (): Promise<boolean> => {
    if (!hasSealedMaterial()) {
        await discardMasterKeyThatSealsNothing()
        return true
    }
    const { result, copyFaults } = await readMasterKeyStatus()
    // oxlint-disable-next-line pera/migration-runners-report -- maintenance pass with nothing to do: the master key reads
    if (result.status === 'read') return true

    const { isRestored, spareKey } = await restoreFromSpareKey(copyFaults)
    if (isRestored) return true

    const isOnlyDeviceSecret = isOnlyDeviceSecretSealed()
    if (
        isOnlyDeviceSecret &&
        !mayOpenWithSpareLater(spareKey) &&
        (await discardDeadDeviceSecrets(copyFaults))
    ) {
        return false
    }

    const reason: MasterKeyFault =
        result.status === 'absent' ? 'missing' : result.reason
    reportMigrationOutcome({
        mechanism: 'keystore',
        migrationId: migrationId('keystore-maintenance/master-key'),
        operation: 'run',
        outcome: 'deferred',
        reason: reason === 'missing' ? 'undecryptable' : reason,
    })
    if (isOnlyDeviceSecret) return false
    throw new KeystoreMasterKeyError(reason, copyFaults, spareKey)
}

/**
 * Whether the wallet may open a second store. Only for a key that is gone, since
 * a locked or unavailable Keychain can still return it. iOS only: there the
 * Keychain entry can vanish on its own, while Android's shares the app's data.
 */
export const canOpenReplacementKeystore = (error: unknown): boolean =>
    error instanceof KeystoreMasterKeyError &&
    error.reason === 'missing' &&
    error.spareKey !== 'unreadable' &&
    error.spareKey !== 'not-stored' &&
    instance.deviceInfo.getDevicePlatform() === 'ios'

/**
 * `key-readable` means the key came back, so a restart is all it takes.
 * `opened` means the next launch starts on an empty store, with this one kept.
 */
export type ReplacementKeystoreResult = 'opened' | 'key-readable' | 'failed'

/** `beforeSwitch` runs only once the key is known to be gone; returning `false` stops. */
export const startReplacementKeystore = async (
    beforeSwitch: () => boolean,
): Promise<ReplacementKeystoreResult> => {
    const { result } = await readMasterKeyStatus()
    if (result.status === 'read') return 'key-readable'
    if (result.status !== 'absent' || !beforeSwitch()) return 'failed'
    return openReplacementKeystore() ? 'opened' : 'failed'
}

export type KeystoreMaintenanceResult = {
    repair: QuantumMaterialRepairResult
    /** What the Android passkey-credential split did this launch; empty elsewhere. */
    passkeySplit: PasskeySplitResult
    /**
     * `k/`-prefixed storage keys the reconcile passes skipped as undecodable.
     * Non-fatal for this session, but the engine's strict hydration will fail
     * on these exact records at the next cold start — report them.
     */
    failedDecodeIds: string[]
}

/**
 * Every one-off pass the on-disk keystore needs at startup, in the one order
 * that works. Callers await this instead of sequencing the passes themselves.
 *
 * `ready` now already sits behind `provider.migrations.ready` (see
 * `getMigrationsReady` above), so any layout re-indexing has happened before
 * this ever runs — this no longer sequences a migration itself.
 *
 * The ordering that remains is not incidental:
 *
 * - The master key is checked right after `ready`, before anything reconciles
 *   or repairs. A launch that fails it, or that goes on with only device
 *   secrets under an unreadable key, never counts for the snapshot.
 *   `ready` reads only MMKV, so a locked Keychain fails here rather than in
 *   `ready`, and Retry after unlocking re-runs the check in the same process.
 * - `reconcileKeystore` runs first to pick up anything the Android passkey
 *   credential provider wrote from its own process while this process was not
 *   yet reading — `ready`'s hydration runs once per launch and nothing else
 *   re-reads.
 * - The quantum repair runs on **every** launch: a quantum account minted
 *   before custody moved into the keystore has a child with no sealed
 *   material, and that fails only at submit time, after the user has already
 *   signed. It is not a tracked migration revision for exactly that reason —
 *   it has no "done" state to record, it must keep checking every launch.
 * - On Android, flat passkey credentials are moved into `k/`+`m/` on every
 *   launch until none remain (see `splitFlatPasskeyCredentials`); a split
 *   needs the second reconcile, like a repair.
 * - A second `reconcileKeystore` runs only when the repair actually did
 *   something, since it re-reads every entry and paying that cost on a launch
 *   where nothing changed is pure cost.
 *
 * Throws if the keystore cannot hydrate, or if sealed records other than device
 * secrets exist and the master key cannot be read. That is deliberate — the
 * alternative is an empty wallet, or accounts that only fail when signing, and
 * both prompt users to wipe and re-onboard on top of keys that are still on disk.
 *
 * On web this is inert: `maintenance.web.ts` returns a zeroed repair result,
 * so nothing reconciles and callers need no platform branch.
 */
export const runKeystoreMaintenance = async (
    deps: QuantumMaterialRepairDependencies,
): Promise<KeystoreMaintenanceResult> => {
    try {
        await keystore.ready
    } catch (err) {
        // The engine's hydration error is a bare parse failure with no record
        // id. Re-scan the metadata bucket with the tolerant reader to name the
        // records that caused it; when none are undecodable the failure has
        // some other cause (migration, shim) and must surface untranslated.
        if (isKeystoreFileUnopened()) throw new KeystoreHydrationError([], err)
        const { failedIds } = readPersistedKeys()
        if (failedIds.length > 0) {
            throw new KeystoreHydrationError(failedIds, err)
        }
        throw err
    }

    const isMasterKeyUsable = await assertMasterKeyReadable()

    const failedDecodeIds = new Set((await reconcileKeystore()).failedIds)
    // The snapshot may hold the last sealed copy of a wallet key.
    if (isMasterKeyUsable) {
        maintainKeystoreSnapshot({ isHealthy: failedDecodeIds.size === 0 })
    }

    let passkeySplit: PasskeySplitResult = {
        split: [],
        normalized: [],
        failed: [],
    }
    try {
        if (instance.deviceInfo.getDevicePlatform() === 'android') {
            passkeySplit = await runPasskeyCredentialSplit()
        }
    } catch (error) {
        // Never blocks startup: a credential left flat is retried next launch.
        safeWarn(
            `[provider] passkey credential split failed: ${safeErrorMessage(error)}`,
        )
    }

    const repair = await runQuantumMaterialRepair(deps)
    const splitMovedKeys =
        passkeySplit.split.length > 0 || passkeySplit.normalized.length > 0
    if (splitMovedKeys || repair.repaired > 0 || repair.failed > 0) {
        for (const id of (await reconcileKeystore()).failedIds) {
            failedDecodeIds.add(id)
        }
    }

    return { repair, passkeySplit, failedDecodeIds: [...failedDecodeIds] }
}
