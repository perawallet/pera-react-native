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

import type { AccountQueue } from './accountQueue'
import { addChainAccount } from './addChainAccount'
import { addDelegatedWatchAccounts } from './addDelegatedWatchAccounts'
import { addHardwareChainAccount } from './addHardwareChainAccount'
import { disableChains } from './disableChains'
import { discoverChains } from './discoverChains'
import { discoverWalletAccounts } from './discoverWalletAccounts'
import { enableChain } from './enableChain'
import { importAccountFromPrivateKey } from './importAccountFromPrivateKey'
import { importWatchAccount } from './importWatchAccount'
import type { AccountUseCaseDeps, AccountUseCases } from './types'

export const createAccountUseCases = (
    deps: AccountUseCaseDeps,
    queue: AccountQueue,
): AccountUseCases => ({
    importAccountFromPrivateKey: (...args) =>
        importAccountFromPrivateKey(deps, ...args),
    importWatchAccount: (...args) => importWatchAccount(deps, ...args),
    addChainAccount: (...args) => addChainAccount(deps, ...args),
    addHardwareChainAccount: (...args) =>
        addHardwareChainAccount(deps, ...args),
    addDelegatedWatchAccounts: (...args) =>
        addDelegatedWatchAccounts(deps, ...args),
    // Nothing queued under an account may enable a chain on that same account
    // through the store: it would wait on itself.
    enableChain: (accountId, chainId, enabledBy, options) =>
        queue(accountId, () =>
            enableChain(deps, accountId, chainId, enabledBy, options),
        ),
    disableChains: (accountId, chainIds) =>
        queue(accountId, () => disableChains(deps, accountId, chainIds)),
    discoverChains: accountId =>
        queue(accountId, () => discoverChains(deps, accountId)),
    discoverWalletAccounts: (walletId, options) =>
        queue(`wallet:${walletId}`, () =>
            discoverWalletAccounts(deps, walletId, options),
        ),
})
