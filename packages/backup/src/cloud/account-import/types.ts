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
    AccountsState,
    useImportAccount,
    WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type {
    ChainId,
    ChainKeyStore,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { PreparedHDMasterKey } from '@perawallet/wallet-core-kms'
import type { BackupChainAdapter } from '../../chain-adapter'
import type { ImportSummary } from '../sync/types'

export type ImportFailure = ImportSummary['failed'][number]

/** The part of the accounts store an import can see. */
export type ImportAccountsStore = Pick<
    AccountsState,
    | 'accounts'
    | 'writeAccountOverWatch'
    | 'addChainAccount'
    | 'enableChain'
    | 'importAccountFromPrivateKey'
    | 'discoverChains'
>

export type ImportKms = {
    /** What the backup chain adapter derives through. */
    keyStore: ChainKeyStore
    /** The keystore's seeds by id, as of the render that bound the import. */
    seedKeys: ReadonlyMap<string, unknown>
    hasSeedWithEntropy: (seedKeyId: string) => boolean
    persistHDMasterKey: (prepared: PreparedHDMasterKey) => Promise<unknown>
    removeKeyAndChildren: (keyId: string) => Promise<void>
}

export type CloudBackupImportDeps = {
    scope: ChainScope
    /** Call again for every read: the batch depends on seeing its own writes. */
    store: () => ImportAccountsStore
    kms: ImportKms
    importAccount: ReturnType<typeof useImportAccount>
    updateAccount: (account: WalletAccount) => void
    restorePasskeyPrfRoots: (chainId: ChainId) => Promise<void>
}

/** The deps plus what one run adds. */
export type ImportContext = CloudBackupImportDeps & {
    adapter: BackupChainAdapter
    isStopped: () => boolean
    abortIfStopped: () => void
    /** What the abort error reports; see `BackupSyncAbortedError`. */
    storedGroups: Map<string, boolean>
}
