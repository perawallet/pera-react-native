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
    HdIndexLimit,
    LocalAccount,
    LocalKeySeed,
    WalletAccount,
    WalletCandidates,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { LedgerTransportType } from '@perawallet/wallet-core-hardware-wallet'
import type { Optional } from '@perawallet/wallet-core-shared'
import type {
    SerializedLedgerAccount,
    SerializedLedgerSelectableAccount,
} from '@modules/ledger'

/**
 * Where to go after an account is created + named, instead of the default
 * exit-to-Home. A generic nested-navigation descriptor so a flow (e.g. Pera
 * Card's Connect Funds) can resume itself without coupling the shared account
 * creation flow to it. Consumed by `useExitAccountFlow`.
 */
export type PostCreateReturnTarget = {
    name: string
    params?: object
}

export type SearchAccountsParams =
    | {
          mode?: 'existing'
          account: WalletAccount
          /** An HD rescan walks only these chains, e.g. the ones an earlier scan couldn't check. */
          chainIds?: ChainId[]
          /** The limits an earlier HD rescan stopped at; each goes one more default limit past the held indexes. */
          extendLimits?: HdIndexLimit[]
      }
    | {
          mode: 'import'
          walletKeyId: string
          /** What an earlier search of this import found, which a retry adds to. */
          previous?: WalletCandidates
          /** The limits `previous` stopped at; each goes one more default limit past what it found. */
          extendLimits?: HdIndexLimit[]
      }

export type ImportSelectAddressesParams =
    | {
          mode?: 'existing'
          accounts: LocalAccount[]
      }
    | {
          mode: 'import'
          walletKeyId: string
          accounts: LocalAccount[]
          /** Networks the search couldn't check, named on the selection. */
          failedChainIds?: ChainId[]
          /** `accounts` is the first account alone, offered because no activity was found. */
          isOriginFallback?: boolean
          /** The index limits the search stopped at; more accounts may lie past them. */
          reachedLimits?: HdIndexLimit[]
      }

/**
 * Param list for screens shared between OnboardingStackNavigator and
 * AddAccountStackNavigator. Both flows reach these screens after the user
 * picks an import method on `ImportAccountOptions`. Registered in one place
 * via `renderImportFlowScreens` (see `./shared-screens.tsx`).
 */
export type ImportFlowParamList = {
    /** `isScannerOpen`: the extension popup handed its QR scan off to this tab. */
    ImportAccountOptions: Optional<{ isScannerOpen?: boolean }>
    NameAccount: Optional<{
        account?: WalletAccount
        /** Override the post-naming destination (defaults to exit-to-Home). */
        returnTo?: PostCreateReturnTarget
        /** The chain whose address names the account; defaults to the home chain. */
        chainId?: ChainId
    }>
    ImportSelectAddresses: ImportSelectAddressesParams
    ImportRekeyedAddresses: {
        accounts: WalletAccount[]
        // True when the step before already saved accounts, so leaving this
        // screen ends a successful import rather than a rescan that found nothing.
        hasImportedAccounts: boolean
    }
    // `null` is the chain's standalone kind.
    // `wordCount` absent: the kind's first word count.
    ImportInfo: {
        accountType: LocalKeySeed
        wordCount?: number
    }
    ImportAccount: {
        accountType: LocalKeySeed
        wordCount?: number
    }
    ImportPrivateKey: { chainId: ChainId }
    SearchAccounts: SearchAccountsParams
    ScanAccountsResult: {
        /** The account the scan started from; a retry scans its wallet again. */
        account: WalletAccount
        /** Every account the scan created or turned a network on for. */
        changedAccountIds: string[]
        /** Of `changedAccountIds`, the ones the scan created. */
        createdAccountIds: string[]
        failedChainIds: ChainId[]
        isCancelled: boolean
        /** Something didn't finish, so a rerun may find more. */
        isIncomplete: boolean
        /** The index limits the scan stopped at; more accounts may lie past them. */
        reachedLimits: HdIndexLimit[]
    }
    // Each Ledger route runs on `chainId`; without one, the first chain with
    // Ledger on (see `useLedgerFlowChainId`).
    LedgerPair: Optional<{ chainId?: ChainId }>
    LedgerInstructions: Optional<{
        chainId?: ChainId
        transportType?: LedgerTransportType
    }>
    LedgerScan: Optional<{
        chainId?: ChainId
        transportType?: LedgerTransportType
    }>
    LedgerFetchAccounts: {
        chainId?: ChainId
        deviceId: string
        deviceName: string
        transportType: LedgerTransportType
    }
    LedgerSelectAccounts: {
        chainId?: ChainId
        deviceId: string
        deviceName: string
        transportType: LedgerTransportType
        accounts: SerializedLedgerAccount[]
    }
    LedgerVerify: {
        chainId?: ChainId
        deviceId: string
        deviceName: string
        transportType: LedgerTransportType
        selectedAccounts: SerializedLedgerSelectableAccount[]
    }
    LedgerTroubleshooting: Optional<{ chainId?: ChainId }>
    AsbImportInfo: undefined
    AsbImportBackup: undefined
    AsbImportKey: undefined
    AsbImportSelectAccounts: undefined
    AsbImportResult: {
        importedCount: number
        skippedDuplicateCount: number
        failedCount: number
    }
    PeraWebImportInfo: undefined
    PeraWebImportLoading: undefined
    PeraWebImportResult: {
        importedCount: number
        skippedDuplicateCount: number
        failedCount: number
    }
    CloudBackupRestorePassphrase: undefined
    CloudBackupRestoreEncryptionKey: undefined
    CloudBackupRestoreScan: undefined
    CloudBackupRestoreSelectAccounts: undefined
}

export type OnboardingStackParamList = ImportFlowParamList & {
    OnboardingHome: undefined
}

export type AddAccountStackParamList = ImportFlowParamList & {
    AddAccountHome: undefined
    AddAccountOptions: { chainId: ChainId }
    SelectHDWallet: {
        /** The chain the new account is created on. */
        chainId: ChainId
        /** Forwarded to NameAccount so the caller's flow can resume after naming. */
        returnTo?: PostCreateReturnTarget
    }
    WatchInfo: undefined
    PqEnterpriseConnect: undefined
    WatchAccount: Optional<{
        // Set by the watch-account / register-watch-account deeplinks so the
        // address field starts populated and the user only has to confirm.
        prefillAddress?: string
    }>
}
