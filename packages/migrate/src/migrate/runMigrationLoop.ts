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
    isDelegatedAccount,
    isWatchAccount,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    isRead,
    logger,
    toError,
    type Nullable,
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import type {
    LegacyAccount,
    LegacyHDWallet,
    LegacyUndecodableAccount,
} from '@perawallet/wallet-extension-platform'
import {
    addKeylessAccountToStore,
    applyAllLegacyMetadata,
    applyLegacyAccountOrder,
    markLegacyBackedUpAccounts,
    migratedAddressOf,
    removeAccountFromStore,
} from './accountStoreOps'
import { migrationChainAdapters } from '../chain-adapter'
import { walletAccountHoldsLegacyKey } from './legacyAccountKey'
import { LegacyKeyUnreadError, unreadLegacyKeyReason } from './legacyKeyUnread'
import { migrationAccountKindOf } from './migrationAccountKind'
import { useMigrationGateStore } from '../store'
import type {
    ImportedHdRoot,
    LegacyAccountImportResult,
    MigratedAccountPair,
    MigrationFailureCause,
    MigrationResult,
    MigrationRunOptions,
} from './types'

export type RunMigrationLoopArgs = MigrationRunOptions & {
    accounts: LegacyAccount[]
    hdSeeds: LegacyHDWallet[]
    undecodableAccounts?: LegacyUndecodableAccount[]
    /**
     * True when the accounts step is re-running for an already-migrated user
     * (recorded accounts version >= 1). On a re-run the legacy Pera 6 ordering
     * must NOT be re-applied — doing so would wipe any reordering the user made
     * post-migration. First runs (undefined/false) still apply it.
     */
    isRerun?: boolean
}

export const runMigrationLoop = async (
    args: RunMigrationLoopArgs,
): Promise<MigrationResult> => {
    const { chainId } = args
    const adapter = migrationChainAdapters.get(chainId)
    const addressOf = (account: WalletAccount) =>
        migratedAddressOf(account, chainId)
    const findStored = (address: string) =>
        useAccountsStore.getState().accounts.find(a => addressOf(a) === address)
    const summary: MigrationResult = {
        imported: 0,
        skipped: 0,
        failed: [],
        downgraded: 0,
        importedByKind: {},
        results: {},
    }
    // The first result for an address stands: a duplicate legacy row must not
    // turn a failure into a verified skip.
    const record = (address: string, result: LegacyAccountImportResult) => {
        summary.results[address] ??= result
    }
    const skip = (address: string, result: LegacyAccountImportResult) => {
        summary.skipped += 1
        record(address, result)
    }
    const fail = (
        account: Pick<LegacyAccount, 'address' | 'name'>,
        reason: string,
        cause: MigrationFailureCause,
    ) => {
        // A duplicate legacy row for the same address is one failed wallet.
        if (!summary.failed.some(f => f.address === account.address)) {
            summary.failed.push({
                address: account.address,
                name: account.name,
                reason,
                cause,
            })
        }
        summary.results[account.address] = 'failed'
    }
    const existingAddresses = new Set(
        useAccountsStore.getState().accounts.map(addressOf),
    )
    const removedAddresses = new Set(
        useMigrationGateStore.getState().removedAccountAddresses,
    )
    const hdSeedsById = new Map(args.hdSeeds.map(w => [w.walletId, w]))
    const importedHdRoots = new Map<string, ImportedHdRoot>()
    const pendingMetadata: MigratedAccountPair[] = []

    for (const account of orderForImport(
        args.accounts,
        adapter.isKeylessAccount,
    )) {
        // When this iteration removes a record to reconcile it, keep the
        // removed record so a failed reimport can restore it instead of
        // orphaning the user's visible account.
        let removedForReconcile: Nullable<WalletAccount> = null
        // A manual watch-only re-add does not invite migration to restore its key.
        if (removedAddresses.has(account.address)) {
            skip(account.address, 'skipped-removed')
            continue
        }
        const isKeyless = adapter.isKeylessAccount(account)
        const existing = existingAddresses.has(account.address)
            ? findStored(account.address)
            : undefined
        if (existingAddresses.has(account.address) && existing === undefined) {
            // The store no longer has a record for an address it held at the start of the run.
            skip(account.address, 'skipped-existing-verified')
            continue
        }
        if (existing !== undefined) {
            if (isKeyless || walletAccountHoldsLegacyKey(existing, chainId)) {
                if (
                    isWatchAccount(existing) &&
                    !isDelegatedAccount(existing, chainId) &&
                    account.authAddress !== null
                ) {
                    adapter.recordLegacyAuthority(account)
                }
                skip(account.address, 'skipped-existing-verified')
                continue
            }
            if (
                !hasReadableLegacyKey(
                    account,
                    hdSeedsById,
                    args.hasSeedWithEntropy,
                )
            ) {
                // Leave the record as it is: it may be the only copy the user can see.
                if (isKeyAbsent(account)) {
                    // A missing key never reappears, so retrying every launch
                    // would only fail; the wipe still sees it was not proven.
                    record(account.address, 'carried-over-without-key')
                    continue
                }
                const reason = unreadKeyReason(account, hdSeedsById)
                logger.error(
                    'Existing account has no key and its Pera 6 key is unread',
                    { address: account.address, reason },
                )
                fail(account, `[existing] LegacyKeyUnreadError: ${reason}`, {
                    kind: 'unread',
                    reason,
                })
                continue
            }
            // The record has no key in the keystore (an earlier build imported
            // it as watch, or its key was lost); reimport now that Pera 6's is
            // readable.
            removeAccountFromStore(existing.id)
            existingAddresses.delete(account.address)
            removedForReconcile = existing
        }

        try {
            const { account: created, isDowngradedToWatch } =
                await adapter.migrateAccount({
                    account,
                    hdSeedsById,
                    importedHdRoots,
                    importAccount: args.importAccount,
                    createHdWalletAccount: args.createHdWalletAccount,
                    createHDWalletKey: args.createHDWalletKey,
                    hasSeedWithEntropy: args.hasSeedWithEntropy,
                })
            const isWithoutKey = isKeyless || isDowngradedToWatch
            if (
                !isWithoutKey &&
                !walletAccountHoldsLegacyKey(created, chainId)
            ) {
                // Never report a key-bearing account as carried over on the
                // strength of the import call alone.
                removeAccountFromStore(created.id)
                throw new Error('Imported account key is not in the keystore')
            }
            if (
                account.authAddress !== null &&
                !isDelegatedAccount(created, chainId)
            ) {
                // Key-bearing imports (incl. the reconcile reimport above)
                // don't record the legacy authAddress themselves. Do it here so
                // an account that delegates its signing is never presented as
                // directly-signable before the first sync sees it.
                adapter.recordLegacyAuthority(account)
            }
            existingAddresses.add(addressOf(created))
            pendingMetadata.push({ created, legacy: account })
            summary.imported += 1
            record(
                account.address,
                isWithoutKey
                    ? 'carried-over-without-key'
                    : 'carried-over-with-key',
            )
            if (isDowngradedToWatch) summary.downgraded += 1
            const kind = migrationAccountKindOf(created)
            summary.importedByKind[kind] =
                (summary.importedByKind[kind] ?? 0) + 1
        } catch (e) {
            // allow-swallow: recorded through `fail` below, and the removed record is restored
            if (removedForReconcile !== null) {
                // Restore the record we removed for reconciliation so a
                // transient reimport failure never leaves the user's account
                // permanently gone; it will be retried next launch.
                addKeylessAccountToStore(removedForReconcile)
                existingAddresses.add(addressOf(removedForReconcile))
            }
            const route = adapter.classifyAccountRoute(account)
            const errorName = e instanceof Error ? e.name : 'Unknown'
            const errorMessage = toError(e).message
            logger.error('Legacy account migration failed', {
                address: account.address,
                route,
                error: e,
            })
            fail(
                account,
                `[${route}] ${errorName}: ${errorMessage}`,
                e instanceof LegacyKeyUnreadError
                    ? { kind: 'unread', reason: e.reason }
                    : { kind: 'threw' },
            )
        }
    }

    for (const undecodable of args.undecodableAccounts ?? []) {
        if (removedAddresses.has(undecodable.address)) {
            skip(undecodable.address, 'skipped-removed')
            continue
        }
        const existing = existingAddresses.has(undecodable.address)
            ? findStored(undecodable.address)
            : undefined
        if (
            existing !== undefined &&
            walletAccountHoldsLegacyKey(existing, chainId)
        ) {
            skip(undecodable.address, 'skipped-existing-verified')
            continue
        }
        logger.error('Legacy account undecodable; recording as failure', {
            address: undecodable.address,
        })
        fail(undecodable, `[undecodable] ${undecodable.error}`, {
            kind: 'unread',
            reason: 'corrupt',
        })
    }

    applyAllLegacyMetadata(pendingMetadata, chainId)
    markLegacyBackedUpAccounts(pendingMetadata, args.markAccountBackedUp)
    // First-run only: on a re-run the store already holds the user's own
    // ordering (incl. Pera-7-native accounts), and reapplying the legacy Pera 6
    // order would clobber it.
    if (!args.isRerun) applyLegacyAccountOrder(args.accounts, chainId)

    return summary
}

