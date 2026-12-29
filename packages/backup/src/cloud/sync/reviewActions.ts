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
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { deleteItem, readItems } from '../api'
import {
    parseAccountRecordPayload,
    parseAddressPayload,
    parseContactPayload,
    parseContactRecordPayload,
    parsePasskeyPayload,
    parsePasskeySecretsPayload,
    parseSecretsPayload,
} from '../api/payloadParsers'
import { decryptItemPayload } from '../crypto/itemPayload'
import type { ItemKeyHasher } from '../crypto/itemKeyHash'
import {
    accountRecordSeedReference,
    cachedRecordKinds,
    cachedRecordSeedReference,
    contactRecordEntries,
    isContactItemKey,
    isContactRecordKey,
    trackedContactId,
    isAccountRecordReadable,
    isItemOfKinds,
    isAccountItemKey,
    isAccountKey,
    isAccountRecordKey,
    isSecretsItemKey,
    passkeyPartnerKey,
    secretsItemKey,
    BACKUP_ACCOUNT_RECORDS_KEY_PREFIX,
    BACKUP_ACCOUNTS_KEY_PREFIX,
    BACKUP_PASSKEYS_KEY_PREFIX,
    BACKUP_SECRETS_KEY_PREFIX,
    BackupAccountType,
    BackupItemStatus,
    BackupItemType,
    hdPositionOf,
    type AccountRecordPayload,
    type AddressBackupPayload,
    type BackupId,
    type BackupItemKey,
    type BackupItemKind,
    type ContactBackupPayload,
    type ContactRecordPayload,
    type DeviceId,
    type FetchedItem,
    type SecretsBackupPayload,
    type SyncItemState,
    type SyncState,
} from '../models'
import {
    buildPulledAccounts,
    buildPulledContacts,
    recordIdentifiers,
} from '../restore/pullBackupItems'
import { unwrittenPasskeys } from './importRetry'
import { deleteItemIfPresent, isKeylessItemOfKinds } from './pushDirty'
import { KEYLESS_KINDS, WATCH_KINDS } from './serializeAccountItems'
import { BackupSyncAbortedError } from './types'
import type {
    ContactImportFn,
    ContactImportSummary,
    ImportSummary,
    LocalItem,
    PasskeyImportFn,
    PasskeyImportSummary,
    SyncEngineDeps,
    SyncImportFn,
} from './types'

export type ReviewActionDeps = {
    backupId: BackupId
    deviceId: DeviceId
    encryptionKey: Uint8Array
    hashAddress: ItemKeyHasher
    importAccounts: SyncImportFn
    importContacts: ContactImportFn
    importPasskeys: PasskeyImportFn
    isAborted: () => boolean
    readItems: (
        backupId: BackupId,
        deviceId: DeviceId,
        keys: BackupItemKey[],
    ) => Promise<FetchedItem[]>
    deleteItem: (
        backupId: BackupId,
        deviceId: DeviceId,
        key: BackupItemKey,
    ) => Promise<unknown>
    decrypt: (
        payload: string,
        ctx: {
            encryptionKey: Uint8Array
            backupId: BackupId
            key: BackupItemKey
        },
    ) => string
}

export const reviewActionDeps = (deps: SyncEngineDeps): ReviewActionDeps => ({
    backupId: deps.backupId,
    deviceId: deps.deviceId,
    encryptionKey: deps.encryptionKey,
    hashAddress: deps.hashAddress,
    importAccounts: deps.importAccounts,
    importContacts: deps.importContacts,
    importPasskeys: deps.importPasskeys,
    isAborted: deps.isAborted,
    readItems,
    deleteItem,
    decrypt: decryptItemPayload,
})

/** Whether a tracked item names `address`: its own, or any chain's of an
 *  account record. Matched on the cache, never by rebuilding the key. */
const names = (item: SyncItemState, address: string): boolean =>
    item.address === address || item.addresses?.includes(address) === true

const trackedKeysUnder = (
    state: SyncState,
    address: string,
    prefix: string,
): BackupItemKey[] =>
    Object.entries(state.items)
        .filter(([key, item]) => key.startsWith(prefix) && names(item, address))
        .map(([key]) => key)

const isLiveIn =
    (state: SyncState) =>
    (key: BackupItemKey): boolean =>
        state.items[key]?.status === BackupItemStatus.ACTIVE

const liveKeyUnder = (
    state: SyncState,
    address: string,
    prefix: string,
): Nullable<BackupItemKey> =>
    trackedKeysUnder(state, address, prefix).find(isLiveIn(state)) ?? null

/** The record of the account `address` is on, live first. */
const recordKeyFor = (
    state: SyncState,
    address: string,
): Nullable<BackupItemKey> => {
    const keys = trackedKeysUnder(
        state,
        address,
        BACKUP_ACCOUNT_RECORDS_KEY_PREFIX,
    )
    return keys.find(isLiveIn(state)) ?? keys[0] ?? null
}

/** Every address of the account `address` is on, as far as the backup knows:
 *  its record's chains, else the address alone. */
const accountAddressesIn = (state: SyncState, address: string): string[] => {
    const key = recordKeyFor(state, address)
    return (key && state.items[key]?.addresses) || [address]
}

