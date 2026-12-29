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

import {
    hdIndexOf,
    isAccountsStoreTrustedForDeletion,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    deleteVerified,
    isFailed,
    logger,
    migrationId,
    readValue,
    reportMigrationOutcome,
    toError,
    toUrlSafeBase64,
    type DeleteAuthorization,
    type DeleteRefusal,
    type MigrationCounts,
    type MigrationOutcomeResult,
    type Nullable,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import {
    LegacyStoreReadError,
    LegacyWipeOutOfScopeError,
    type LegacyAccount,
    type LegacyMigrationData,
    type LegacyPasskey,
    type LegacySecretInventory,
    type MigrationService,
    type MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import {
    getKeystore,
    getKeystoreStore,
    isReplacementKeystore,
} from '@perawallet/wallet-extension-provider'
import { useMigrationGateStore, type LegacyWipeBlock } from '../store'
import { isLegacyWipeAllowed } from './isLegacyWipeAllowed'
import {
    accountBlockReason,
    isDiscarded,
    legacySecretInventoryOf,
    migratedAccountsByAddress,
    planLegacySecretDeletion,
    scrubLegacySecretInventory,
    type LegacySecretPlan,
} from './legacySecretPlan'
import {
    importablePasskeyId,
    isPasskeySettled,
    reproduciblePasskeyIds,
} from './migratePasskeys'
import { isRetryableRead } from './retryableRead'
import { scrubLegacyPayloadSecrets } from './scrubLegacyPayload'
import {
    ALL_MIGRATION_STEPS,
    pendingStepsFromVersions,
    resolveCompletedStepVersions,
} from './stepVersions'

export type LegacyWipeOutcome =
    | 'wiped'
    | 'orphaned-secrets-wiped'
    | 'no-legacy-data'
    | 'disabled'
    | 'accounts-not-hydrated'
    | 'steps-pending'
    | 'still-blocked'
    | 'store-unread'
    | 'undecodable-accounts'
    | 'keys-unread'
    | 'import-not-proven'
    | 'passkeys-not-imported'
    | 'keys-held-as-watch'
    | 'keys-missing-from-keystore'
    | 'keyed-account-removed'
    | 'unscoped-secrets'
    | 'gate-refused'
    | 'delete-failed'
    | 'failed'

type WipePath = 'store' | 'orphaned-secrets'

const WIPE_MIGRATION_IDS: Record<WipePath, string> = {
    store: 'legacy-wipe/store',
    'orphaned-secrets': 'legacy-wipe/orphaned-secrets',
}

type WipeResolution = {
    outcome: LegacyWipeOutcome
    path: WipePath
    counts?: Partial<MigrationCounts>
    /** Why the gate refused, for `gate-refused`. */
    gateReason?: DeleteRefusal
}

type BlockingPasskeys = NonNullable<LegacyWipeBlock['passkeys']>

type PayloadBlock = {
    reason: Extract<
        LegacyWipeOutcome,
        | 'store-unread'
        | 'undecodable-accounts'
        | 'keys-unread'
        | 'import-not-proven'
        | 'passkeys-not-imported'
    >
    /** Accounts blocking only because their import is not proven; their secrets were never read. */
    unprovenAddresses: string[]
    passkeys?: BlockingPasskeys
    refused: number
    /** The next read would find the same, so it is not worth making. */
    isLasting: boolean
}

export const skippedAccountRowCount = ({
    reads,
}: LegacyMigrationData): number => {
    const skipped = reads?.android?.skippedAccountRows
    return skipped === undefined
        ? 0
        : skipped.addressDatabase + skipped.hdSeeds + skipped.preSixxBlob
}

// Whether any part of the store the import copies from could not be read.
const storeReadFault = (data: LegacyMigrationData): boolean => {
    const { reads } = data
    if (reads === null) return true
    if (reads.storeCandidates.some(c => isFailed(c.accountCount))) return true
    if (
        [reads.contacts, reads.passkeys, reads.walletConnectV1].some(isFailed)
    ) {
        return true
    }
    const { android } = reads
    if (android !== null) {
        if (
            android.databases.some(db => isFailed(db.schemaVersion)) ||
            isFailed(android.preSixxAccounts) ||
            skippedAccountRowCount(data) > 0
        ) {
            return true
        }
    }
    // An empty list is believable only for a store that was not found.
    return (
        data.accounts.length + data.undecodableAccounts.length === 0 &&
        reads.accounts.status !== 'absent'
    )
}

// One retryable read makes all of it retryable: a key that reads `locked` can also make the pre-6 copy count as skipped.
const isStoreReadFaultLasting = (data: LegacyMigrationData): boolean => {
    const { reads } = data
    if (reads === null) return false
    const { android } = reads
    const allReads: ReadResult<unknown>[] = [
        ...reads.storeCandidates.map(c => c.accountCount),
        reads.accounts,
        reads.contacts,
        reads.passkeys,
        reads.walletConnectV1,
        ...(android?.databases.map(db => db.schemaVersion) ?? []),
        ...(android ? [android.preSixxAccounts] : []),
        ...data.accounts.map(account => account.secretKey),
        ...data.hdSeeds.map(wallet => wallet.entropy),
    ]
    const failures = allReads.filter(isFailed)
    if (failures.some(({ reason }) => isRetryableRead(reason))) return false
    return failures.length > 0 || skippedAccountRowCount(data) > 0
}

const hasHdAccountWithoutKeys = (data: LegacyMigrationData): boolean =>
    data.accounts.some(
        account =>
            account.hdSeedId !== null &&
            !data.hdSeeds.some(
                wallet =>
                    wallet.walletId === account.hdSeedId &&
                    wallet.keys.some(key => key.address === account.address),
            ),
    )

const stillMissing = (
    passkeys: BlockingPasskeys,
    chainId: ChainId,
): BlockingPasskeys => {
    const byAddress = migratedAccountsByAddress(chainId)
    return passkeys.filter(
        ({ credentialId, address }) =>
            !isPasskeySettled(credentialId) &&
            !isDiscarded(address, byAddress.get(address)),
    )
}

/**
 * Records the removals nobody noted: a passkey the import can write, on an
 * account that has been here since, was written, so it is missing because the
 * user removed it. Any doubt leaves it missing.
 */
const recordEarlierRemovals = async (
    passkeys: readonly LegacyPasskey[],
    missing: BlockingPasskeys,
    chainId: ChainId,
): Promise<void> => {
    const gate = useMigrationGateStore.getState()
    const missingIds = new Set(missing.map(each => each.credentialId))
    const listedIds = new Set(getKeystoreStore().state.keys.map(key => key.id))
    const byAddress = migratedAccountsByAddress(chainId)
    const candidates = passkeys.filter(passkey => {
        const { address } = passkey
        const credentialId = importablePasskeyId(passkey)
        return (
            credentialId !== null &&
            missingIds.has(credentialId) &&
            !listedIds.has(credentialId) &&
            !gate.removedAccountAddresses.includes(address) &&
            accountBlockReason(address, byAddress.get(address), chainId) ===
                null
        )
    })
    for (const id of await reproduciblePasskeyIds(candidates, chainId))
        gate.recordRemovedPasskey(toUrlSafeBase64(id))
    gate.markPasskeyRemovalsRecorded()
}

// Only an HD seed derives a passkey, so a row on an account with none, in Pera 6 or here, can never be imported.
const unimportedPasskeys = async (
    { accounts, passkeys }: LegacyMigrationData,
    chainId: ChainId,
): Promise<BlockingPasskeys> => {
    const byAddress = migratedAccountsByAddress(chainId)
    const hasSeed = ({ address, hdSeedId }: LegacyAccount): boolean => {
        const account = byAddress.get(address)
        return hdSeedId !== null || (!!account && !!hdIndexOf(account))
    }
    const missing = stillMissing(
        passkeys.flatMap(passkey => {
            const { address } = passkey
            const credentialId = importablePasskeyId(passkey)
            return credentialId !== null &&
                accounts.some(
                    account => account.address === address && hasSeed(account),
                )
                ? [{ credentialId, address }]
                : []
        }),
        chainId,
    )
    // A replacement keystore lost its passkeys, so one missing there says nothing about the user.
    if (
        useMigrationGateStore.getState().arePasskeyRemovalsRecorded ||
        isReplacementKeystore()
    )
        return missing
    await recordEarlierRemovals(passkeys, missing, chainId)
    return stillMissing(missing, chainId)
}

const findPayloadBlock = async (
    data: LegacyMigrationData,
    chainId: ChainId,
): Promise<Nullable<PayloadBlock>> => {
    if (storeReadFault(data)) {
        return {
            reason: 'store-unread',
            unprovenAddresses: [],
            refused: 0,
            isLasting: isStoreReadFaultLasting(data),
        }
    }
    // A future decoder fix can only recover these from the legacy store.
    if (data.undecodableAccounts.length > 0) {
        return {
            reason: 'undecodable-accounts',
            unprovenAddresses: [],
            refused: data.undecodableAccounts.length,
            isLasting: true,
        }
    }
    if (hasHdAccountWithoutKeys(data)) {
        return {
            reason: 'keys-unread',
            unprovenAddresses: [],
            refused: 0,
            isLasting: false,
        }
    }
    const { legacyImportResults, removedKeyAddresses } =
        useMigrationGateStore.getState()
    const unproven = data.accounts.flatMap(account => {
        if (removedKeyAddresses.includes(account.address)) return []
        const result = legacyImportResults[account.address]
        return result === undefined || result === 'failed'
            ? [account.address]
            : []
    })
    if (unproven.length > 0) {
        return {
            reason: 'import-not-proven',
            unprovenAddresses: unproven,
            refused: unproven.length,
            isLasting: true,
        }
    }
    const passkeys = await unimportedPasskeys(data, chainId)
    if (passkeys.length === 0) return null
    return {
        reason: 'passkeys-not-imported',
        unprovenAddresses: [],
        passkeys,
        refused: passkeys.length,
        isLasting: true,
    }
}

// Checks only the accounts store, the import results, the passkeys and the keystore, never the legacy payload.
const isStillBlocked = (
    block: Nullable<LegacyWipeBlock>,
    completed: MigrationStepVersions,
    chainId: ChainId,
): boolean => {
    if (block === null) return false
    const isSameVersions = ALL_MIGRATION_STEPS.every(
        step => block.versions[step] === completed[step],
    )
    if (!isSameVersions) return false
    const unproven = block.unprovenAddresses ?? []
    const passkeys = block.passkeys ?? []
    if (block.addresses.length + unproven.length + passkeys.length === 0)
        return true
    const { legacyImportResults } = useMigrationGateStore.getState()
    const byAddress = migratedAccountsByAddress(chainId)
    return (
        stillMissing(passkeys, chainId).length > 0 ||
        unproven.some(address => {
            const result = legacyImportResults[address]
            return result === undefined || result === 'failed'
        }) ||
        block.addresses.some(
            address =>
                accountBlockReason(address, byAddress.get(address), chainId) !==
                null,
        )
    )
}

/**
 * Deletes the Pera 6 store (keys, HD entropy, PIN) once every migration step
 * is at its target version and the keystore provably holds a replacement for
 * every secret in it. With no store, deletes the Pera 6 secrets it left behind
 * under the same proof. Never throws: any failure leaves the data for the next
 * launch. While the remote wipe flag is off it does nothing and returns
 * `'disabled'`.
 */
export const wipeMigratedLegacyData = async (
    migration: MigrationService,
    chainId: ChainId,
): Promise<LegacyWipeOutcome> => {
    const resolution = await resolveAndWipe(migration, chainId)
    reportLegacyWipe(resolution)
    return resolution.outcome
}

// Every outcome but `no-legacy-data` reports, the quiet ones included: they
// are what explain a device whose Pera 6 data was or was not wiped.
const LEGACY_WIPE_RESULTS: Record<
    LegacyWipeOutcome,
    Nullable<MigrationOutcomeResult>
> = {
    wiped: { outcome: 'applied' },
    'orphaned-secrets-wiped': { outcome: 'applied' },
    'no-legacy-data': null,
    disabled: { outcome: 'skipped', reason: 'flag-off' },
    'steps-pending': { outcome: 'skipped', reason: 'waiting-on-step' },
    'accounts-not-hydrated': { outcome: 'deferred', reason: 'not-hydrated' },
    'store-unread': { outcome: 'refused', reason: 'source-unread' },
    'undecodable-accounts': { outcome: 'refused', reason: 'source-unread' },
    'keys-unread': { outcome: 'refused', reason: 'source-unread' },
    'import-not-proven': { outcome: 'refused', reason: 'no-replacement' },
    'passkeys-not-imported': { outcome: 'refused', reason: 'no-replacement' },
    'keys-held-as-watch': { outcome: 'refused', reason: 'no-replacement' },
    'keys-missing-from-keystore': {
        outcome: 'refused',
        reason: 'no-replacement',
    },
    'keyed-account-removed': { outcome: 'refused', reason: 'no-replacement' },
    'unscoped-secrets': { outcome: 'refused', reason: 'no-replacement' },
    'gate-refused': { outcome: 'refused', reason: 'proof-threw' },
    'delete-failed': { outcome: 'failed', reason: 'write-failed' },
    'still-blocked': { outcome: 'refused', reason: 'refused-earlier' },
    failed: { outcome: 'failed', reason: 'threw' },
}

const reportLegacyWipe = ({
    outcome,
    path,
    counts,
    gateReason,
}: WipeResolution): void => {
    const mapped = LEGACY_WIPE_RESULTS[outcome]
    if (mapped === null) return
    const result: MigrationOutcomeResult =
        outcome === 'gate-refused' && gateReason !== undefined
            ? { outcome: 'refused', reason: gateReason }
            : mapped
    try {
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: migrationId(WIPE_MIGRATION_IDS[path]),
            operation: 'run',
            counts,
            ...result,
        })
    } catch {
        // allow-swallow: reporting never changes what the wipe returns
    }
}

