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
import {
    buildAccount,
    canDerive,
    chainAccountOf,
    findPathHolder,
    seedMintableScheme,
    withEnablement,
} from '../credentials'
import { DuplicateAccountError, WalletCannotDeriveError } from '../errors'
import type { ClaimOwner } from '../key-claims'
import type { ChainEnabledBy, HdIndex, WalletAccount } from '../models'
import { blockingHolder } from '../store/accountListRules'
import { assertExpectedAddress } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

export const addChainAccount = async (
    deps: Pick<AccountUseCaseDeps, 'store' | 'keys' | 'scopeOn'>,
    walletId: string,
    chainId: ChainId,
    index: HdIndex,
    name?: string,
    expectedAddress?: string,
    enabledBy: ChainEnabledBy = 'created',
    claimOwner?: ClaimOwner,
    replacesWatch?: boolean,
): Promise<WalletAccount> => {
    const scheme = seedMintableScheme(chainId)
    if (
        scheme === undefined ||
        !canDerive(deps.store().accounts, walletId, chainId)
    ) {
        throw new WalletCannotDeriveError(walletId, chainId)
    }
    const { networkId } = deps.scopeOn(chainId)
    const { address, keyPairId } = await deps.keys.deriveHdKey(
        chainId,
        walletId,
        index,
        { scheme, networkId },
        claimOwner,
    )

    assertExpectedAddress(chainId, address, expectedAddress)

    // Read after the derivation: the store can change across the await.
    const { accounts } = deps.store()
    const addressHolder = blockingHolder(
        accounts,
        { chainId, networkId },
        address,
        replacesWatch,
    )
    if (addressHolder) {
        throw new DuplicateAccountError(address, addressHolder)
    }

    const entry = withEnablement({ address, keyPairId }, enabledBy)
    const holder = findPathHolder(accounts, walletId, index)
    if (!holder) {
        const account = buildAccount({
            name,
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: index.account, keyIndex: index.keyIndex },
            },
            chainId,
            chains: { [chainId]: entry },
        })
        return replacesWatch
            ? deps.store().writeAccountOverWatch(account)
            : deps.store().addAccount(account)
    }
    const existing = chainAccountOf(holder, chainId)
    if (existing) {
        throw new DuplicateAccountError(existing.address, holder)
    }
    return deps.store().writeAccountOverWatch({
        ...holder,
        chains: { ...holder.chains, [chainId]: entry },
    })
}
