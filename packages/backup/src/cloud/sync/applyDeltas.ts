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
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    BACKUP_SECRETS_KEY_PREFIX,
    isAccountKey,
    isSecretsItemKey,
    BackupItemStatus,
    DeltaOperation,
    isContactKey,
    isPasskeyItemKey,
    isPasskeySecretsItemKey,
    isSettingsItemKey,
    passkeyPartnerKey,
    trackedContactId,
    type BackupId,
    type BackupItemKey,
    type DeltaEntry,
    type DeviceId,
    type FetchedItem,
    type SyncItemState,
    type SyncState,
} from '../models'
import { collectAccountPayloads } from './collectAccountPayloads'
import {
    holdUnwrittenPasskeys,
    recordImportResults,
    storedBeforeStop,
} from './importRetry'
import { collectContactPayloads } from './collectContactPayloads'
import { collectPasskeyPayloads } from './collectPasskeyPayloads'
import { collectSettingsPayloads } from './collectSettingsPayloads'
import type { CollectPayloadsDeps } from './collectPayloads'
import { isSecretOfLeftOutAccount } from './reconcile'
import { accountAddressesOf } from './serializeAccountItems'
import { BackupSyncAbortedError } from './types'
import type {
    ContactImportFn,
    PasskeyImportFn,
    SettingsImportFn,
    SyncEngineDeps,
    SyncImportFn,
} from './types'

export type ApplyDeltasDeps = CollectPayloadsDeps & {
    importAccounts: SyncImportFn
    importContacts: ContactImportFn
    importPasskeys: PasskeyImportFn
    importSettings: SettingsImportFn
    isAborted: () => boolean
    listAccounts: SyncEngineDeps['listAccounts']
    onImported?: SyncEngineDeps['onImported']
    readItems: (
        backupId: BackupId,
        deviceId: DeviceId,
        keys: BackupItemKey[],
    ) => Promise<FetchedItem[]>
}

const isAccountFamilyKey = (key: BackupItemKey): boolean =>
    isAccountKey(key) || isSecretsItemKey(key)

const isPasskeyFamilyKey = (key: BackupItemKey): boolean =>
    isPasskeyItemKey(key) || isPasskeySecretsItemKey(key)

/** An account's secrets are found by the cached address: they are filed under
 *  another hash than its record. One held for review stays unread, and so
 *  does one this device already signs with: a rename from another device is
 *  no reason to decrypt its key again. */
const partnerKeysOf = (
    key: BackupItemKey,
    items: Record<string, SyncItemState>,
    signedAddresses: ReadonlySet<string>,
): BackupItemKey[] => {
    if (!isAccountKey(key)) {
        const partner = passkeyPartnerKey(key)
        return partner === null ? [] : [partner]
    }
    const account = items[key]
    if (!account || account.pendingImport === true) return []
    const addresses = account.addresses ?? [account.address]
    return Object.entries(items)
        .filter(
            ([candidate, { address }]) =>
                isSecretsItemKey(candidate) &&
                address != null &&
                addresses.includes(address) &&
                !signedAddresses.has(address),
        )
        .map(([candidate]) => candidate)
}

/** A delta batch can carry one half of a pair; the other is re-read so the
 *  import never sees a record without the key the backup already holds. */
const withPartners = (
    keys: BackupItemKey[],
    items: Record<string, SyncItemState>,
    accounts: readonly WalletAccount[],
): BackupItemKey[] => {
    const wanted = new Set(keys)
    const signedAddresses = new Set(
        accounts
            .filter(account => hasCustody(account, 'local'))
            .flatMap(accountAddressesOf),
    )
    for (const partner of keys.flatMap(key =>
        partnerKeysOf(key, items, signedAddresses),
    )) {
        const tracked = items[partner]
        if (
            tracked?.status === BackupItemStatus.ACTIVE &&
            tracked.pendingImport !== true
        ) {
            wanted.add(partner)
        }
    }
    return [...wanted]
}

/** `items` is mutated in place. Lets the pair be read again, as it would have
 *  been had both halves arrived together. */
const releaseAwaitingPasskey = (
    items: Record<string, SyncItemState>,
    secretKey: BackupItemKey,
): void => {
    const recordKey = passkeyPartnerKey(secretKey)
    const record = recordKey === null ? undefined : items[recordKey]
    if (recordKey === null || !record?.isAwaitingSecret) return
    if (record.pendingDelete === true) return
    items[recordKey] = {
        ...record,
        pendingImport: false,
        isAwaitingSecret: false,
    }
}

