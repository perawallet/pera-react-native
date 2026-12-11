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
    chainAccountOf,
    isAccountsStoreTrustedForDeletion,
    isNamedByPreservedRecord,
    isWatchAccount,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    isFailed,
    isRead,
    logger,
    migrationId,
    reportMigrationOutcome,
    toError,
    type MigrationCounts,
    type MigrationOutcomeResult,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type {
    LegacyAccount,
    LegacyMigrationData,
    MigrationService,
    MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import { getKeystore } from '@perawallet/wallet-extension-provider'
import { useMigrationGateStore, type LegacyWipeBlock } from '../store'
import { isLegacyWipeAllowed } from './isLegacyWipeAllowed'
import { holdsLegacyAccountKey } from './legacyAccountKey'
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
    | 'undecodable-accounts'
    | 'keys-held-as-watch'
    | 'keys-missing-from-keystore'
    | 'keyed-account-removed'
    | 'failed'

type BlockingReason = Extract<
    LegacyWipeOutcome,
    | 'undecodable-accounts'
    | 'keys-held-as-watch'
    | 'keys-missing-from-keystore'
    | 'keyed-account-removed'
>

type WipeBlockFinding = {
    reason: BlockingReason
    addresses: string[]
    /** How many keyed accounts block the wipe; for `undecodable-accounts`, the unreadable records. */
    refused: number
}

type WipeResolution = {
    outcome: LegacyWipeOutcome
    counts?: Partial<MigrationCounts>
}

// A key that could not be read may still be there, so it counts as held.
const hasSigningMaterial = (account: LegacyAccount): boolean =>
    isFailed(account.secretKey) ||
    (isRead(account.secretKey) && account.secretKey.value.length > 0) ||
    account.hdSeedId !== null

const migratedAccountsByAddress = (
    chainId: ChainId,
): Map<string, WalletAccount> => {
    const byAddress = new Map<string, WalletAccount>()
    for (const account of useAccountsStore.getState().accounts) {
        const address = chainAccountOf(account, chainId)?.address
        if (address) byAddress.set(address, account)
    }
    return byAddress
}

const accountBlockReason = (
    address: string,
    migrated: Optional<WalletAccount>,
    chainId: ChainId,
): Nullable<BlockingReason> => {
    if (!migrated || isWatchAccount(migrated)) {
        const { removedKeyAddresses } = useMigrationGateStore.getState()
        // A record the store could not decode may still be this address's account.
        if (
            removedKeyAddresses.includes(address) &&
            !isNamedByPreservedRecord(
                address,
                useAccountsStore.getState().preservedRecords,
            )
        ) {
            return null
        }
        return migrated ? 'keys-held-as-watch' : 'keyed-account-removed'
    }
    return holdsLegacyAccountKey(
        chainAccountOf(migrated, chainId)?.keyPairId,
        migrated.custody.kind === 'local' && migrated.custody.seed === 'bip39',
    )
        ? null
        : 'keys-missing-from-keystore'
}

const findBlock = (
    data: LegacyMigrationData,
    chainId: ChainId,
): Nullable<WipeBlockFinding> => {
    // The import goes ahead on address_database alone when the pre-6 blob
    // fails to read, so the blob is kept for whatever only it still holds.
    const preSixxAccounts = data.reads?.android?.preSixxAccounts
    if (preSixxAccounts && isFailed(preSixxAccounts)) {
        return { reason: 'undecodable-accounts', addresses: [], refused: 1 }
    }
    // A future decoder fix can only recover these from the legacy store.
    if (data.undecodableAccounts.length > 0) {
        return {
            reason: 'undecodable-accounts',
            addresses: [],
            refused: data.undecodableAccounts.length,
        }
    }
    const byAddress = migratedAccountsByAddress(chainId)
    let reason: Nullable<BlockingReason> = null
    const addresses: string[] = []
    for (const legacy of data.accounts) {
        if (!hasSigningMaterial(legacy)) continue
        const accountReason = accountBlockReason(
            legacy.address,
            byAddress.get(legacy.address),
            chainId,
        )
        if (accountReason === null) continue
        addresses.push(legacy.address)
        if (reason !== 'keys-held-as-watch') reason = accountReason
    }
    return reason === null
        ? null
        : { reason, addresses, refused: addresses.length }
}

// Checks only the accounts store and keystore, never the legacy payload.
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
    if (block.addresses.length === 0) return true
    const byAddress = migratedAccountsByAddress(chainId)
    return block.addresses.some(
        address =>
            accountBlockReason(address, byAddress.get(address), chainId) !==
            null,
    )
}