const unreadKeyReason = (
    account: LegacyAccount,
    hdSeedsById: Map<string, LegacyHDWallet>,
): ReadFailureReason => {
    if (account.hdSeedId === null) {
        return unreadLegacyKeyReason(account.secretKey)
    }
    // A missing wallet matches what the fresh-import path reports.
    const wallet = hdSeedsById.get(account.hdSeedId)
    return wallet ? unreadLegacyKeyReason(wallet.entropy) : 'corrupt'
}

const isKeyAbsent = (account: LegacyAccount): boolean =>
    account.hdSeedId === null && account.secretKey.status === 'absent'

// An HD account is readable only when the reimport could rebuild it: its seed
// is already in the keystore or its entropy reads, and the key entry exists.
const hasReadableLegacyKey = (
    account: LegacyAccount,
    hdSeedsById: Map<string, LegacyHDWallet>,
    hasSeedWithEntropy: (seedId: string) => boolean,
): boolean => {
    if (account.hdSeedId === null) {
        return isRead(account.secretKey) && account.secretKey.value.length > 0
    }
    const wallet = hdSeedsById.get(account.hdSeedId)
    if (!wallet?.keys.some(k => k.address === account.address)) return false
    return (
        hasSeedWithEntropy(wallet.walletId) ||
        (isRead(wallet.entropy) && wallet.entropy.value.length > 0)
    )
}

const orderForImport = (
    accounts: LegacyAccount[],
    isKeylessAccount: (account: LegacyAccount) => boolean,
): LegacyAccount[] => {
    const keyBearing: LegacyAccount[] = []
    const keylessIndependent: LegacyAccount[] = []
    const multisig: LegacyAccount[] = []

    for (const account of accounts) {
        if (account.joint !== null) multisig.push(account)
        else if (isKeylessAccount(account)) keylessIndependent.push(account)
        else keyBearing.push(account)
    }

    return [...keyBearing, ...keylessIndependent, ...multisig]
}
