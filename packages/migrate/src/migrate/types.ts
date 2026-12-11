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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type {
    useCreateAccount,
    useImportAccount,
    WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { useKMS } from '@perawallet/wallet-core-kms'
import type { MigrationAccountCounts } from '@perawallet/wallet-core-shared'
import type { WalletConnectV1SessionKeyStore } from '@perawallet/wallet-core-walletconnect'
import type {
    LegacyAccount,
    LegacyHDWallet,
} from '@perawallet/wallet-extension-platform'

export type MigrationFailure = {
    address: string
    name: string
    reason: string
}

export type MigrationResult = {
    imported: number
    skipped: number
    failed: MigrationFailure[]
    /** Accounts imported as watch-only that held no signing material. */
    downgraded: number
    /** Imported accounts by the custody they were imported with. */
    importedByKind: MigrationAccountCounts
}

export type MigrationDeps = {
    importAccount: ReturnType<typeof useImportAccount>
    createHdWalletAccount: ReturnType<
        typeof useCreateAccount
    >['createHdWalletAccountForSeed']
    createHDWalletKey: ReturnType<typeof useKMS>['createHDWalletKey']
    hasSeedWithEntropy: ReturnType<typeof useKMS>['hasSeedWithEntropy']
    markAccountBackedUp?: (account: WalletAccount) => void
    /** Defaults to the keystore, as the v1 handler and blob importer do. */
    walletConnectSessionKeys?: WalletConnectV1SessionKeyStore
}

export type MigrationRunOptions = MigrationDeps & {
    /** The chain Pera 6 accounts and their extras migrate onto; Pera 6 data names none. */
    chainId: ChainId
}

export type ImportedHdRoot = {
    seedKeyId: string
}

export type MigrateAccountArgs = MigrationDeps & {
    account: LegacyAccount
    hdSeedsById: Map<string, LegacyHDWallet>
    importedHdRoots: Map<string, ImportedHdRoot>
}

export type MigratedAccount = {
    account: WalletAccount
    /** True when a record that was not a watch account, and held no signing material, was imported as watch-only. */
    isDowngradedToWatch: boolean
}

export type MigratedAccountPair = {
    created: WalletAccount
    legacy: LegacyAccount
}
