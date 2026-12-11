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
import { migrationAccountKindOf } from './migrationAccountKind'
import { useMigrationGateStore } from '../store'
import type {
    ImportedHdRoot,
    MigratedAccountPair,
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
    const summary: MigrationResult = {
        imported: 0,
        skipped: 0,
        failed: [],
        downgraded: 0,
        importedByKind: {},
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
        // When this iteration removes a watch account to reconcile it, keep the
        // removed record so a failed reimport can restore it instead of
        // orphaning the user's visible account.
        let removedForReconcile: Nullable<WalletAccount> = null
        // A manual watch-only re-add does not invite migration to restore its key.
        if (removedAddresses.has(account.address)) {
            summary.skipped += 1
            continue
        }
        if (existingAddresses.has(account.address)) {
            const existing = useAccountsStore
                .getState()
                .accounts.find(a => addressOf(a) === account.address)
            const hasSigningMaterial =
                (isRead(account.secretKey) &&
                    account.secretKey.value.length > 0) ||
                account.hdSeedId !== null

            if (
                existing !== undefined &&
                isWatchAccount(existing) &&
                hasSigningMaterial
            ) {
                // Earlier migration builds imported this as watch (key was
                // withheld natively); reimport now that the key is present.
                removeAccountFromStore(existing.id)
                existingAddresses.delete(account.address)
                removedForReconcile = existing
            } else {
                if (
                    existing !== undefined &&
                    isWatchAccount(existing) &&
                    !isDelegatedAccount(existing, chainId) &&
                    account.authAddress !== null
                ) {
                    adapter.recordLegacyAuthority(account)
                }
                summary.skipped += 1
                continue
            }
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
            if (
                account.authAddress !== null &&
                !isDelegatedAccount(created, chainId)
            ) {
                // Key-bearing imports (incl. the watch-reconcile reimport
                // above) don't record the legacy authAddress themselves. Do it
                // here so an account that delegates its signing is never
                // presented as directly-signable before the first sync sees it.
                adapter.recordLegacyAuthority(account)
            }
            existingAddresses.add(addressOf(created))
            pendingMetadata.push({ created, legacy: account })
            summary.imported += 1
            if (isDowngradedToWatch) summary.downgraded += 1
            const kind = migrationAccountKindOf(created)
            summary.importedByKind[kind] =
                (summary.importedByKind[kind] ?? 0) + 1
        } catch (e) {
            if (removedForReconcile !== null) {
                // Restore the watch account we removed for reconciliation so a
                // transient reimport failure never leaves the user's account
                // permanently gone; it will be retried next launch.
                addKeylessAccountToStore(removedForReconcile)
                existingAddresses.add(addressOf(removedForReconcile))
            }
            const route = adapter.classifyAccountRoute(account)
            const errorName = e instanceof Error ? e.name : 'Unknown'
            const errorMessage = toError(e).message
            const reason = `[${route}] ${errorName}: ${errorMessage}`
            logger.error('Legacy account migration failed', {
                address: account.address,
                route,
                error: e,
            })
            summary.failed.push({
                address: account.address,
                name: account.name,
                reason,
            })
        }
    }

    for (const undecodable of args.undecodableAccounts ?? []) {
        if (
            existingAddresses.has(undecodable.address) ||
            removedAddresses.has(undecodable.address)
        ) {
            summary.skipped += 1
            continue
        }
        logger.error('Legacy account undecodable; recording as failure', {
            address: undecodable.address,
        })
        summary.failed.push({
            address: undecodable.address,
            name: undecodable.name,
            reason: `[undecodable] ${undecodable.error}`,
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
