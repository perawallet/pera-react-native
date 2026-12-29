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

export const name = '@perawallet/wallet-core-accounts'

export * from './constants'
export * from './import-formats'
export * from './multisig'
export * from './shared-account'
export * from './models'
export * from './credentials'
export * from './hooks'
export * from './errors'
export * from './hd-path'
export * from './utils'
export * from './account-names'
export * from './migrationAccountKind'
export * from './signer-resolution'
export * from './signingAccountAddresses'
export * from './connectionAccountSelection'
export * from './chain-adapter'
export { receivesUnaskedAssets, canHideHolding } from './chainProtocol'
export * from './presentation-adapter'
export * from './account-discovery'
export * from './hd-walk'
export * from './db'
export * from './cleanup'
export * from './import-session'
export * from './reconcile'

export {
    rehydrateAccountsStore,
    whenAccountsHydrationSettled,
    ensureAccountsWritable,
    isAccountsStoreWriteBlocked,
    isAccountsStoreTrustedForDeletion,
    isNamedByPreservedRecord,
    accountIdsNeedingAttention,
    backfillAccountRecords,
    useAccountsStore,
    useAccountChainStateStore,
    countKeylessAccounts,
    useAccountRecoveryStore,
    useAccountRemovalTombstoneStore,
    useFoundAccountDeclinesStore,
    useHoldingsRefreshStore,
    useHiddenTokensStore,
    hiddenAssetIdsOf,
    useKeptTokensStore,
    keptAssetIdsOf,
    isUnapprovedHolding,
    useHeldListedTokensStore,
    assetIdsIn,
    unionTokenSets,
    hydrateAccountChainStates,
    recordAuthority,
    getAllAccounts,
    withSelectedChains,
    getSelectedAccount,
    getSelectedAccountId,
    setSelectedAccountId,
    importAccountFromPrivateKey,
    addHardwareChainAccount,
    upgradeWatchAccountToHardware,
    updateHardwareDetails,
    withWatchReplaced,
    type AccountChainStateSlice,
    type AccountReconciliationResult,
    type HiddenTokens,
    type SetTokenHiddenParams,
    type HideTokensParams,
    type KeptTokens,
    type SetTokenKeptParams,
    type KeepTokensParams,
    type HeldListedTokens,
    type AddHeldListedTokensParams,
    type HeldListedTokensState,
    settleInboxTokens,
    type InboxToken,
} from './store'
export {
    fetchAndPersistAccount,
    ensureAccountFetched,
    settleAccountFetches,
    subscribeToAccountChanges,
    syncAndEnrichNewAccount,
    type AccountSyncResult,
} from './sync/account-syncer'
export {
    endDatabaseSessionsOnWipe,
    followWipeInProgress,
    WIPE_IN_PROGRESS_KEY,
} from './sync/endDatabaseSessionsOnWipe'
export {
    getPasskeyAnchorSeedIds,
    requirePasskeyAnchorSeedIds,
} from './import-session/provisionalImportSeeds'

export {
    setPendingAccountRollback,
    clearPendingAccountRollback,
    consumePendingAccountRollback,
    takePendingAccountRollback,
    usePendingAccountCreationStore,
} from './store'

export {
    setPendingImportMnemonic,
    consumePendingImportMnemonic,
    usePendingImportMnemonicStore,
} from './store'