/** Read from every record: one address can have a watched record beside the
 *  one that derives from a seed. */
const seedReferencesIn = (
    state: SyncState,
    keys: readonly BackupItemKey[],
): string[] => [
    ...new Set(
        keys.flatMap(
            key => cachedRecordSeedReference(state.items[key]?.record) ?? [],
        ),
    ),
]

const isSeedSecret = (state: SyncState, key: BackupItemKey): boolean =>
    state.items[key]?.accountType === BackupAccountType.hdSeed

/** The account's record, its legacy items and its own secrets. The shared HD
 *  seed counts only where the account's address is the one it is filed
 *  under, as before records. */
const keysFor = (state: SyncState, address: string): BackupItemKey[] => {
    const addresses = accountAddressesIn(state, address)
    return [
        ...new Set([
            ...trackedKeysUnder(
                state,
                address,
                BACKUP_ACCOUNT_RECORDS_KEY_PREFIX,
            ),
            ...addresses.flatMap(each => [
                ...trackedKeysUnder(state, each, BACKUP_ACCOUNTS_KEY_PREFIX),
                ...trackedKeysUnder(state, each, BACKUP_SECRETS_KEY_PREFIX),
            ]),
        ]),
    ]
}

const liveKeysFor = (state: SyncState, address: string): BackupItemKey[] =>
    keysFor(state, address).filter(isLiveIn(state))

/** The seed secrets the account `address` derives from. */
const seedKeysFor = (state: SyncState, address: string): BackupItemKey[] =>
    seedReferencesIn(
        state,
        trackedKeysUnder(state, address, BACKUP_ACCOUNT_RECORDS_KEY_PREFIX),
    ).flatMap(seedReference =>
        trackedKeysUnder(state, seedReference, BACKUP_SECRETS_KEY_PREFIX),
    )

/**
 * Forgets what the backup knew about an address so the next reconcile treats
 * its items as brand new. Dropping the tombstone rather than reviving it is
 * what makes the re-upload correct: the server deleted these keys, so they
 * have to go back at version 0. An item the server still holds keeps its
 * version instead, since tracking it at 0 would conflict on every push; that
 * covers a seed another account still uses. A legacy tombstone goes too:
 * reconcile holds back a record whose legacy items were all deleted.
 */
export const markAccountForBackup = (
    state: SyncState,
    address: string,
): SyncState => {
    const items = { ...state.items }
    for (const key of new Set([
        ...keysFor(state, address),
        ...seedKeysFor(state, address),
    ])) {
        const item = items[key] as SyncItemState
        if (item.status === BackupItemStatus.ACTIVE && item.knownVer > 0) {
            items[key] = { ...item, pendingDelete: false, pendingImport: false }
        } else {
            delete items[key]
        }
    }
    return { ...state, items }
}

/**
 * Forgets the tombstone of an account that a sync saw gone from this device and
 * that is here now: a fresh import, backed up like any other. One that never
 * left stays out of the backup until the user backs it up. An account imported
 * over a watched address is fresh too: only the watch account was left out. A
 * key the backup once held outweighs the watch kind, which an older client may
 * have written over the account's own.
 */
export const forgetReturnedTombstones = (
    state: SyncState,
    localItems: readonly LocalItem[],
): SyncState => {
    const isTombstone = (key: BackupItemKey): boolean =>
        state.items[key]?.status === BackupItemStatus.IGNORED
    const isSecretKnown = (owners: readonly Nullable<string>[]): boolean =>
        localItems.some(
            ({ key, address }) =>
                isSecretsItemKey(key) &&
                owners.includes(address) &&
                // A live seed says nothing: another of its accounts may use it.
                (isTombstone(key) ||
                    (state.items[key] !== undefined &&
                        !isSeedSecret(state, key))),
        )
    const returned = localItems.filter(({ key, addresses = [], payload }) => {
        if (!isAccountRecordKey(key)) return false
        const legacyKeys = addresses.flatMap(address =>
            trackedKeysUnder(state, address, BACKUP_ACCOUNTS_KEY_PREFIX),
        )
        // With no record tracked, its legacy items are what hold it back.
        const keys = state.items[key] ? [key] : legacyKeys
        if (keys.length === 0 || !keys.every(isTombstone)) return false
        const record = payload as Record<string, unknown>
        const isImportedOverWatch =
            cachedRecordKinds(record).some(kind => !WATCH_KINDS.has(kind)) &&
            [...keys, ...legacyKeys].every(each =>
                isItemOfKinds(state.items[each], WATCH_KINDS),
            ) &&
            !isSecretKnown([...addresses, cachedRecordSeedReference(record)])
        return (
            isImportedOverWatch ||
            keys.every(each => state.items[each]?.heldChains?.length === 0)
        )
    })
    if (returned.length === 0) return state

    const addresses = returned.flatMap(item => item.addresses ?? [])
    const marked = addresses.reduce(markAccountForBackup, state)
    // Kept apart: the account at a seed's own address may still be left out.
    const secretOwners = new Set<Nullable<string>>([
        ...addresses,
        ...returned.map(({ payload }) =>
            cachedRecordSeedReference(payload as Record<string, unknown>),
        ),
    ])
    // A tombstone never read here names no address, so only its key finds it.
    const forgotten = new Set([
        ...returned.map(({ key }) => key),
        ...localItems
            .filter(
                ({ key, address }) =>
                    isSecretsItemKey(key) &&
                    secretOwners.has(address) &&
                    isTombstone(key),
            )
            .map(({ key }) => key),
    ])
    return {
        ...marked,
        items: Object.fromEntries(
            Object.entries(marked.items).filter(([key]) => !forgotten.has(key)),
        ),
    }
}

