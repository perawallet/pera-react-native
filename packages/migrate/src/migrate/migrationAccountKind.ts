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
import type { MigrationAccountKind } from '@perawallet/wallet-core-shared'

/** Counts an imported account by custody: a `local` account with no seed holds its own key. */
export const migrationAccountKindOf = (
    account: WalletAccount,
): MigrationAccountKind => {
    const { custody } = account
    if (custody.kind !== 'local') return custody.kind
    if (custody.seed === null) return 'single-key'
    return custody.seed === 'bip39' ? 'hd' : 'post-quantum'
}