// zustand never notifies onFinishHydration when rehydration throws, so the wait
// is bounded and the wipe skips the session instead of hanging silently.
const ACCOUNTS_HYDRATION_TIMEOUT_MS = 30_000

// Before rehydration the account list is empty, which would hide a watch-held
// key and wipe it. Resolves false when the store never finished rehydrating.
const accountsHydrated = (): Promise<boolean> =>
    new Promise(resolve => {
        if (useAccountsStore.persist.hasHydrated()) {
            resolve(true)
            return
        }
        const timeout = setTimeout(() => {
            unsubscribe()
            resolve(false)
        }, ACCOUNTS_HYDRATION_TIMEOUT_MS)
        const unsubscribe = useAccountsStore.persist.onFinishHydration(() => {
            clearTimeout(timeout)
            unsubscribe()
            resolve(true)
        })
    })

// A refusal whose cause lives in the accounts store or the keystore, so the next launch need not read the secrets again. A key that could not be read is not here: it is read again.
const REMEMBERED_REASONS: ReadonlySet<string> = new Set([
    'import-not-proven',
    'keys-held-as-watch',
    'keys-missing-from-keystore',
    'keyed-account-removed',
])

const REMEMBERED_REFUSALS: ReadonlySet<DeleteRefusal> = new Set([
    'mismatch',
    'no-replacement',
])