/**
 * Keeps the backup's copy of an address the user is removing from this device.
 * `pendingImport` is what puts it in the review screen's "available from
 * backup" bucket; without it, an address the backup holds but the device does
 * not falls out of both buckets and the user has no way back to it.
 */
export const keepAccountInBackup = (
    state: SyncState,
    address: string,
): SyncState => holdAddressInBackup(state, address, false)

/** `staysDirty` is for an address another account still holds here: its
 *  unpushed edit has nothing else to push it. */
const holdAddressInBackup = (
    state: SyncState,
    address: string,
    staysDirty: boolean,
): SyncState => {
    const items = { ...state.items }
    for (const key of liveKeysFor(state, address)) {
        const item = items[key] as SyncItemState
        items[key] = {
            ...item,
            pendingImport: true,
            isDirty: staysDirty && item.isDirty,
            pendingDelete: false,
        }
    }
    return { ...state, items }
}

/**
 * Holds the accounts a restore left off this device, as {@link
 * keepAccountInBackup} does for a removed one, so sync never imports them and
 * review offers them back. A seed one of the `kept` accounts derives from
 * stays live, whichever account's address it is filed under. Watching an
 * address in `keptWatched` keeps only its watched items: an account left out
 * at the same address is still held.
 */
export const holdAccountsInBackup = (
    state: SyncState,
    held: readonly string[],
    kept: readonly string[],
    keptWatched: readonly string[] = [],
): SyncState => {
    const watchKinds = new Set([BackupAccountType.watch])
    const keptKeys = new Set([
        ...kept.flatMap(address => [
            ...keysFor(state, address),
            ...seedKeysFor(state, address),
        ]),
        ...keptWatched
            .flatMap(address => keysFor(state, address))
            .filter(key => isItemOfKinds(state.items[key], watchKinds)),
    ])
    const items = { ...state.items }
    for (const address of held) {
        for (const key of [
            ...keysFor(state, address),
            ...seedKeysFor(state, address),
        ]) {
            if (keptKeys.has(key) || !isLiveIn(state)(key)) continue
            items[key] = {
                ...(items[key] as SyncItemState),
                pendingImport: true,
                isDirty: false,
                pendingDelete: false,
            }
        }
    }
    return { ...state, items }
}

const clearReviewed = (
    item: SyncItemState,
    fetched: Optional<FetchedItem>,
): SyncItemState => ({
    ...item,
    pendingImport: false,
    isDirty: false,
    knownVer: fetched?.ver ?? item.knownVer,
    baseVer: fetched?.ver ?? item.baseVer,
    lastRemoteHash: fetched?.hash ?? item.lastRemoteHash,
})

type CollectedPayloads = {
    records: AccountRecordPayload[]
    addressPayloads: Map<string, AddressBackupPayload>
    secretsPayloads: Map<string, SecretsBackupPayload>
}

const decryptWithDeps = (item: FetchedItem, deps: ReviewActionDeps): string =>
    deps.decrypt(item.payload, {
        encryptionKey: deps.encryptionKey,
        backupId: deps.backupId,
        key: item.key,
    })

const collect = (
    items: FetchedItem[],
    deps: ReviewActionDeps,
    into: CollectedPayloads,
): void => {
    for (const item of items) {
        try {
            const plaintext = decryptWithDeps(item, deps)
            if (isAccountRecordKey(item.key)) {
                into.records.push(parseAccountRecordPayload(plaintext))
            } else if (isAccountItemKey(item.key)) {
                const payload = parseAddressPayload(plaintext)
                into.addressPayloads.set(payload.address, payload)
            } else {
                const payload = parseSecretsPayload(plaintext)
                into.secretsPayloads.set(payload.address, payload)
            }
        } catch {
            logger.warn('reviewActions: unreadable item', { key: item.key })
        }
    }
}

const seedReferenceOf = (collected: CollectedPayloads): Nullable<string> => {
    for (const record of collected.records) {
        const reference = accountRecordSeedReference(record)
        if (reference) return reference
    }
    for (const payload of collected.addressPayloads.values()) {
        const position = hdPositionOf(payload)
        if (position) return position.seedReference
    }
    return null
}

const accountImportFailure = (
    state: SyncState,
    address: string,
    reason: string,
): { state: SyncState; summary: ImportSummary } => ({
    state,
    summary: {
        imported: 0,
        skippedDuplicate: 0,
        failed: [{ address, reason }],
    },
})

/** An HD account needs a second read: its key material lives under the seed's
 *  first derived address, not its own, and without it the import has no
 *  parent to derive from. A record restores every chain of the account. */
