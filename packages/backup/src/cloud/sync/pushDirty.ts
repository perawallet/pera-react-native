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
    isNotFoundError,
    logger,
    toError,
    type Nullable,
    type Maybe,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    UpsertResult,
    type BatchUpsertRequest,
    type BatchUpsertResponse,
    type DeleteItemResponse,
} from '../api'
import { encryptItemPayload } from '../crypto/itemPayload'
import {
    cachedRecordSeedReference,
    isAccountKey,
    isContactKey,
    isItemOfKinds,
    isPasskeyItemKey,
    isSecretsItemKey,
    isSettingsItemKey,
    BACKUP_SECRETS_KEY_PREFIX,
    BackupAccountType,
    BackupItemStatus,
    type BackupId,
    type BackupItemKey,
    type DeviceId,
    type SyncItemState,
    type SyncState,
} from '../models'
import { canonicalJson } from './canonicalize'
import { settingsDocumentToPayload } from './settingsDocument'
import { BackupPushIncompleteError, BackupSyncAbortedError } from './types'
import type { LocalItem } from './types'

/** The server writes a batch item by item under the backup's write lock, so an
 *  unbounded batch holds it past the client timeout and blocks every other
 *  write, the backup delete included. */
const UPSERT_BATCH_SIZE = 25

export type PushDirtyDeps = {
    backupId: BackupId
    deviceId: DeviceId
    encryptionKey: Uint8Array
    batchUpsertItems: (
        backupId: BackupId,
        deviceId: DeviceId,
        request: BatchUpsertRequest,
    ) => Promise<BatchUpsertResponse>
    deleteItem: (
        backupId: BackupId,
        deviceId: DeviceId,
        key: BackupItemKey,
    ) => Promise<DeleteItemResponse>
    /** Checked before each delete, which stops further deletes, and before
     *  each upload batch, which drops it even when the stop lands during the
     *  last delete. */
    isAborted: () => boolean
}

type DeleteItemDeps<TResponse> = Pick<
    PushDirtyDeps,
    'backupId' | 'deviceId'
> & {
    deleteItem: (
        backupId: BackupId,
        deviceId: DeviceId,
        key: BackupItemKey,
    ) => Promise<TResponse>
}

/** The server's response, or `null` when it no longer holds the key. It
 *  answers 404 for a key absent from its manifest, such as one that never
 *  finished uploading, and that delete is done: retrying it can only 404 again. */
export const deleteItemIfPresent = async <TResponse>(
    deps: DeleteItemDeps<TResponse>,
    key: BackupItemKey,
): Promise<Nullable<TResponse>> => {
    try {
        return await deps.deleteItem(deps.backupId, deps.deviceId, key)
    } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
    }
}

/** Inject the LWW timestamp into payloads that carry one before encrypting.
 *  Secrets have no `updatedAt` field, so they are deliberately left alone. */
const withUpdatedAt = (item: LocalItem, updatedAt: Maybe<number>): string => {
    const carriesUpdatedAt =
        isAccountKey(item.key) ||
        isContactKey(item.key) ||
        isPasskeyItemKey(item.key)
    const payload =
        carriesUpdatedAt && updatedAt != null
            ? { ...(item.payload as Record<string, unknown>), updatedAt }
            : item.payload
    return canonicalJson(payload)
}

/** Null when there is nothing to send: a local item that is not on this
 *  device right now, or a settings item never reconciled. */
const plaintextFor = (
    key: BackupItemKey,
    tracked: SyncItemState,
    local: Optional<LocalItem>,
): Nullable<string> => {
    if (isSettingsItemKey(key)) {
        return tracked.settingsFields
            ? canonicalJson(settingsDocumentToPayload(tracked.settingsFields))
            : null
    }
    return local ? withUpdatedAt(local, tracked.localUpdatedAt) : null
}

/** Whether the seed filed under `item`'s address belongs to a separate HD
 *  record at that address, so it says nothing about who `item` is. */
const isSeedOfOtherRecord = (
    items: Record<string, SyncItemState>,
    key: BackupItemKey,
    item: SyncItemState,
    secret: SyncItemState,
): boolean => {
    if (secret.accountType !== BackupAccountType.hdSeed) return false
    return Object.entries(items).some(([otherKey, other]) => {
        if (otherKey === key || other.status !== BackupItemStatus.ACTIVE)
            return false
        const seedReference = cachedRecordSeedReference(other.record)
        return (
            seedReference !== null &&
            seedReference === item.address &&
            other.addresses?.includes(seedReference) === true
        )
    })
}

/** Whether `item` is of `kinds`, none of which holds a key, with no secret of
 *  its own filed under it. Another device may have filed a record that does
 *  hold one under the same key, and an older client's watch account may have
 *  replaced the kind on such a record, so a secret outweighs the kind. */
export const isKeylessItemOfKinds = (
    items: Record<string, SyncItemState>,
    key: BackupItemKey,
    item: SyncItemState,
    kinds: ReadonlySet<string>,
): boolean => {
    const secretKey = `${BACKUP_SECRETS_KEY_PREFIX}${key.slice(key.indexOf('/') + 1)}`
    const secret = items[secretKey]
    const hasOwnSecret =
        secret?.status === BackupItemStatus.ACTIVE &&
        !isSeedOfOtherRecord(items, key, item, secret)
    return !hasOwnSecret && isItemOfKinds(item, kinds)
}

/** Whether a delete queued by an account that holds no key now names a record
 *  another device has since filed under the same key for one that does. */
