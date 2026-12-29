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

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { BackupItemStatus, type SyncItemState, type SyncState } from '../models'
import { canonicalJson } from './canonicalize'

type Item = Optional<SyncItemState>

const isSame = (a: Item, b: Item): boolean =>
    a === b ||
    (a !== undefined &&
        b !== undefined &&
        canonicalJson(a) === canonicalJson(b))

/** What the user, or the backup's own deletion, decided about an item. */
const choiceOf = (item: Item): string =>
    [
        item?.status ?? BackupItemStatus.ACTIVE,
        item?.pendingImport === true,
        item?.pendingDelete === true,
    ].join('|')

/** An item both sides changed. The side that decided something about it wins
 *  over one that only synced it, at the newest version either saw. */
const mergeItem = (
    before: Item,
    theirs: SyncItemState,
    ours: SyncItemState,
): SyncItemState => {
    const chosen = choiceOf(ours) === choiceOf(before) ? theirs : ours
    const newest = theirs.knownVer > ours.knownVer ? theirs : ours
    // It describes the backup's copy at `baseVer`, so it goes with that.
    const { isImportedOverWatch } =
        chosen.baseVer === newest.baseVer ? chosen : newest
    return {
        ...chosen,
        knownVer: newest.knownVer,
        baseVer: newest.baseVer,
        lastRemoteHash: newest.lastRemoteHash,
        isImportedOverWatch,
    }
}

/**
 * What a run that started from `base` may save as `next`, when another
 * extension page has saved `stored` since. Null when that page turned the
 * backup off or set up another one: this run's state must not bring it back.
 */
export const mergeSyncState = ({
    base,
    stored,
    next,
}: {
    base: Nullable<SyncState>
    stored: Nullable<SyncState>
    next: SyncState
}): Nullable<SyncState> => {
    if (stored === base) return next
    if (stored === null || stored.backupId !== next.backupId) return null

    const items: Record<string, SyncItemState> = { ...next.items }
    const keys = new Set([
        ...Object.keys(base?.items ?? {}),
        ...Object.keys(stored.items),
    ])
    for (const key of keys) {
        const before = base?.items[key] as Item
        const theirs = stored.items[key] as Item
        if (isSame(before, theirs)) continue
        const ours = items[key] as Item
        if (theirs === undefined) {
            if (isSame(before, ours)) delete items[key]
        } else if (ours === undefined || isSame(before, ours)) {
            items[key] = theirs
        } else {
            items[key] = mergeItem(before, theirs, ours)
        }
    }
    return {
        ...next,
        items,
        // Every item either side pulled is in `items`, so neither side's
        // changes need fetching again.
        lastSyncedSeq: Math.max(next.lastSyncedSeq, stored.lastSyncedSeq),
    }
}