export const importFromBackup = async ({
    state,
    address,
    deps,
}: {
    state: SyncState
    address: string
    deps: ReviewActionDeps
}): Promise<{ state: SyncState; summary: ImportSummary }> => {
    const liveKeys = liveKeysFor(state, address)
    // A legacy item the record covers is the same account; it is cleared with
    // the record but never read.
    const hasRecord = liveKeys.some(isAccountRecordKey)
    const readKeys = hasRecord
        ? liveKeys.filter(key => !isAccountItemKey(key))
        : liveKeys
    if (readKeys.length === 0) {
        return accountImportFailure(state, address, 'Not present in the backup')
    }

    const fetched = await deps.readItems(deps.backupId, deps.deviceId, readKeys)
    const collected: CollectedPayloads = {
        records: [],
        addressPayloads: new Map(),
        secretsPayloads: new Map(),
    }
    collect(fetched, deps, collected)
    // Importing it would bring nothing back and clear the row; it stays held
    // for the version that can read it.
    if (collected.records.some(record => !isAccountRecordReadable(record))) {
        return accountImportFailure(
            state,
            address,
            'Needs a newer version of Pera',
        )
    }

    const seedReference = seedReferenceOf(collected)
    if (seedReference) {
        // Hashed, not matched: the seed is filed under an account this device
        // may not hold, so nothing caches that address.
        const seedKey = secretsItemKey(deps.hashAddress(seedReference))
        if (
            !readKeys.includes(seedKey) &&
            state.items[seedKey]?.status === BackupItemStatus.ACTIVE
        ) {
            const seedFetched = await deps.readItems(
                deps.backupId,
                deps.deviceId,
                [seedKey],
            )
            collect(seedFetched, deps, collected)
            fetched.push(...seedFetched)
        }
    }

    const accounts = buildPulledAccounts(collected)
    if (accounts.length === 0)
        return accountImportFailure(state, address, 'Could not be read')

    if (deps.isAborted()) throw new BackupSyncAbortedError()
    const summary = await deps.importAccounts(
        accounts,
        undefined,
        deps.isAborted,
    )
    if (summary.failed.length > 0) return { state, summary }

    const byKey = new Map(fetched.map(item => [item.key, item]))
    const items = { ...state.items }
    for (const key of liveKeys) {
        const tracked = items[key]
        if (tracked) items[key] = clearReviewed(tracked, byKey.get(key))
    }
    return { state: { ...state, items }, summary }
}

const otherLiveAccountKeys = (
    state: SyncState,
    ownKeys: readonly BackupItemKey[],
): BackupItemKey[] =>
    Object.entries(state.items)
        .filter(
            ([key, item]) =>
                !ownKeys.includes(key) &&
                isAccountKey(key) &&
                item.status === BackupItemStatus.ACTIVE,
        )
        .map(([key]) => key)

/** Each readable item's seed reference, null for an account with none.
 *  Anything unreadable is simply absent from the result, so callers must treat
 *  a missing key as "unknown", never as "not there". */
const readSeedReferences = async (
    keys: BackupItemKey[],
    deps: ReviewActionDeps,
): Promise<Map<BackupItemKey, Nullable<string>>> => {
    const out = new Map<BackupItemKey, Nullable<string>>()
    if (keys.length === 0) return out

    const fetched = await deps.readItems(deps.backupId, deps.deviceId, keys)
    for (const item of fetched) {
        try {
            const plaintext = decryptWithDeps(item, deps)
            if (!isAccountRecordKey(item.key)) {
                out.set(
                    item.key,
                    hdPositionOf(parseAddressPayload(plaintext))
                        ?.seedReference ?? null,
                )
                continue
            }
            const record = parseAccountRecordPayload(plaintext)
            // A newer client's record may derive from it in a shape this
            // build can't read, so it stays unknown.
            if (isAccountRecordReadable(record))
                out.set(item.key, accountRecordSeedReference(record))
        } catch {
            logger.warn('reviewActions: unreadable address record', {
                key: item.key,
            })
        }
    }
    return out
}

/**
 * An HD account's secret is the seed every sibling derives from, stored under
 * the seed's first derived address. So the seed only goes once no other
 * account item in the backup still derives from it, and anything unreadable
 * counts as "still derives": never delete key material we cannot prove is
 * unreferenced. An offline read keeps it too; the caller's delete queues a
 * retry for the rest.
 */
const seedKeyToDelete = async (
    state: SyncState,
    ownKeys: readonly BackupItemKey[],
    seedReference: string,
    deps: ReviewActionDeps,
): Promise<Nullable<BackupItemKey>> => {
    // Hashed, not matched: the seed is filed under an account this device may
    // not hold, so nothing caches that address.
    const seedKey = secretsItemKey(deps.hashAddress(seedReference))
    if (!isLiveIn(state)(seedKey)) return null
    const others = otherLiveAccountKeys(state, ownKeys)
    let references: Map<BackupItemKey, Nullable<string>>
    try {
        references = await readSeedReferences(others, deps)
    } catch (error) {
        logger.warn('reviewActions: could not read address records', {
            error: toError(error).message,
        })
        return null
    }
    const stillDerives = others.some(
        key => !references.has(key) || references.get(key) === seedReference,
    )
    return stillDerives ? null : seedKey
}

/** What names an account item the server holds; of no kind when this build
 *  can't read it, so no keyless delete claims it. */
