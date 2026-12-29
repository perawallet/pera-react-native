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
    hasCustody,
    hdIndexOf,
    isAccountsStoreTrustedForDeletion,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { logger, toError } from '@perawallet/wallet-core-shared'
import { batchUpsertItems, deleteItem, readItems } from '../api'
import { decryptItemPayload } from '../crypto/itemPayload'
import {
    isAccountHeldWithSecret,
    isAccountLeftOut,
    isLegacyItemKey,
    type SyncState,
} from '../models'
import { applyDeltas } from './applyDeltas'
import { buildLocalContactItems } from './buildLocalContactItems'
import {
    buildLocalItems,
    refreshRecordsForPush,
    withGoneTombstones,
    withHeldChains,
    withTrackedRecords,
} from './buildLocalItems'
import { buildLocalPasskeyItems } from './buildLocalPasskeyItems'
import { pushDirty } from './pushDirty'
import { readableBackupChains } from './backupChains'
import { isImportRetryDue } from './importRetry'
import {
    fetchDeltaOrRebuild,
    fetchManifestOrNull,
    unreadAccountDeltas,
    withAccountRecordsUnread,
} from './rebuildFromManifest'
import { reconcile } from './reconcile'
import { reconcileLocalSettings } from './reconcileSettings'
import { forgetReturnedTombstones } from './reviewActions'
import { accountBackupAddresses } from './serializeAccountItems'
import { BackupPushIncompleteError, BackupSyncAbortedError } from './types'
import type { LocalItem, LocalSnapshot, SyncEngineDeps } from './types'

const abortIfStopped = (deps: SyncEngineDeps): void => {
    if (deps.isAborted()) throw new BackupSyncAbortedError()
}

const sameChains = (
    stored: readonly string[] | undefined,
    current: readonly string[],
): boolean =>
    (stored ?? []).length === current.length &&
    current.every((chainId, index) => stored?.[index] === chainId)

/** Only edits to what the backup already holds: an item it never took may be
 *  gone from the device by the next run, and a legacy backup takes none. */
const withEditsOf = (state: SyncState, reconciled: SyncState): SyncState => ({
    ...state,
    items: {
        ...state.items,
        ...Object.fromEntries(
            Object.entries(reconciled.items).filter(
                ([, item]) => item.knownVer > 0,
            ),
        ),
    },
})

const hasPendingWork = (state: SyncState): boolean =>
    Object.values(state.items).some(i => i.isDirty || i.pendingDelete)

/** Whether a skipped account's key is one the backup should hold and does not.
 *  A key gone for good would otherwise keep every later sync incomplete. */
const isMissedBy = (state: SyncState, account: WalletAccount): boolean => {
    const addresses = accountBackupAddresses(account)
    return (
        hasCustody(account, 'local') &&
        addresses.length > 0 &&
        !isAccountHeldWithSecret(state, addresses) &&
        !isAccountLeftOut(state, addresses, hdIndexOf(account) !== undefined)
    )
}

/** Full pull + push. `now` is injected for deterministic tests. Throws on a hard
 *  network/transport failure (caller records FAILED + backs off); on success the
 *  returned state carries lastSyncResult = 'SUCCESS', or 'INCOMPLETE' when an
 *  account's key could not be read and the backup lacks it. */