/** Whether `d` deletes the watch record this device's edit was made over. The
 *  server sends only the last change to a key, so the record may have become
 *  the account's own before the delete: `d.ver` then differs or, as versions
 *  restart after a delete, another device wrote or deleted the account's
 *  secret. Any doubt leaves the account out, for the user to back up. */
const isDeleteOfWatchRecord = (
    d: DeltaEntry,
    existing: SyncItemState,
    state: SyncState,
    deltas: readonly DeltaEntry[],
): boolean => {
    if (!existing.isImportedOverWatch || d.ver !== existing.baseVer)
        return false
    const secretKey = `${BACKUP_SECRETS_KEY_PREFIX}${d.key.slice(d.key.indexOf('/') + 1)}`
    const secret = state.items[secretKey]
    // Live at a version: this device uploaded it before the record's push lost.
    const isOwnUpload =
        secret?.status === BackupItemStatus.ACTIVE && secret.knownVer > 0
    return (
        secret?.status !== BackupItemStatus.IGNORED &&
        !deltas.some(
            ({ key, op }) =>
                key === secretKey &&
                (op === DeltaOperation.DELETE || !isOwnUpload),
        )
    )
}

export const applyDeltas = async ({
    state,
    deltas,
    deps,
}: {
    state: SyncState
    deltas: DeltaEntry[]
    deps: ApplyDeltasDeps
}): Promise<SyncState> => {
    const items: Record<string, SyncItemState> = { ...state.items }
    let lastSyncedSeq = state.lastSyncedSeq

    const ordered = [...deltas].sort((a, b) => a.seq - b.seq)
    const downloadKeys: BackupItemKey[] = []
    for (const d of ordered) {
        lastSyncedSeq = Math.max(lastSyncedSeq, d.seq)
        const existing = items[d.key]
        if (d.op === DeltaOperation.DELETE) {
            const isLiveEdit =
                existing?.status === BackupItemStatus.ACTIVE && existing.isDirty
            if (
                isLiveEdit &&
                existing.pendingDelete !== true &&
                isDeleteOfWatchRecord(d, existing, state, ordered)
            ) {
                // The server no longer has the item, so it goes back at version
                // 0. Checked first: a push that lost to this delete reset only
                // `knownVer`, and would conflict on every sync.
                items[d.key] = {
                    ...existing,
                    knownVer: 0,
                    baseVer: 0,
                    lastRemoteHash: null,
                }
                continue
            }
            // Added here since: the delete is of a copy this item never was.
            // A push that lost to the delete still has its `baseVer`.
            if (isLiveEdit && existing.knownVer === 0 && existing.baseVer === 0)
                continue
            items[d.key] = {
                ...(existing ?? {
                    type: d.type,
                    knownVer: d.ver,
                    baseVer: d.ver,
                    localContentHash: null,
                    localUpdatedAt: null,
                }),
                type: d.type,
                knownVer: d.ver,
                status: BackupItemStatus.IGNORED,
                isDirty: false,
                pendingDelete: false,
                pendingImport: false,
                lastRemoteHash: d.hash,
            }
            continue
        }
        const isKnownKey =
            isAccountFamilyKey(d.key) ||
            isContactKey(d.key) ||
            isPasskeyFamilyKey(d.key) ||
            isSettingsItemKey(d.key)
        // The user deleted this here and another device has since backed it up
        // again. Re-importing would undo that deletion behind their back, so
        // hold it for review instead. Settings have no review screen to
        // release a held item from, so they are never held.
        const pendingImport =
            isKnownKey &&
            !isSettingsItemKey(d.key) &&
            d.status === BackupItemStatus.ACTIVE &&
            (existing?.pendingImport === true ||
                existing?.status === BackupItemStatus.IGNORED ||
                existing?.pendingDelete === true)

        items[d.key] = {
            ...(existing ?? {
                type: d.type,
                baseVer: d.ver,
                isDirty: false,
                localContentHash: null,
                localUpdatedAt: null,
            }),
            type: d.type,
            knownVer: d.ver,
            status: d.status,
            lastRemoteHash: d.hash,
            isDirty: existing?.isDirty ?? false,
            baseVer: existing?.baseVer ?? d.ver,
            localContentHash: existing?.localContentHash ?? null,
            localUpdatedAt: existing?.localUpdatedAt ?? null,
            pendingImport,
            // Another device wrote over the watch record. The hash is compared
            // too: versions restart when a deleted item is written again.
            ...(existing?.isImportedOverWatch &&
                (d.ver !== existing.baseVer ||
                    d.hash !== existing.lastRemoteHash) && {
                    isImportedOverWatch: false,
                }),
            // The user deleted it since, so its hold is theirs now.
            ...(existing?.status === BackupItemStatus.IGNORED &&
                existing.isAwaitingSecret && { isAwaitingSecret: false }),
        }
        if (d.status !== BackupItemStatus.ACTIVE) continue
        if (!isKnownKey) continue
        if (isPasskeySecretsItemKey(d.key) && !pendingImport)
            releaseAwaitingPasskey(items, d.key)
        // A held item's own record is still downloaded, because its cached
        // address is what puts the row on the review screen. Only the secret
        // stays untouched until the user adds the account or credential back.
        if (
            pendingImport &&
            (isSecretsItemKey(d.key) || isPasskeySecretsItemKey(d.key))
        )
            continue
        const hashChanged =
            !existing ||
            existing.lastRemoteHash !== d.hash ||
            existing.localContentHash == null
        if (hashChanged) downloadKeys.push(d.key)
    }

    // Tracked by this sync before the delete that leaves its account out.
    for (const [key, item] of Object.entries(items)) {
        if (
            item.isDirty &&
            item.knownVer === 0 &&
            isSecretOfLeftOutAccount(items, key, item.accountType)
        )
            delete items[key]
    }

    if (downloadKeys.length === 0) return { ...state, items, lastSyncedSeq }

    const fetched = await deps.readItems(
        deps.backupId,
        deps.deviceId,
        withPartners(downloadKeys, items, deps.listAccounts()),
    )
    const abortIfStopped = () => {
        if (deps.isAborted()) throw new BackupSyncAbortedError()
    }
    abortIfStopped()

    const unread = { ...items }
    const accounts = collectAccountPayloads({
        fetched: fetched.filter(item => isAccountFamilyKey(item.key)),
        items,
        deps,
    })
    const contacts = collectContactPayloads({
        fetched: fetched.filter(item => isContactKey(item.key)),
        items,
        deps,
    })
    const passkeys = collectPasskeyPayloads({
        fetched: fetched.filter(item => isPasskeyFamilyKey(item.key)),
        items,
        deps,
    })

    const settings = collectSettingsPayloads({
        fetched: fetched.filter(item => isSettingsItemKey(item.key)),
        items,
        deps,
    })

    const adopted = fetched
        .map(item => item.key)
        .filter(
            key =>
                items[key] !== unread[key] &&
                items[key].localContentHash != null &&
                !items[key].isDirty &&
                items[key].pendingImport !== true,
        )
    const adoptedItems = (isWanted: (key: BackupItemKey) => boolean) =>
        Object.fromEntries(
            adopted.filter(isWanted).map(key => [key, items[key]]),
        )

    if (accounts.length > 0) {
        try {
            const { failed } = await deps.importAccounts(
                accounts,
                undefined,
                deps.isAborted,
            )
            recordImportResults(
                items,
                fetched.map(item => item.key),
                failed,
            )
        } catch (error) {
            if (error instanceof BackupSyncAbortedError) {
                deps.onImported?.(
                    storedBeforeStop(
                        adoptedItems(isAccountFamilyKey),
                        accounts,
                        error.storedGroups,
                    ),
                )
            }
            throw error
        }
        deps.onImported?.(adoptedItems(isAccountFamilyKey))
    }
    abortIfStopped()
    if (contacts.length > 0) {
        const { failed } = await deps.importContacts(contacts)
        const failedIds = new Set(failed.map(({ id }) => id))
        deps.onImported?.(
            adoptedItems(key => {
                const id = isContactKey(key)
                    ? trackedContactId(key, items[key])
                    : null
                return id !== null && !failedIds.has(id)
            }),
        )
    }
    abortIfStopped()
    if (passkeys.length > 0) {
        holdUnwrittenPasskeys(
            items,
            await deps.importPasskeys(passkeys, deps.isAborted),
        )
    }
    abortIfStopped()
    // Last, so a launch account that arrived in this same batch is already
    // held when it is pinned.
    if (Object.keys(settings).length > 0) deps.importSettings(settings)

    return { ...state, items, lastSyncedSeq }
}