const identifiersOf = (
    item: FetchedItem,
    deps: ReviewActionDeps,
): Partial<SyncItemState> => {
    try {
        const plaintext = decryptWithDeps(item, deps)
        return isAccountRecordKey(item.key)
            ? recordIdentifiers(parseAccountRecordPayload(plaintext))
            : { accountType: parseAddressPayload(plaintext).type }
    } catch {
        logger.warn('reviewActions: unreadable account item', { key: item.key })
        return { accountType: null, record: {} }
    }
}

/**
 * `state` with what the server holds now for `address`, null when it can't be
 * read. The API deletes by key alone, so a signing account another device
 * filed under the same key since the last pull would go with a stale delete.
 */
const withServerCopy = async (
    state: SyncState,
    address: string,
    deps: ReviewActionDeps,
): Promise<Nullable<SyncState>> => {
    const accountKeys = liveKeysFor(state, address).filter(isAccountKey)
    if (accountKeys.length === 0) return state
    const secretAddresses = new Map(
        accountKeys
            .flatMap(key => state.items[key]?.addresses ?? [address])
            .map(each => [secretsItemKey(deps.hashAddress(each)), each]),
    )
    let fetched: FetchedItem[]
    try {
        fetched = await deps.readItems(deps.backupId, deps.deviceId, [
            ...accountKeys,
            ...secretAddresses.keys(),
        ])
    } catch (error) {
        logger.warn('reviewActions: could not check the server copy', {
            error: toError(error).message,
        })
        return null
    }
    const items = { ...state.items }
    for (const item of fetched) {
        const secretAddress = secretAddresses.get(item.key)
        if (secretAddress === undefined) {
            items[item.key] = {
                ...(items[item.key] as SyncItemState),
                ...identifiersOf(item, deps),
            }
        } else if (!isLiveIn(state)(item.key)) {
            // That it exists settles the delete, so it is never decrypted.
            items[item.key] = {
                type: BackupItemType.ACCOUNT,
                knownVer: item.ver,
                baseVer: item.ver,
                isDirty: false,
                status: BackupItemStatus.ACTIVE,
                lastRemoteHash: item.hash,
                localContentHash: null,
                localUpdatedAt: null,
                address: secretAddress,
            }
        }
    }
    return { ...state, items }
}

/** The local tombstone stays, so a later re-upload from elsewhere comes back to
 *  review rather than importing itself. */
const deleteKeysFromBackup = async ({
    state,
    keys,
    onlyKinds,
    isQueuedOnly = false,
    deps,
}: {
    state: SyncState
    keys: BackupItemKey[]
    onlyKinds?: ReadonlySet<string>
    /** Leaves the delete to pushDirty, which checks its kinds after a pull. */
    isQueuedOnly?: boolean
    deps: ReviewActionDeps
}): Promise<SyncState> => {
    const items = { ...state.items }
    for (const key of keys) {
        // Marked before the request, so a failure leaves a retry pushDirty can
        // finish rather than a delete the user asked for and never got.
        items[key] = {
            ...(items[key] as SyncItemState),
            pendingDelete: true,
            pendingDeleteKinds: onlyKinds && [...onlyKinds],
        }
        if (isQueuedOnly) continue
        try {
            await deleteItemIfPresent(deps, key)
        } catch (error) {
            logger.warn('reviewActions: delete failed, queued for retry', {
                key,
                error: toError(error).message,
            })
            continue
        }
        items[key] = {
            ...(items[key] as SyncItemState),
            status: BackupItemStatus.IGNORED,
            isDirty: false,
            pendingDelete: false,
            pendingImport: false,
            localContentHash: null,
            localUpdatedAt: null,
        }
    }
    return { ...state, items }
}

/** `keys` is not derivable from the address: a shared seed lives under a
 *  sibling's, and one a surviving sibling still derives from is left alone. */
export type BackupDeleteResult = {
    state: SyncState
    keys: BackupItemKey[]
}

/** The live keys of `address` an account that holds no key here must leave
 *  alone: they belong to whoever signs for it. `ownKinds` are the kinds of
 *  item the account itself writes; an item that can't be read is not one. */
const keysOfAnotherHolder = (
    state: SyncState,
    address: string,
    ownKinds: ReadonlySet<string>,
    isSecretLive: (address: string) => boolean,
): BackupItemKey[] => {
    const live = liveKeysFor(state, address)
    // An older client's watch account may have replaced the record's kind, so
    // a secret outweighs what the record says.
    if (accountAddressesIn(state, address).some(isSecretLive)) return live
    return live.filter(key => !isItemOfKinds(state.items[key], ownKinds))
}

/** Whether the backup's copy of `address` is another holder's, so deleting it
 *  is not this account's to offer. */
export const isBackupOfAnotherHolder = (
    state: Nullable<SyncState>,
    address: string,
    ownKinds: ReadonlySet<string>,
): boolean =>
    state !== null &&
    keysOfAnotherHolder(
        state,
        address,
        ownKinds,
        each => liveKeyUnder(state, each, BACKUP_SECRETS_KEY_PREFIX) !== null,
    ).length > 0