export const syncBackup = async (
    deps: SyncEngineDeps,
    stored: SyncState,
    now: number = Date.now(),
): Promise<SyncState> => {
    // Read with the list it vouches for: the store can load during this run.
    const isAccountsListTrusted = isAccountsStoreTrustedForDeletion()
    // 1. Reconcile local first so the short-circuit below is accurate.
    const accounts = await buildLocalItems(deps.listAccounts(), account => {
        abortIfStopped(deps)
        return deps.serializeAccount(account)
    })
    if (accounts.skipped > 0) {
        logger.warn('syncBackup: accounts skipped, deletions deferred', {
            skipped: accounts.skipped,
        })
    }
    const noteGone = (each: SyncState): SyncState =>
        isAccountsListTrusted ? withGoneTombstones(each, accounts) : each
    const state = forgetReturnedTombstones(stored, accounts.items)
    const finish = (final: SyncState): SyncState =>
        accounts.skippedAccounts.some(account => isMissedBy(final, account))
            ? { ...final, lastSyncResult: 'INCOMPLETE' }
            : { ...final, lastSyncedAt: now, lastSyncResult: 'SUCCESS' }
    // Outside the catch below, which would swallow the abort: the sweep reads
    // every owning seed's entropy.
    abortIfStopped(deps)
    // A KMS/biometric failure here must not block accounts and contacts from
    // pushing; reconcile treats a missing item as "not yet re-derived", never
    // as a delete, so skipping passkeys for this cycle is safe.
    const passkeys = await deps.listPasskeys().catch(error => {
        logger.warn('syncBackup: listPasskeys failed, skipping passkeys', {
            error: toError(error).message,
        })
        return []
    })
    let passkeyItems: LocalItem[]
    try {
        passkeyItems = buildLocalPasskeyItems(passkeys, now, deps.hashAddress)
    } finally {
        for (const passkey of passkeys) zeroBytes(passkey.privateKey)
    }
    const recordItems = [
        ...accounts.items,
        ...buildLocalContactItems(deps.listContacts(), now, deps.hashAddress),
    ]
    const local: LocalSnapshot = {
        items: [...withTrackedRecords(recordItems, state), ...passkeyItems],
        // Account-only: a contact cannot fail to serialize, and a credential
        // that could not be re-derived never reaches this list.
        skipped: accounts.skipped,
    }
    let next = reconcileLocalSettings(
        noteGone(withHeldChains(reconcile(state, local, now), accounts)),
        deps,
        now,
    )
    deps.onEditsStamped?.(withEditsOf(state, next))

    // 2. Manifest short-circuit.
    const manifest = await fetchManifestOrNull(deps)

    /* A legacy backup's payloads still decrypt, so syncing would import every
     * item and push the same accounts back under hashed keys, doubling it. */
    const legacyKeyCount = Object.keys(manifest?.items ?? {}).filter(
        isLegacyItemKey,
    ).length
    if (legacyKeyCount > 0) {
        logger.warn(
            'syncBackup: backup uses legacy address keys, refusing to sync',
            { legacyKeyCount },
        )
        // The reconciled state is dropped, not returned: committing it would
        // track every local item as dirty work this backup can never accept.
        return { ...state, lastSyncResult: 'FAILED' }
    }

    // Re-read what no delta will mention again: everything skipped, once a
    // chain this client could not read becomes readable, or else a failed
    // import that still has attempts left.
    const readableChains = readableBackupChains()
    const hasNewChains = !sameChains(next.readableChains, readableChains)
    if (hasNewChains)
        next = { ...withAccountRecordsUnread(next), readableChains }
    const unread = unreadAccountDeltas(
        next,
        hasNewChains ? undefined : isImportRetryDue,
    )

    if (
        manifest !== null &&
        manifest.backupGlobalHash === next.lastKnownBackupHash &&
        next.lastSyncedSeq <= manifest.lastSeq &&
        !hasPendingWork(next) &&
        unread.length === 0
    ) {
        return finish(next)
    }

    // 3-4. Fetch + apply remote deltas.
    const {
        deltas: fetchedDeltas,
        state: fetchedState,
        rebuiltThroughSeq,
    } = await fetchDeltaOrRebuild(deps, next, manifest)
    abortIfStopped(deps)
    next = await applyDeltas({
        state: fetchedState,
        // A replay re-reads every unread item already, and `unread` sits at
        // the old cursor, which may be the one being repaired.
        deltas:
            rebuiltThroughSeq === null
                ? [...unread, ...fetchedDeltas]
                : fetchedDeltas,
        deps: {
            backupId: deps.backupId,
            deviceId: deps.deviceId,
            encryptionKey: deps.encryptionKey,
            importAccounts: deps.importAccounts,
            importContacts: deps.importContacts,
            importPasskeys: deps.importPasskeys,
            importSettings: deps.importSettings,
            isAborted: deps.isAborted,
            listAccounts: deps.listAccounts,
            onImported: deps.onImported,
            readItems,
            decrypt: decryptItemPayload,
        },
    })

    // Baselines what the import just wrote, so it is not pushed back as an edit.
    next = reconcileLocalSettings(noteGone(next), deps, now)

    // 5. Push local changes (use the freshly-built local items).
    abortIfStopped(deps)
    const refreshed = refreshRecordsForPush(next, recordItems)
    next = await pushDirty({
        state: refreshed.state,
        localItems: [...refreshed.items, ...passkeyItems],
        deps: {
            backupId: deps.backupId,
            deviceId: deps.deviceId,
            encryptionKey: deps.encryptionKey,
            isAborted: deps.isAborted,
            batchUpsertItems,
            deleteItem,
        },
    }).catch((error: unknown) => {
        throw error instanceof BackupPushIncompleteError
            ? new BackupPushIncompleteError(noteGone(error.state), error.cause)
            : error
    })
    next = noteGone(next)

    // 6. Advance pointers + mark the result.
    return finish({
        ...next,
        lastKnownBackupHash:
            manifest?.backupGlobalHash ?? next.lastKnownBackupHash,
        lastSyncedSeq: Math.max(next.lastSyncedSeq, manifest?.lastSeq ?? 0),
    })
}
