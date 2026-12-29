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

import { isAccountsStoreTrustedForDeletion } from '@perawallet/wallet-core-accounts'
import { logger } from '@perawallet/wallet-core-shared'
import { readItems } from '../api'
import { decryptItemPayload } from '../crypto/itemPayload'
import { isLegacyItemKey, type SyncState } from '../models'
import { applyDeltas } from './applyDeltas'
import { withGoneTombstones } from './buildLocalItems'
import { fetchDeltaOrRebuild, fetchManifestOrNull } from './rebuildFromManifest'
import { reconcileLocalSettings } from './reconcileSettings'
import { BackupSyncAbortedError } from './types'
import type { SyncEngineDeps } from './types'

/** WebSocket-triggered lightweight pull: fetch deltas from the local cursor and
 *  apply them (download/decrypt/import remote changes). No reconcile, no push —
 *  that's `syncBackup`'s job on the periodic/foreground cycle. `now` is injected
 *  for deterministic tests. */
export const pullBackupDeltas = async (
    deps: Pick<
        SyncEngineDeps,
        | 'backupId'
        | 'deviceId'
        | 'encryptionKey'
        | 'importAccounts'
        | 'importContacts'
        | 'isAborted'
        | 'listAccounts'
        | 'onImported'
        | 'importPasskeys'
        | 'getSettings'
        | 'importSettings'
        | 'hashAddress'
    >,
    state: SyncState,
    now: number = Date.now(),
): Promise<SyncState> => {
    const accounts = isAccountsStoreTrustedForDeletion()
        ? deps.listAccounts()
        : null
    // Fetched up front: it is the only bound on the seqs the deltas carry.
    const manifest = await fetchManifestOrNull(deps)
    const { deltas, state: fetchedState } = await fetchDeltaOrRebuild(
        deps,
        state,
        manifest,
    )

    /* The socket has to refuse what `syncBackup` refuses, or an `itemsUpdated`
     * event imports a legacy backup behind that refusal. */
    const legacyKeyCount = deltas.filter(delta =>
        isLegacyItemKey(delta.key),
    ).length
    if (legacyKeyCount > 0) {
        logger.warn(
            'pullBackupDeltas: backup uses legacy address keys, refusing to apply',
            { legacyKeyCount },
        )
        return { ...state, lastSyncResult: 'FAILED' }
    }

    if (deps.isAborted()) throw new BackupSyncAbortedError()
    const applied = await applyDeltas({
        state: fetchedState,
        deltas,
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
    const next = reconcileLocalSettings(
        accounts
            ? withGoneTombstones(applied, {
                  items: [],
                  skippedAccounts: accounts,
              })
            : applied,
        deps,
        now,
    )

    // A pull reads no account key and pushes nothing, so only a full sync can
    // tell that what the last one left out is in.
    if (
        state.lastSyncResult === 'INCOMPLETE' ||
        state.lastSyncResult === 'FAILED'
    )
        return next

    // A device that only ever receives over the socket never runs `syncBackup`,
    // so without this it reads as never-synced with a full account list.
    return {
        ...next,
        lastSyncedAt: now,
        lastSyncResult: 'SUCCESS',
    }
}