const deleteOwnKindsFromBackup = async (
    cached: SyncState,
    address: string,
    ownKinds: ReadonlySet<string>,
    deps: ReviewActionDeps,
): Promise<BackupDeleteResult> => {
    const checked = await withServerCopy(cached, address, deps)
    const state = checked ?? cached
    const kept = new Set(
        // Hashed, not matched: a secret this device never decrypted has no
        // cached address.
        keysOfAnotherHolder(state, address, ownKinds, each =>
            isLiveIn(state)(secretsItemKey(deps.hashAddress(each))),
        ),
    )
    const keys = liveKeysFor(state, address).filter(key => !kept.has(key))
    return {
        state: await deleteKeysFromBackup({
            state:
                kept.size > 0
                    ? holdAddressInBackup(state, address, true)
                    : state,
            keys,
            onlyKinds: ownKinds,
            isQueuedOnly: checked === null,
            deps,
        }),
        keys,
    }
}

/** The records a review row of a kind that holds no key may delete, by the
 *  rule a queued retry of that delete is held to. Null when the address has
 *  records and none is the row's: its kind changed since the row was drawn,
 *  or a secret of its own is filed under it. */
const keylessRowKeys = (
    state: SyncState,
    address: string,
    kinds: ReadonlySet<string>,
): Nullable<BackupItemKey[]> => {
    const own = liveKeysFor(state, address).filter(isAccountKey)
    const keys = own.filter(key =>
        isKeylessItemOfKinds(
            state.items,
            key,
            state.items[key] as SyncItemState,
            kinds,
        ),
    )
    return own.length > 0 && keys.length === 0 ? null : keys
}

/** `ownKinds` is set when the account being removed holds no key: it deletes
 *  only items of those kinds and keeps the rest for review. `reviewedKind` is
 *  the kind shown on the review row being deleted; null when the backup's
 *  copy is no longer that row's to delete. */
export const deleteFromBackup = async ({
    state,
    address,
    ownKinds,
    reviewedKind,
    deps,
}: {
    state: SyncState
    address: string
    ownKinds?: Nullable<ReadonlySet<string>>
    reviewedKind?: Nullable<BackupItemKind>
    deps: ReviewActionDeps
}): Promise<Nullable<BackupDeleteResult>> => {
    if (ownKinds)
        return deleteOwnKindsFromBackup(state, address, ownKinds, deps)
    if (reviewedKind && KEYLESS_KINDS.has(reviewedKind)) {
        const onlyKinds = new Set<string>([reviewedKind])
        // Never the unrestricted delete below: a keyless row removes keyless
        // records only, now or on a retry, and never a secret.
        const checked = await withServerCopy(state, address, deps)
        const current = checked ?? state
        const keys = keylessRowKeys(current, address, onlyKinds)
        if (keys === null) return null
        const next = await deleteKeysFromBackup({
            state: current,
            keys,
            onlyKinds,
            isQueuedOnly: checked === null,
            deps,
        })
        return { state: next, keys }
    }
    const recordKey = recordKeyFor(state, address)
    const keys =
        recordKey && isLiveIn(state)(recordKey)
            ? await recordKeysToDelete(state, address, deps)
            : await legacyKeysToDelete(state, address, deps)
    return { state: await deleteKeysFromBackup({ state, keys, deps }), keys }
}

/** The record goes with every legacy item of the account, or a restore would
 *  bring the account back from those. */
const recordKeysToDelete = async (
    state: SyncState,
    address: string,
    deps: ReviewActionDeps,
): Promise<BackupItemKey[]> => {
    const own = liveKeysFor(state, address)
    const keys = own.filter(key => !isSeedSecret(state, key))
    for (const seedReference of seedReferencesIn(state, own)) {
        const seedKey = await seedKeyToDelete(
            state,
            own.filter(isAccountKey),
            seedReference,
            deps,
        )
        if (seedKey) keys.push(seedKey)
    }
    return keys
}

const legacyKeysToDelete = async (
    state: SyncState,
    address: string,
    deps: ReviewActionDeps,
): Promise<BackupItemKey[]> => {
    const addressKey = liveKeyUnder(state, address, BACKUP_ACCOUNTS_KEY_PREFIX)
    if (addressKey === null) return []

    let own: Map<BackupItemKey, Nullable<string>>
    try {
        own = await readSeedReferences([addressKey], deps)
    } catch (error) {
        // Offline: delete the address (which queues a retry) and leave every
        // secret alone rather than guess.
        logger.warn('reviewActions: could not read address records', {
            error: toError(error).message,
        })
        return [addressKey]
    }
    if (!own.has(addressKey)) return [addressKey]

    const seedReference = own.get(addressKey) ?? null
    const secretKey =
        seedReference === null
            ? liveKeyUnder(state, address, BACKUP_SECRETS_KEY_PREFIX)
            : await seedKeyToDelete(state, [addressKey], seedReference, deps)
    return secretKey === null ? [addressKey] : [addressKey, secretKey]
}

/** The record of contact `id`, and the legacy `contacts/` items it was
 *  derived from or holds an address of. A restore would bring the contact back
 *  from any of them. */
