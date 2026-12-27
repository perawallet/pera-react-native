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
    BACKUP_SECRETS_KEY_PREFIX,
    BackupItemStatus,
    isAccountKey,
    isPasskeyItemKey,
    passkeyPartnerKey,
    type BackupItemKey,
    type SyncItemState,
} from '../models'
import type { PulledAccount } from '../restore'
import type {
    ImportSummary,
    PasskeyImportSummary,
    PasskeySkipReason,
} from './types'

/** Corrupt data or an import this client can't do fails the same way on every
 *  sync, so the re-read stops here until a chain becomes readable or the item
 *  changes remotely. */
export const MAX_IMPORT_ATTEMPTS = 3

export const isImportRetryDue = (item: SyncItemState): boolean => {
    const failures = item.importFailures ?? 0
    return failures > 0 && failures < MAX_IMPORT_ATTEMPTS
}

/** What a stopped import had stored, out of the items it adopted. An account
 *  that is only partly in is left unread and owed a retry, which also keeps the
 *  next sync from taking that part for a local edit. */
export const storedBeforeStop = (
    adopted: Record<BackupItemKey, SyncItemState>,
    accounts: readonly PulledAccount[],
    storedGroups: ReadonlyMap<string, boolean>,
): Record<BackupItemKey, SyncItemState> =>
    Object.fromEntries(
        Object.entries(adopted).flatMap(([key, item]) => {
            const addresses = item.addresses ?? [item.address]
            const stored = accounts
                .filter(({ address }) => addresses.includes(address))
                .map(({ group }) => storedGroups.get(group))
            if (stored.length === 0 || stored.includes(undefined)) return []
            return [
                [
                    key,
                    stored.includes(false)
                        ? { ...item, localContentHash: null, importFailures: 1 }
                        : item,
                ],
            ]
        }),
    )

/** `items` is mutated in place. A failed item is left unread, which is what
 *  sends it back through the next sync's read; a success clears the count.
 *  Only account and secrets keys count: a contact can share a failed address. */
export const recordImportResults = (
    items: Record<BackupItemKey, SyncItemState>,
    keys: Iterable<BackupItemKey>,
    failed: ImportSummary['failed'],
): void => {
    const failedAddresses = new Set(failed.map(failure => failure.address))
    for (const key of keys) {
        if (!isAccountKey(key) && !key.startsWith(BACKUP_SECRETS_KEY_PREFIX))
            continue
        const item = items[key]
        if (!item?.address) continue
        // A record fails when any of its chains does.
        const addresses = item.addresses ?? [item.address]
        if (addresses.some(address => failedAddresses.has(address))) {
            items[key] = {
                ...item,
                localContentHash: null,
                importFailures: (item.importFailures ?? 0) + 1,
            }
        } else if (item.importFailures !== undefined) {
            const { importFailures: _, ...succeeded } = item
            items[key] = succeeded
        }
    }
}

/** Adding one later can work: its wallet or its key may arrive by then. Any
 *  other skip is a credential already here, or one Add could never write. */
const ADDABLE_SKIP_REASONS: readonly PasskeySkipReason[] = [
    'seed-missing',
    'secret-missing',
]

type PasskeyImportMisses = Pick<PasskeyImportSummary, 'skipped' | 'failed'>

export const unwrittenPasskeys = ({
    skipped,
    failed,
}: PasskeyImportMisses): PasskeyImportSummary['failed'] => [
    ...failed,
    ...skipped.filter(({ reason }) => ADDABLE_SKIP_REASONS.includes(reason)),
]

/** `items` is mutated in place. Holds each credential that was not written, so
 *  review offers it; sync would not read it again. */
export const holdUnwrittenPasskeys = (
    items: Record<BackupItemKey, SyncItemState>,
    misses: PasskeyImportMisses,
): void => {
    const unwritten = new Set(
        unwrittenPasskeys(misses).map(({ credentialId }) => credentialId),
    )
    for (const [recordKey, record] of Object.entries(items)) {
        if (!isPasskeyItemKey(recordKey)) continue
        if (!record.address || !unwritten.has(record.address)) continue
        if (record.status !== BackupItemStatus.ACTIVE) continue
        const secretKey = passkeyPartnerKey(recordKey)
        const secret = secretKey === null ? undefined : items[secretKey]
        const hasSecret = secret?.status === BackupItemStatus.ACTIVE
        items[recordKey] = {
            ...record,
            pendingImport: true,
            isAwaitingSecret: !hasSecret,
        }
        if (secretKey !== null && hasSecret)
            items[secretKey] = { ...secret, pendingImport: true }
    }
}
