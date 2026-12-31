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

import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { buildAccount, eligibleChains, findAddressHolder } from '../credentials'
import { DuplicateAccountError, InvalidChainAddressError } from '../errors'
import type { WalletAccount } from '../models'
import { isSameAddress } from '../utils'
import { withDiscoveredChains } from './probeChainEntries'
import { firstHeldAddress } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

export const importWatchAccount = async (
    deps: Pick<
        AccountUseCaseDeps,
        'store' | 'keys' | 'scopeOn' | 'activityCheckOf'
    >,
    chainId: ChainId,
    address: string,
    name?: string,
): Promise<WalletAccount> => {
    const scope = deps.scopeOn(chainId)
    const codec = addressCodecs.get(chainId)
    if (!codec.isValid(address, scope.networkId)) {
        throw new InvalidChainAddressError(chainId)
    }
    const normalized = codec.normalize(address)
    const { accounts } = deps.store()
    const holder = findAddressHolder(accounts, scope, normalized)
    if (holder) throw new DuplicateAccountError(normalized, holder)
    const watcher = accounts.find(account => {
        if (account.custody.kind !== 'watch') return false
        const held = firstHeldAddress(account)
        return (
            held !== undefined &&
            eligibleChains(account).includes(chainId) &&
            isSameAddress(chainId, held, normalized)
        )
    })
    if (watcher) {
        return deps.store().enableChain(watcher.id, chainId, 'user')
    }
    const draft = buildAccount({
        name,
        custody: { kind: 'watch' },
        chainId,
        chains: { [chainId]: { address: normalized } },
    })
    const { account } = await withDiscoveredChains(
        deps,
        draft,
        accounts,
        chainId,
    )
    return deps.store().addAccount(account)
}