type PlannedDeletion = {
    inventory: LegacySecretInventory
    seen: number
    path: WipePath
    completed: MigrationStepVersions
    chainId: ChainId
    /** Runs the native delete once the gate authorized it; resolves whether anything was deleted. */
    remove: (
        authorization: DeleteAuthorization,
        plan: Extract<LegacySecretPlan, { status: 'ready' }>,
    ) => Promise<boolean>
}

const deleteAgainstProof = async ({
    inventory,
    seen,
    path,
    completed,
    chainId,
    remove,
}: PlannedDeletion): Promise<WipeResolution> => {
    const gate = useMigrationGateStore.getState()
    const plan = planLegacySecretDeletion(inventory, chainId)
    if (plan.status === 'blocked') {
        if (REMEMBERED_REASONS.has(plan.reason)) {
            gate.setLegacyWipeBlock({
                versions: completed,
                addresses: plan.addresses,
            })
        }
        return {
            outcome: plan.reason,
            path,
            counts: {
                seen,
                ...(plan.addresses.length > 0
                    ? { refused: plan.addresses.length }
                    : {}),
            },
        }
    }

    let deleted = false
    let isOutOfScope = false
    const result = await deleteVerified({
        mechanism: 'legacy-wipe',
        migrationId: migrationId(WIPE_MIGRATION_IDS[path]),
        secrets: readValue(plan.proofs),
        remove: async authorization => {
            try {
                deleted = await remove(authorization, plan)
            } catch (err) {
                isOutOfScope = err instanceof LegacyWipeOutOfScopeError
                throw err
            }
        },
    })
    switch (result.outcome) {
        case 'applied': {
            gate.setLegacyWipeBlock(null)
            const counts = {
                seen,
                changed: result.proved,
                skipped: plan.discarded,
            }
            if (path === 'store') return { outcome: 'wiped', path, counts }
            return {
                outcome: deleted ? 'orphaned-secrets-wiped' : 'no-legacy-data',
                path,
                counts,
            }
        }
        case 'skipped': {
            return { outcome: 'no-legacy-data', path }
        }
        case 'refused': {
            if (REMEMBERED_REFUSALS.has(result.reason)) {
                gate.setLegacyWipeBlock({ versions: completed, addresses: [] })
            }
            return {
                outcome: 'gate-refused',
                path,
                gateReason: result.reason,
                counts: { seen, refused: 1 },
            }
        }
        case 'failed': {
            // Native found a secret the proofs do not cover, which no retry changes, and refused before deleting anything.
            if (isOutOfScope) {
                gate.setLegacyWipeBlock({ versions: completed, addresses: [] })
                return {
                    outcome: 'unscoped-secrets',
                    path,
                    counts: { seen, refused: 1 },
                }
            }
            return { outcome: 'delete-failed', path, counts: { seen } }
        }
    }
}

