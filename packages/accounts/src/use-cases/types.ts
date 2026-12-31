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
    ChainId,
    ChainScope,
    DerivedAccount,
    DeriveOpts,
    ImportedAccount,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { discoverWalletActivity } from '../hd-walk'
import type { ClaimOwner } from '../key-claims'
import type { AccountsState, HdIndex } from '../models'
import type { recordAuthorities } from '../store/recordAuthority'

/** The slice of the accounts store a use-case can see. */
export type AccountsStorePort = Pick<
    AccountsState,
    | 'accounts'
    | 'setAccounts'
    | 'addAccount'
    | 'addAccounts'
    | 'writeAccountOverWatch'
    | 'enableChain'
    | 'addChainAccount'
>

export type AccountKeys = {
    importRawKey: (
        chainId: ChainId,
        privateKey: Uint8Array,
        opts: DeriveOpts,
    ) => Promise<ImportedAccount>
    /** Claims the key while it derives. */
    deriveHdKey: (
        chainId: ChainId,
        seedKeyId: string,
        index: HdIndex,
        opts: DeriveOpts,
        claimOwner?: ClaimOwner,
    ) => Promise<DerivedAccount>
    publicKeyOf: (keyPairId: string) => Optional<Uint8Array>
    hdKeyPairId: (chainId: ChainId, seedKeyId: string, index: HdIndex) => string
    removeKey: (keyPairId: string) => Promise<void>
}

export type ActivityCheck = (
    addresses: string[],
    scope: ChainScope,
) => Promise<Map<string, boolean>>

export type AccountUseCaseDeps = {
    store: () => AccountsStorePort
    keys: AccountKeys
    /** The chain on its selected network. */
    scopeOn: (chainId: ChainId) => ChainScope
    /** `undefined` when the chain has no accounts adapter; checked before anything is derived for it. */
    activityCheckOf: (chainId: ChainId) => Optional<ActivityCheck>
    walkWallet: typeof discoverWalletActivity
    recordAuthorities: typeof recordAuthorities
}

export type AccountUseCases = Pick<
    AccountsState,
    | 'importAccountFromPrivateKey'
    | 'importWatchAccount'
    | 'enableChain'
    | 'disableChains'
    | 'discoverChains'
    | 'discoverWalletAccounts'
    | 'addChainAccount'
    | 'addHardwareChainAccount'
    | 'addDelegatedWatchAccounts'
>