/**
 * Deletes the Pera 6 store (keys, HD entropy, PIN) once every migration step
 * is at its target version and nothing in it is still needed to recover an
 * account. With no store, deletes any Pera 6 secrets it left behind. Never
 * throws: any failure leaves the data for the next launch. While the remote
 * wipe flag is off it does nothing and returns `'disabled'`.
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
    'undecodable-accounts': { outcome: 'refused', reason: 'source-unread' },
    'keys-held-as-watch': { outcome: 'refused', reason: 'no-replacement' },
    'keys-missing-from-keystore': {
        outcome: 'refused',
        reason: 'no-replacement',
    },
    'keyed-account-removed': { outcome: 'refused', reason: 'no-replacement' },
    'still-blocked': { outcome: 'refused', reason: 'refused-earlier' },
    failed: { outcome: 'failed', reason: 'threw' },
}

const reportLegacyWipe = ({ outcome, counts }: WipeResolution): void => {
    const result = LEGACY_WIPE_RESULTS[outcome]
    if (result === null) return
    try {
        reportMigrationOutcome({
            mechanism: 'legacy-wipe',
            migrationId: migrationId(
                outcome === 'orphaned-secrets-wiped'
                    ? 'legacy-wipe/orphaned-secrets'
                    : 'legacy-wipe/store',
            ),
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

const resolveAndWipe = async (
    migration: MigrationService,
    chainId: ChainId,
): Promise<WipeResolution> => {
    try {
        if (!isLegacyWipeAllowed()) return { outcome: 'disabled' }
        if (!(await migration.hasLegacyData())) {
            return {
                outcome: (await migration.wipeOrphanedLegacySecrets())
                    ? 'orphaned-secrets-wiped'
                    : 'no-legacy-data',
            }
        }
        // A failed load leaves the defaults in place and still reads as hydrated.
        if (
            !(await accountsHydrated()) ||
            !isAccountsStoreTrustedForDeletion()
        ) {
            return { outcome: 'accounts-not-hydrated' }
        }
        // Until its metadata loads, every key would read as missing.
        await getKeystore().ready
        const completed = await resolveCompletedStepVersions(migration)
        if (pendingStepsFromVersions(completed).length > 0) {
            return { outcome: 'steps-pending' }
        }
        const gate = useMigrationGateStore.getState()
        // Reading the payload brings every legacy secret into the JS heap as
        // base64 strings that can't be zeroed, so a refused wipe is retried
        // only once something that refused it has changed.
        if (isStillBlocked(gate.legacyWipeBlock, completed, chainId)) {
            return { outcome: 'still-blocked' }
        }

        const data = await migration.getLegacyData()
        let block: Nullable<WipeBlockFinding>
        let seen: number
        try {
            block = findBlock(data, chainId)
            seen = data.accounts.length + data.undecodableAccounts.length
        } finally {
            scrubLegacyPayloadSecrets(data)
        }
        if (block !== null) {
            gate.setLegacyWipeBlock({
                versions: completed,
                addresses: block.addresses,
            })
            return {
                outcome: block.reason,
                counts: { seen, refused: block.refused },
            }
        }

        await migration.wipeLegacyData()
        gate.setLegacyWipeBlock(null)
        return { outcome: 'wiped', counts: { seen } }
    } catch (err) {
        logger.error('[Migration] legacy data wipe failed', {
            error: toError(err),
        })
        return { outcome: 'failed' }
    }
}
