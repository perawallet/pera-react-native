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

import type { Optional } from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '../models'
import type { KeystoreSnapshot } from './credentialScheme'

/** Each of `keyIds` and every `parentKeyId` above it in `keys`. */
export const keyAncestors = (
    keyIds: readonly string[],
    keys: KeystoreSnapshot,
): ReadonlySet<string> => {
    const byId = new Map(keys.map(key => [key.id, key]))
    const referenced = new Set<string>()
    for (const keyId of keyIds) {
        let id: Optional<string> = keyId
        while (id !== undefined && !referenced.has(id)) {
            referenced.add(id)
            const parent: unknown = byId.get(id)?.metadata?.parentKeyId
            id = typeof parent === 'string' ? parent : undefined
        }
    }
    return referenced
}

export const accountKeyIds = (accounts: readonly WalletAccount[]): string[] =>
    accounts.flatMap(account =>
        Object.values(account?.chains ?? {}).flatMap(entry =>
            typeof entry?.keyPairId === 'string' ? entry.keyPairId : [],
        ),
    )
