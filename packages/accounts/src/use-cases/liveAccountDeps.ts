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

import { keyDerivations } from '@perawallet/wallet-core-chain-contract'
import {
    selectChainNetworkId,
    useNetworkStore,
} from '@perawallet/wallet-core-chain-shared'
import { kmsCore } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { accountsChainAdapters, deriveHdKeyForAccount } from '../chain-adapter'
import { discoverWalletActivity } from '../hd-walk'
import { recordAuthorities } from '../store/recordAuthority'
import type { AccountUseCaseDeps } from './types'

// The provider and the chain adapters register at boot, so every member looks
// them up when it is called, never while this module loads.
export const liveAccountDeps = (
    store: AccountUseCaseDeps['store'],
): AccountUseCaseDeps => ({
    store,
    keys: {
        importRawKey: (chainId, privateKey, opts) =>
            keyDerivations.get(chainId).importRawKey(kmsCore, privateKey, opts),
        deriveHdKey: (...args) => deriveHdKeyForAccount(...args),
        publicKeyOf: keyPairId => kmsCore.getKey(keyPairId)?.publicKey,
        hdKeyPairId: (chainId, seedKeyId, index) =>
            accountsChainAdapters.get(chainId).hdKeyPairId(seedKeyId, index),
        removeKey: keyPairId => getProvider().key.store.remove(keyPairId),
    },
    scopeOn: chainId => ({
        chainId,
        networkId: selectChainNetworkId(useNetworkStore.getState(), chainId),
    }),
    activityCheckOf: chainId =>
        accountsChainAdapters.has(chainId)
            ? (addresses, scope) =>
                  accountsChainAdapters
                      .get(chainId)
                      .checkActivity(addresses, scope)
            : undefined,
    walkWallet: params => discoverWalletActivity(params),
    recordAuthorities: authorities => recordAuthorities(authorities),
})