const isNoLongerOwnDelete = (
    items: Record<string, SyncItemState>,
    key: BackupItemKey,
    item: SyncItemState,
    isHere: boolean,
): boolean => {
    // Queued before deletes carried kinds, when removing a watched address
    // also queued the items of the account that signs for it.
    if (!item.pendingDeleteKinds)
        return isHere && (isAccountKey(key) || isSecretsItemKey(key))
    return !isKeylessItemOfKinds(
        items,
        key,
        item,
        new Set(item.pendingDeleteKinds),
    )
}

export const pushDirty = async ({
    state,
    localItems,
    deps,
}: {
    state: SyncState
    localItems: LocalItem[]
    deps: PushDirtyDeps
}): Promise<SyncState> => {
    const items: Record<string, SyncItemState> = { ...state.items }
    const ownSeqs: number[] = []
    const settled = (): SyncState => ({
        ...state,
        items,
        lastSyncedSeq: advanceOverOwnWrites(state.lastSyncedSeq, ownSeqs),
    })
    const localByKey = new Map(localItems.map(i => [i.key, i]))

    // 1. Process pending-delete keys first.
    for (const [key, item] of Object.entries(items)) {
        if (!item.pendingDelete) continue
        const isHere = localByKey.has(key)
        if (isNoLongerOwnDelete(items, key, item, isHere)) {
            // Added back here before the retry ran: its record is this
            // device's to upload, with nothing left to review.
            items[key] = {
                ...item,
                isDirty: isHere && item.isDirty,
                pendingDelete: false,
                pendingImport: !isHere,
            }
            continue
        }
        if (deps.isAborted()) throw new BackupSyncAbortedError()
        try {
            const res = await deleteItemIfPresent(deps, key)
            if (res !== null) ownSeqs.push(res.seq)
            // Tombstone rather than drop: if another device backs this account
            // up again, the returning delta must read as "the user removed
            // this here" and go to review, not as a brand-new item to import.
            items[key] = {
                ...item,
                status: BackupItemStatus.IGNORED,
                isDirty: false,
                pendingDelete: false,
                localContentHash: null,
                localUpdatedAt: null,
            }
        } catch (error) {
            logger.warn('pushDirty: delete failed', {
                key,
                error: toError(error).message,
            })
        }
    }

    // 2. Batch-upsert dirty, non-IGNORED, non-pending-delete items.
    const dirtyKeys = Object.keys(items).filter(
        key =>
            items[key].isDirty &&
            items[key].status !== BackupItemStatus.IGNORED &&
            !items[key].pendingDelete,
    )

    const entries = dirtyKeys
        .map(key => {
            const plaintext = plaintextFor(key, items[key], localByKey.get(key))
            if (plaintext === null) return null
            const payload = encryptItemPayload(plaintext, {
                encryptionKey: deps.encryptionKey,
                backupId: deps.backupId,
                key,
            })
            return {
                key,
                type: items[key].type,
                expected_ver: items[key].baseVer,
                status: items[key].status,
                payload,
            }
        })
        .filter((e): e is NonNullable<typeof e> => e !== null)

    for (let i = 0; i < entries.length; i += UPSERT_BATCH_SIZE) {
        if (deps.isAborted()) throw new BackupSyncAbortedError()
        let response: BatchUpsertResponse
        try {
            response = await deps.batchUpsertItems(
                deps.backupId,
                deps.deviceId,
                {
                    device_id: deps.deviceId,
                    items: entries.slice(i, i + UPSERT_BATCH_SIZE),
                },
            )
        } catch (error) {
            throw new BackupPushIncompleteError(settled(), error)
        }
        ownSeqs.push(...applyUpsertResults(items, response))
    }

    return settled()
}

/** The cursor moves over our own writes only while they follow on from it. A
 *  gap is another device's write landing between our requests, and the next
 *  delta fetch has to start before it or that write is never pulled. */
const advanceOverOwnWrites = (cursor: number, ownSeqs: number[]): number => {
    let next = cursor
    for (const seq of [...ownSeqs].sort((a, b) => a - b)) {
        if (seq === next + 1) next = seq
        else if (seq > next + 1) break
    }
    return next
}

/** Mutates `items` in place. */
const applyUpsertResults = (
    items: Record<string, SyncItemState>,
    response: BatchUpsertResponse,
): number[] => {
    const seqs: number[] = []
    for (const result of response.results) {
        const existing = items[result.key]
        if (!existing) continue
        if (result.result === UpsertResult.OK && result.new_ver != null) {
            items[result.key] = {
                ...existing,
                knownVer: result.new_ver,
                baseVer: result.new_ver,
                isDirty: false,
                localUpdatedAt: null,
                ...(existing.isImportedOverWatch && {
                    isImportedOverWatch: false,
                }),
            }
            if (result.seq != null) seqs.push(result.seq)
        } else if (result.result === UpsertResult.VERSION_CONFLICT) {
            // Keep the item dirty and DELIBERATELY leave `lastRemoteHash` stale.
            // The next sync's applyDeltas compares the delta hash against this
            // stale value: keeping it stale forces a re-download of the item so
            // last-write-wins runs (and advances `baseVer`, resolving the
            // conflict). Advancing `lastRemoteHash` to `current_hash` here would
            // make that comparison see "unchanged", suppress the re-download, and
            // livelock the item re-conflicting on every push.
            items[result.key] = {
                ...existing,
                knownVer: result.current_ver ?? existing.knownVer,
                isDirty: true,
            }
        }
    }
    return seqs
}