const contactKeysFor = (state: SyncState, id: string): BackupItemKey[] => {
    const entries = Object.entries(state.items)
    const addresses = new Set(
        entries
            .filter(
                ([key, item]) =>
                    isContactRecordKey(key) &&
                    trackedContactId(key, item) === id,
            )
            .flatMap(([, item]) => item.addresses ?? []),
    )
    return entries
        .filter(
            ([key, item]) =>
                trackedContactId(key, item) === id ||
                (isContactItemKey(key) &&
                    item.address != null &&
                    addresses.has(item.address)),
        )
        .map(([key]) => key)
}

export const deleteContactFromBackup = async ({
    state,
    id,
    deps,
}: {
    state: SyncState
    id: string
    deps: ReviewActionDeps
}): Promise<BackupDeleteResult> => {
    const keys = contactKeysFor(state, id).filter(isLiveIn(state))

    return { state: await deleteKeysFromBackup({ state, keys, deps }), keys }
}

/** Mirror of `markAccountForBackup`: dropping a dead record's tombstone rather
 *  than reviving it is what makes the re-upload correct, since the server
 *  deleted the key and it has to go back at version 0. A dead legacy item
 *  goes too, since reconcile holds back a record whose legacy items were all
 *  deleted. */
export const markContactForBackup = (
    state: SyncState,
    id: string,
): SyncState => {
    const items = { ...state.items }
    for (const key of contactKeysFor(state, id)) {
        const item = items[key] as SyncItemState
        if (item.status === BackupItemStatus.ACTIVE && item.knownVer > 0) {
            items[key] = { ...item, pendingDelete: false, pendingImport: false }
        } else {
            delete items[key]
        }
    }
    return { ...state, items }
}

/** Keeps the backup's copy of a contact the user is removing from this device.
 *  `name` is stamped here because this device may never have downloaded the
 *  item it pushed, and the review row has nothing else to render. */
export const keepContactInBackup = (
    state: SyncState,
    id: string,
    name: string,
): SyncState => {
    const items = { ...state.items }
    for (const key of contactKeysFor(state, id).filter(isLiveIn(state))) {
        items[key] = {
            ...(items[key] as SyncItemState),
            pendingImport: true,
            isDirty: false,
            pendingDelete: false,
            label: name,
        }
    }
    return { ...state, items }
}

const contactImportFailure = (
    state: SyncState,
    id: string,
    reason: string,
): { state: SyncState; summary: ContactImportSummary } => ({
    state,
    summary: { imported: 0, failed: [{ id, reason }] },
})

/** Re-reads the items rather than trusting the cached `label`, so `label` stays
 *  a pure display concern and imports have one code path. A record is the
 *  whole contact, so a legacy item is read only when no record is live. */
export const importContactFromBackup = async ({
    state,
    id,
    deps,
}: {
    state: SyncState
    id: string
    deps: ReviewActionDeps
}): Promise<{ state: SyncState; summary: ContactImportSummary }> => {
    const liveKeys = contactKeysFor(state, id).filter(isLiveIn(state))
    const hasRecord = liveKeys.some(isContactRecordKey)
    const readKeys = liveKeys.filter(
        key => !hasRecord || isContactRecordKey(key),
    )
    if (readKeys.length === 0)
        return contactImportFailure(state, id, 'Not present in the backup')

    const fetched = await deps.readItems(deps.backupId, deps.deviceId, readKeys)
    if (fetched.length === 0)
        return contactImportFailure(state, id, 'Not present in the backup')

    const records: ContactRecordPayload[] = []
    const legacy: ContactBackupPayload[] = []
    for (const item of fetched) {
        try {
            const plaintext = decryptWithDeps(item, deps)
            if (isContactRecordKey(item.key))
                records.push(parseContactRecordPayload(plaintext))
            else legacy.push(parseContactPayload(plaintext))
        } catch (error) {
            logger.warn('reviewActions: unreadable contact', { key: item.key })
            return contactImportFailure(state, id, toError(error).message)
        }
    }
    if (records.some(record => contactRecordEntries(record).length === 0))
        return contactImportFailure(state, id, 'Needs a newer version of Pera')

    const contacts = buildPulledContacts({ records, legacy })
    if (deps.isAborted()) throw new BackupSyncAbortedError()
    const summary = await deps.importContacts(contacts)
    if (summary.failed.length > 0) return { state, summary }

    const byKey = new Map(fetched.map(item => [item.key, item]))
    const items = { ...state.items }
    for (const key of liveKeys) {
        items[key] = {
            ...clearReviewed(items[key] as SyncItemState, byKey.get(key)),
            label: contacts[0]?.name ?? items[key]?.label,
        }
    }
    return { state: { ...state, items }, summary }
}

/** Each tracked record with its secret. The secret is named from the
 *  record's key, never matched on its cached address: a secret this device
 *  never downloaded (held for review, or first seen as a delete) has none. */
const passkeyKeysFor = (
    state: SyncState,
    credentialId: string,
): BackupItemKey[] =>
    trackedKeysUnder(state, credentialId, BACKUP_PASSKEYS_KEY_PREFIX).flatMap(
        key => {
            const secretKey = passkeyPartnerKey(key)
            return secretKey !== null && state.items[secretKey]
                ? [key, secretKey]
                : [key]
        },
    )

/** Mirror of `markContactForBackup`: a dead item's tombstone is dropped so it
 *  goes back at version 0, and one the server still holds keeps its version,
 *  or every push would conflict. */
