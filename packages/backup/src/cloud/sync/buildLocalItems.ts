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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Nullable, Maybe } from '@perawallet/wallet-core-shared'
import {
    accountRecordAddresses,
    accountRecordType,
    BackupItemStatus,
    contactRecordAddresses,
    isAccountItemKey,
    isAccountRecordKey,
    isContactRecordKey,
    isNewerAccountRecord,
    isNewerContactRecord,
    joinAccountRecords,
    mergeAccountRecord,
    mergeContactRecord,
    type AccountRecordPayload,
    type ContactRecordPayload,
    type SyncItemState,
    type SyncState,
} from '../models'
import { itemContentHash } from './itemContentHash'
import { accountAddressesOf } from './serializeAccountItems'
import type {
    LocalItem,
    LocalSnapshot,
    SerializedAccount,
    SerializedItem,
} from './types'

/** Content hash ignores `updatedAt` so a pure timestamp bump is not "dirty". */
export const withContentHash = (item: SerializedItem): LocalItem => {
    const { payload } = item
    return {
        ...item,
        contentHash: itemContentHash(
            item.key,
            payload as Record<string, unknown>,
        ),
        ...identifiersOf(payload),
    }
}

// Both records are loose objects, which TypeScript won't narrow on `in`, so
// the guards say which key identifies each.
const isAccountRecordPayload = (
    payload: SerializedItem['payload'],
): payload is AccountRecordPayload => 'chains' in payload

const isContactRecordPayload = (
    payload: SerializedItem['payload'],
): payload is ContactRecordPayload => 'addresses' in payload

/** What the tracked item caches so review rows and actions can name it: the
 *  key itself is a hash. */
const identifiersOf = (
    payload: SerializedItem['payload'],
): Pick<LocalItem, 'address' | 'addresses' | 'accountType'> => {
    if (isAccountRecordPayload(payload)) {
        return {
            address: payload.chains[0]?.address ?? '',
            addresses: accountRecordAddresses(payload),
            accountType: accountRecordType(payload),
        }
    }
    if (isContactRecordPayload(payload)) {
        const addresses = contactRecordAddresses(payload)
        return { address: addresses[0] ?? '', addresses, accountType: null }
    }
    return {
        // A passkey has no address; its credential id is the identifier the
        // review buckets match on.
        address: 'address' in payload ? payload.address : payload.credentialId,
        accountType: 'type' in payload ? payload.type : null,
    }
}

export const buildLocalItems = async (
    accounts: WalletAccount[],
    serializeAccount: (
        a: WalletAccount,
    ) => Promise<Nullable<SerializedAccount>>,
): Promise<LocalSnapshot & { skippedAccounts: WalletAccount[] }> => {
    // Keyed map dedupes shared items (the hdSeed secret repeats across every
    // child of a seed with identical content). Last write wins; safe because
    // duplicate keys only ever carry byte-identical payloads, except records:
    // two accounts can hold one address on different chains.
    const byKey = new Map<string, LocalItem>()
    const skippedAccounts: WalletAccount[] = []
    for (const account of accounts) {
        const serialized = await serializeAccount(account)
        if (serialized === null) {
            skippedAccounts.push(account)
            continue
        }
        const items: Nullable<SerializedItem>[] = [
            serialized.record,
            serialized.secrets,
            ...(serialized.extraItems ?? []),
        ]
        for (const item of items) {
            if (!item) continue
            const { payload } = item
            const held = byKey.get(item.key)?.payload
            const local = withContentHash(
                held &&
                    isAccountRecordPayload(held) &&
                    isAccountRecordPayload(payload)
                    ? { ...item, payload: joinAccountRecords(held, payload) }
                    : item,
            )
            byKey.set(local.key, local)
        }
    }
    return {
        items: [...byKey.values()],
        skipped: skippedAccounts.length,
        skippedAccounts,
    }
}

const isRecordKey = (key: string): boolean =>
    isAccountRecordKey(key) || isContactRecordKey(key)

const isNewerRecord = (
    key: string,
    record: Maybe<Record<string, unknown>>,
): boolean =>
    isContactRecordKey(key)
        ? isNewerContactRecord(record)
        : isNewerAccountRecord(record)

/** Lays each account and contact record over the content its tracked item last
 *  held, so what this build can't read goes back to the server as it came. */
