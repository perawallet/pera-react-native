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

import type {
    Migration,
    MigrationUtils,
} from '@algorandfoundation/provider-migrations'
import { METADATA_PREFIX } from '@algorandfoundation/react-native-keystore'
import type { PeraMigrationContext } from '../types'
import { deferRevisionToNextLaunch } from '../deferredRevisions'
import { migration as normalizeRecords } from './0001-normalize-canary13-records'
import { migration as rematerializeCredentials } from './0002-rematerialize-passkey-credentials'
import { migration as mintMainKey } from './0003-mint-passkey-main-key'
import { migration as relinkEntropy } from './0007-relink-hd-entropy-by-derivation'

/**
 * Runs repairs 0001 to 0003, and 0007, again.
 *
 * Those bodies recorded a locked Keychain or an unavailable master key as a
 * decision about the record, and the declined note is permanent, so a device
 * that booted locked never got them applied. The note is kept per module, so
 * the ids 0001 to 0003 wrote cannot be told apart from 0007's (both are `k/`
 * ids) or from 0006's (flat ids). Every noted id that names a `k/` record is
 * forgotten and the four bodies decide again, under supervision, so one that
 * is still declined comes back and one that hits a fault defers.
 *
 * 0007 is included so its notes are decided again, not just dropped. Flat ids
 * stay in the note: nothing reads them again.
 */
export const migration: Migration<PeraMigrationContext> = {
    id: 8,
    name: 'rerun-early-repairs',
    up: async (
        context: PeraMigrationContext,
        utils: MigrationUtils,
    ): Promise<void> => {
        const { storage, declined } = context

        let listed: Set<string>
        try {
            listed = new Set(
                storage
                    .getAllKeys()
                    .filter(key => key.startsWith(METADATA_PREFIX))
                    .map(key => key.slice(METADATA_PREFIX.length)),
            )
        } catch {
            deferRevisionToNextLaunch(utils.revision.module, utils.revision.id)
            return
        }

        // Before the bodies run, so a record they decline again is noted again.
        declined.forget(
            utils.revision.module,
            declined.read(utils.revision.module).filter(id => listed.has(id)),
        )

        await normalizeRecords.up(context, utils)
        await rematerializeCredentials.up(context, utils)
        await mintMainKey.up(context, utils)
        await relinkEntropy.up(context, utils)
    },
}
