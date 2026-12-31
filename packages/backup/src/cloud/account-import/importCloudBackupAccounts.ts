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
    DuplicateAccountError,
    hasCustody,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { logger, toError, type Optional } from '@perawallet/wallet-core-shared'
import { backupAdapterFor } from '../../chain-adapter'
import { BackupAccountType } from '../models'
import type { PulledAccount } from '../restore/pullBackupItems'
import {
    discoverOwedChains,
    oweChainDiscovery,
} from '../sync/discoverOwedChains'
import {
    BackupSyncAbortedError,
    type ImportProgressFn,
    type ImportSummary,
} from '../sync/types'
import { createsAccount, groupByAccount } from './accountGroups'
import {
    chainOf,
    givesWayTo,
    holderOf,
    importAccountEntry,
    restoreStampOf,
} from './importAccountEntry'
import { importSeeds } from './importSeeds'
import type { CloudBackupImportDeps, ImportContext } from './types'

type ImportFailure = ImportSummary['failed'][number]

/**
 * One account can fail twice — a corrupt seed in the pre-pass, then its
 * HD child with "no parent seed". Keeps the first, which is more specific.
 */
const dedupeFailuresByAddress = (
    failures: ImportFailure[],
): ImportFailure[] => {
    const seen = new Set<string>()
    return failures.filter(failure => {
        if (seen.has(failure.address)) return false
        seen.add(failure.address)
        return true
    })
}

/**
 * Builders stamp what they write as created; an entry from a record that
 * carries enablement is restamped here, once its group is in.
 */
const stampRestoredEntries = (
    context: ImportContext,
    accountId: string,
    chainIds: readonly ChainId[],
): void => {
    const holder = context
        .store()
        .accounts.find(account => account.id === accountId)
    if (!holder || chainIds.length === 0) return
    const enabledAt = Date.now()
    const chains = { ...holder.chains }
    for (const chainId of chainIds) {
        const entry = chains[chainId]
        if (entry)
            chains[chainId] = { ...entry, enabledAt, enabledBy: 'restore' }
    }
    context.store().writeAccountOverWatch({ ...holder, chains })
}

const importBatch = async (
    context: ImportContext,
    pulled: PulledAccount[],
    onProgress?: ImportProgressFn,
): Promise<ImportSummary> => {
    const groups = groupByAccount(pulled)
    // Progress counts wallet accounts, not backup entries: one account on ten
    // chains is "1 of 1", not "10 of 10".
    const total = groups.filter(createsAccount).length
    let done = 0
    onProgress?.(0, total)
    const { seedKeyIdByFirstDerivedAddress, failures } = await importSeeds(
        context,
        groups.flat(),
    )
    const summary: ImportSummary = {
        imported: 0,
        skippedDuplicate: 0,
        failed: [...failures],
    }

    for (const entries of groups) {
        // A watch account joins only another: one that signs may hold just one
        // of its chains, and the rest would each become an account.
        const isWatchGroup = entries.every(
            ({ addressPayload }) =>
                addressPayload.type === BackupAccountType.watch,
        )
        const canJoin = (holder: Optional<WalletAccount>): boolean =>
            holder !== undefined &&
            (!isWatchGroup || hasCustody(holder, 'watch'))
        // Any entry the wallet already holds names the account, wherever the
        // record lists it. Kept by id: each entry can rename or extend the
        // account, and a join spreads the copy it is handed.
        const holders = entries
            .map(account => holderOf(context, account))
            .filter(canJoin)
        let groupHolderId = (
            holders.find(held => held && !hasCustody(held, 'watch')) ??
            holders[0]
        )?.id
        const knownHolder = holders.find(held => held?.id === groupHolderId)
        const isRemovedHere = (account: PulledAccount): boolean =>
            account.wasHeld === true &&
            knownHolder !== undefined &&
            !givesWayTo(knownHolder, account) &&
            !holderOf(context, account)
        const restoredChains: ChainId[] = []
        let hasRestoredEntry = false
        const reportStored = (isWhole: boolean) => {
            if (entries.some(account => holderOf(context, account)))
                context.storedGroups.set(entries[0].group, isWhole)
        }
        for (const account of entries) {
            context.abortIfStopped()
            if (isRemovedHere(account)) continue
            const groupHolder = context
                .store()
                .accounts.find(held => held.id === groupHolderId)
            try {
                summary.imported += await importAccountEntry(
                    context,
                    account,
                    seedKeyIdByFirstDerivedAddress,
                    groupHolder,
                )
                hasRestoredEntry = true
                if (restoreStampOf(account.addressPayload) === 'restore') {
                    restoredChains.push(chainOf(context, account))
                }
            } catch (error) {
                if (error instanceof BackupSyncAbortedError) {
                    reportStored(false)
                    throw error
                }
                if (error instanceof DuplicateAccountError) {
                    summary.skippedDuplicate += 1
                } else {
                    const reason = toError(error).message
                    logger.warn(
                        'importCloudBackupAccounts: failed to import account',
                        { address: account.address, reason },
                    )
                    summary.failed.push({ address: account.address, reason })
                }
            }
            // An account already here can replace the watch account named above.
            const isHolderHeld = context
                .store()
                .accounts.some(held => held.id === groupHolderId)
            if (!isHolderHeld) {
                groupHolderId = [holderOf(context, account)].find(canJoin)?.id
            }
            // An account already on the device restored nothing, so it is left
            // to the probes it had when it was added.
            if (groupHolderId !== undefined && hasRestoredEntry)
                oweChainDiscovery(groupHolderId)
            reportStored(false)
        }
        if (groupHolderId !== undefined && hasRestoredEntry) {
            stampRestoredEntries(context, groupHolderId, restoredChains)
        }
        reportStored(
            !entries.some(({ address }) =>
                summary.failed.some(failure => failure.address === address),
            ),
        )
        if (createsAccount(entries)) {
            done += 1
            onProgress?.(done, total)
        }
    }

    // Sequential, and after every group: a probe enables chains on an account
    // the rest of the batch could otherwise still be joining entries to.
    await discoverOwedChains(
        {
            listAccounts: () => context.store().accounts,
            discoverChains: accountId =>
                context.store().discoverChains(accountId),
        },
        context.isStopped,
    )

    summary.failed = dedupeFailuresByAddress(summary.failed)
    return summary
}

export const importCloudBackupAccounts = async (
    deps: CloudBackupImportDeps,
    accounts: PulledAccount[],
    onProgress?: ImportProgressFn,
    isAborted?: () => boolean,
): Promise<ImportSummary> => {
    const storedGroups = new Map<string, boolean>()
    const isStopped = () => isAborted?.() ?? false
    // Resolved before the seed pre-pass so a build without the chain's adapter
    // refuses the whole restore instead of half-importing it.
    const summary = await importBatch(
        {
            ...deps,
            adapter: backupAdapterFor(deps.scope.chainId),
            isStopped,
            abortIfStopped: () => {
                if (isStopped()) throw new BackupSyncAbortedError(storedGroups)
            },
            storedGroups,
        },
        accounts,
        onProgress,
    )
    // A wallet can arrive after the passkeys whose PRF secret it roots.
    if (summary.imported > 0) {
        await deps.restorePasskeyPrfRoots(deps.scope.chainId)
    }
    return summary
}