export const withTrackedRecords = (
    items: LocalItem[],
    state: SyncState,
): LocalItem[] =>
    items.map(item => {
        const remote = state.items[item.key]?.record
        if (!remote || !isRecordKey(item.key)) return item
        return withContentHash({
            key: item.key,
            type: item.type,
            payload: isContactRecordKey(item.key)
                ? mergeContactRecord(
                      remote,
                      item.payload as ContactRecordPayload,
                  )
                : mergeAccountRecord(
                      remote,
                      item.payload as AccountRecordPayload,
                  ),
        })
    })

/** Notes which accounts deleted from the backup are not on this device, so one
 *  that turns up later is known for a fresh import. Never call it with a list
 *  the accounts store failed to load: that reads as every account gone. */
export const withGoneTombstones = (
    state: SyncState,
    {
        items: localItems,
        skippedAccounts,
    }: Pick<
        Awaited<ReturnType<typeof buildLocalItems>>,
        'items' | 'skippedAccounts'
    >,
): SyncState => {
    const localKeys = new Set(localItems.map(item => item.key))
    const here = new Set([
        ...skippedAccounts.flatMap(accountAddressesOf),
        ...localItems.flatMap(item => item.addresses ?? []),
    ])
    const isGone = (key: string, tracked: SyncItemState): boolean => {
        if (localKeys.has(key)) return false
        const addresses =
            tracked.addresses ?? (tracked.address ? [tracked.address] : null)
        if (addresses) return !addresses.some(address => here.has(address))
        // One deleted before it was ever read here names no address.
        return isAccountRecordKey(key) && skippedAccounts.length === 0
    }
    return {
        ...state,
        items: Object.fromEntries(
            Object.entries(state.items).map(([key, tracked]) => [
                key,
                (isAccountRecordKey(key) || isAccountItemKey(key)) &&
                tracked.status === BackupItemStatus.IGNORED &&
                isGone(key, tracked)
                    ? { ...tracked, heldChains: [] }
                    : tracked,
            ]),
        ),
    }
}

/** Notes the chains each account is on here, from its own record rather than
 *  one laid over the backup's, and forgets them once the account is gone: if it
 *  comes back, a chain its import missed was not turned off here. */
export const withHeldChains = (
    state: SyncState,
    {
        items: localItems,
        skippedAccounts,
    }: Awaited<ReturnType<typeof buildLocalItems>>,
): SyncState => {
    const items = { ...state.items }
    const localKeys = new Set(localItems.map(item => item.key))
    // An account that could not be read is still here.
    const unread = new Set(skippedAccounts.flatMap(accountAddressesOf))
    for (const [key, tracked] of Object.entries(items)) {
        // Empty is `withGoneTombstones`' note, kept until the account is back.
        if (!tracked.heldChains?.length || localKeys.has(key)) continue
        if (tracked.addresses?.some(address => unread.has(address))) continue
        items[key] = { ...tracked, heldChains: undefined }
    }
    for (const { key, payload } of localItems) {
        const tracked = items[key]
        if (!tracked || !isAccountRecordPayload(payload)) continue
        const held = new Set(tracked.heldChains)
        for (const { chain } of payload.chains) held.add(chain)
        items[key] = { ...tracked, heldChains: [...held] }
    }
    return { ...state, items }
}

/**
 * Records went into reconcile laid over what the backup held before this
 * sync's deltas, and a delta may have brought a newer one since. Re-lays each
 * dirty record over that, so the push keeps what another device just wrote,
 * and stands down a push over a record a newer client now owns.
 */
export const refreshRecordsForPush = (
    state: SyncState,
    recordItems: LocalItem[],
): { state: SyncState; items: LocalItem[] } => {
    const items = withTrackedRecords(recordItems, state)
    const tracked = { ...state.items }
    for (const item of items) {
        const current = tracked[item.key]
        if (!isRecordKey(item.key) || !current?.isDirty) continue
        tracked[item.key] = isNewerRecord(item.key, current.record)
            ? { ...current, isDirty: false }
            : {
                  ...current,
                  localContentHash: item.contentHash,
                  record: item.payload as Record<string, unknown>,
              }
    }
    return { state: { ...state, items: tracked }, items }
}
