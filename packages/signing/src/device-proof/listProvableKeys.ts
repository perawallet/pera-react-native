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
    credentialScheme,
    chainAccountOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    isSameSigningScheme,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'

export type ProvableKey = {
    /** The API's name for the chain; one name can cover several chain ids. */
    chain: string
    address: string
    chainId: ChainId
    keyPairId: string
}

// The backend verifies a chain's primary scheme only.
const signsWithPrimaryScheme = (
    account: WalletAccount,
    chainId: ChainId,
): boolean => {
    const descriptor = getChainDescriptor(chainId)
    const scheme = credentialScheme(account, descriptor)
    return (
        scheme !== null &&
        isSameSigningScheme(scheme, descriptor.signing.schemes[0])
    )
}

/**
 * The keys in the key store that can prove themselves without the user, one per
 * API chain and address. Delegation is not followed: the backend applies it.
 */
export const listProvableKeys = (
    accounts: readonly WalletAccount[],
): ProvableKey[] => {
    const keys = new Map<string, ProvableKey>()
    for (const account of accounts) {
        if (account.custody.kind !== 'local') continue
        for (const { chainId, proof } of deviceChainAdapters.list()) {
            const entry = chainAccountOf(account, chainId)
            if (!proof || !entry?.keyPairId) continue
            if (!signsWithPrimaryScheme(account, chainId)) continue
            const { chain } = proof
            const address = proof.addressOf(entry.address)
            const id = `${chain}:${address}`
            if (keys.has(id)) continue
            keys.set(id, {
                chain,
                address,
                chainId,
                keyPairId: entry.keyPairId,
            })
        }
    }
    return [...keys.values()]
}