const rememberPayloadBlock = (
    block: PayloadBlock,
    completed: MigrationStepVersions,
): void => {
    if (!block.isLasting) return
    useMigrationGateStore.getState().setLegacyWipeBlock({
        versions: completed,
        addresses: [],
        unprovenAddresses: block.unprovenAddresses,
        passkeys: block.passkeys,
    })
}

const wipeStore = async (
    migration: MigrationService,
    chainId: ChainId,
    completed: MigrationStepVersions,
): Promise<WipeResolution> => {
    let data: LegacyMigrationData
    try {
        data = await migration.getLegacyData()
    } catch (err) {
        if (err instanceof LegacyStoreReadError) {
            return { outcome: 'store-unread', path: 'store' }
        }
        throw err
    }
    try {
        const seen = data.accounts.length + data.undecodableAccounts.length
        const payloadBlock = await findPayloadBlock(data, chainId)
        if (payloadBlock !== null) {
            rememberPayloadBlock(payloadBlock, completed)
            return {
                outcome: payloadBlock.reason,
                path: 'store',
                counts: {
                    seen,
                    ...(payloadBlock.refused > 0
                        ? { refused: payloadBlock.refused }
                        : {}),
                },
            }
        }
        // Only the stores the read covered: a store it did not look at may hold accounts.
        const storeLocations = (data.reads?.storeCandidates ?? [])
            .filter(candidate => candidate.accountCount.status === 'read')
            .map(candidate => candidate.location)
        return await deleteAgainstProof({
            inventory: legacySecretInventoryOf(data),
            seen,
            path: 'store',
            completed,
            chainId,
            remove: async (authorization: DeleteAuthorization, plan) => {
                await migration.wipeLegacyData(authorization, {
                    secrets: plan.refs,
                    storeLocations,
                })
                return true
            },
        })
    } finally {
        scrubLegacyPayloadSecrets(data)
    }
}

