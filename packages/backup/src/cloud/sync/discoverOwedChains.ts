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

import type { BackupSyncSources } from './types'

/** Restored accounts not yet searched for activity on their other chains. A
 *  later import finds them already held, so nothing else would search them. */
const owed = new Set<string>()

export const oweChainDiscovery = (accountId: string): void => {
    owed.add(accountId)
}

/** A stop leaves the rest owed, and the search it landed in too: that one may
 *  have lost its network. */
export const discoverOwedChains = async (
    accounts: Pick<BackupSyncSources, 'listAccounts' | 'discoverChains'>,
    isStopped: () => boolean,
): Promise<void> => {
    for (const accountId of owed) {
        if (isStopped()) return
        if (accounts.listAccounts().some(({ id }) => id === accountId)) {
            await accounts.discoverChains(accountId)
            if (isStopped()) return
        }
        owed.delete(accountId)
    }
}