export const markPasskeyForBackup = (
    state: SyncState,
    credentialId: string,
): SyncState => {
    const items = { ...state.items }
    for (const key of passkeyKeysFor(state, credentialId)) {
        const item = items[key] as SyncItemState
        if (item.status === BackupItemStatus.ACTIVE && item.knownVer > 0) {
            items[key] = { ...item, pendingDelete: false, pendingImport: false }
        } else {
            delete items[key]
        }
    }
    return { ...state, items }
}

/** Keeps the backup's copy of a credential the user is removing from this
 *  device. `label` is stamped here because this device may never have
 *  downloaded the item it pushed, and the review row has nothing else to
 *  render. */
export const keepPasskeyInBackup = (
    state: SyncState,
    credentialId: string,
    label: string,
): SyncState => {
    const key = liveKeyUnder(state, credentialId, BACKUP_PASSKEYS_KEY_PREFIX)
    if (key === null) return state

    const items = { ...state.items }
    for (const held of passkeyKeysFor(state, credentialId).filter(
        isLiveIn(state),
    )) {
        items[held] = {
            ...(items[held] as SyncItemState),
            pendingImport: true,
            isDirty: false,
            pendingDelete: false,
        }
    }
    items[key] = {
        ...(items[key] as SyncItemState),
        label,
        isAwaitingSecret: false,
    }
    return { ...state, items }
}

export const deletePasskeyFromBackup = async ({
    state,
    credentialId,
    deps,
}: {
    state: SyncState
    credentialId: string
    deps: ReviewActionDeps
}): Promise<BackupDeleteResult> => {
    const keys = passkeyKeysFor(state, credentialId).filter(isLiveIn(state))

    return { state: await deleteKeysFromBackup({ state, keys, deps }), keys }
}

const passkeyNotInBackup = (
    state: SyncState,
    credentialId: string,
): { state: SyncState; summary: PasskeyImportSummary } => ({
    state,
    summary: {
        imported: 0,
        skipped: [],
        failed: [{ credentialId, reason: 'Not present in the backup' }],
    },
})

const decryptWith =
    (deps: ReviewActionDeps) =>
    (item: FetchedItem): string =>
        deps.decrypt(item.payload, {
            encryptionKey: deps.encryptionKey,
            backupId: deps.backupId,
            key: item.key,
        })

/** Re-reads the items rather than trusting the cached `label`, so `label`
 *  stays a pure display concern and writes have one code path. An unreadable
 *  secret is not fatal: the import falls back to the owning seed, or reports
 *  the credential as skipped. */
export const importPasskeyFromBackup = async ({
    state,
    credentialId,
    deps,
}: {
    state: SyncState
    credentialId: string
    deps: ReviewActionDeps
}): Promise<{ state: SyncState; summary: PasskeyImportSummary }> => {
    const key = liveKeyUnder(state, credentialId, BACKUP_PASSKEYS_KEY_PREFIX)
    if (key === null) return passkeyNotInBackup(state, credentialId)
    const partner = passkeyPartnerKey(key)
    const secretKey =
        partner !== null && isLiveIn(state)(partner) ? partner : null

    const fetchedItems = await deps.readItems(
        deps.backupId,
        deps.deviceId,
        secretKey === null ? [key] : [key, secretKey],
    )
    const byKey = new Map(fetchedItems.map(item => [item.key, item]))
    const fetched = byKey.get(key)
    if (!fetched) return passkeyNotInBackup(state, credentialId)

    let payload
    try {
        payload = parsePasskeyPayload(decryptWith(deps)(fetched))
    } catch (error) {
        logger.warn('reviewActions: unreadable passkey', { key })
        return {
            state,
            summary: {
                imported: 0,
                skipped: [],
                failed: [
                    {
                        credentialId,
                        reason: toError(error).message,
                    },
                ],
            },
        }
    }

    const fetchedSecret = secretKey === null ? undefined : byKey.get(secretKey)
    let secret = null
    if (fetchedSecret) {
        try {
            secret = parsePasskeySecretsPayload(
                decryptWith(deps)(fetchedSecret),
            )
        } catch {
            logger.warn('reviewActions: unreadable passkey secret', {
                key: secretKey,
            })
        }
    }

    if (deps.isAborted()) throw new BackupSyncAbortedError()
    const summary = await deps.importPasskeys(
        [{ payload, secret }],
        deps.isAborted,
    )
    // Still held, so the row stays and Add can work once its wallet or key is here.
    const failed = unwrittenPasskeys(summary)
    if (failed.length > 0) return { state, summary: { ...summary, failed } }

    const items = {
        ...state.items,
        [key]: {
            ...clearReviewed(state.items[key] as SyncItemState, fetched),
            label: payload.displayName ?? payload.origin,
        },
    }
    if (secretKey !== null) {
        items[secretKey] = clearReviewed(
            state.items[secretKey] as SyncItemState,
            fetchedSecret,
        )
    }
    // Any skip left but `already-present` wrote nothing and never can: the row
    // goes, but it was not added.
    const unwritable = summary.skipped.filter(
        ({ reason }) => reason !== 'already-present',
    )
    return {
        state: { ...state, items },
        summary: { ...summary, failed: unwritable },
    }
}