const wipeOrphans = async (
    migration: MigrationService,
    chainId: ChainId,
    completed: MigrationStepVersions,
): Promise<WipeResolution> => {
    const orphans = await migration.getOrphanedLegacySecrets()
    if (orphans.status === 'absent') {
        return { outcome: 'no-legacy-data', path: 'orphaned-secrets' }
    }
    if (orphans.status === 'failed') {
        return { outcome: 'store-unread', path: 'orphaned-secrets' }
    }
    const inventory = orphans.value
    try {
        return await deleteAgainstProof({
            inventory,
            seen: inventory.accountKeys.length + inventory.hdWallets.length,
            path: 'orphaned-secrets',
            completed,
            chainId,
            remove: (authorization: DeleteAuthorization, plan) =>
                migration.wipeOrphanedLegacySecrets(authorization, plan.refs),
        })
    } finally {
        scrubLegacySecretInventory(inventory)
    }
}

const resolveAndWipe = async (
    migration: MigrationService,
    chainId: ChainId,
): Promise<WipeResolution> => {
    let path: WipePath = 'store'
    try {
        if (!isLegacyWipeAllowed()) return { outcome: 'disabled', path }
        path = (await migration.hasLegacyData()) ? 'store' : 'orphaned-secrets'
        // A failed load leaves the defaults in place and still reads as hydrated.
        if (
            !(await accountsHydrated()) ||
            !isAccountsStoreTrustedForDeletion()
        ) {
            return { outcome: 'accounts-not-hydrated', path }
        }
        // Until its metadata loads, every key would read as missing.
        await getKeystore().ready
        const completed = await resolveCompletedStepVersions(migration)
        // The orphan wipe has no import to wait for: its proof is the persisted results, and none deletes nothing.
        if (
            path === 'store' &&
            pendingStepsFromVersions(completed).length > 0
        ) {
            return { outcome: 'steps-pending', path }
        }
        const { legacyWipeBlock, stepsWithoutData } =
            useMigrationGateStore.getState()
        // Its source may read again on a later launch; both paths wait, since a store that looks gone may be one that did not read.
        if (Object.keys(stepsWithoutData).length > 0) {
            return { outcome: 'steps-pending', path }
        }
        // Reading the payload brings every legacy secret into the JS heap as
        // base64 strings that can't be zeroed, so a refused wipe is retried
        // only once something that refused it has changed.
        if (isStillBlocked(legacyWipeBlock, completed, chainId)) {
            return { outcome: 'still-blocked', path }
        }
        return path === 'store'
            ? await wipeStore(migration, chainId, completed)
            : await wipeOrphans(migration, chainId, completed)
    } catch (err) {
        logger.error('[Migration] legacy data wipe failed', {
            error: toError(err),
        })
        return { outcome: 'failed', path }
    }
}
