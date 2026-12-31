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
    CHAIN_IDS,
    type ChainDescriptor,
    type ChainFamily,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    chainAccountOf,
    seedMintableScheme,
    seedOf,
    signingKeyOn,
} from '../credentials'
import { standaloneKeySchemes } from '../credentials/eligibility'
import {
    AddressMismatchError,
    ChainNotEligibleError,
    DeviceAddressRequiredError,
    WalletCannotDeriveError,
} from '../errors'
import type { ChainAccount, EnableChainOptions, WalletAccount } from '../models'
import { isSameAddress } from '../utils'
import type { AccountUseCaseDeps } from './types'

export const assertExpectedAddress = (
    chainId: ChainId,
    derived: string,
    expected: Optional<string>,
): void => {
    if (expected !== undefined && !isSameAddress(chainId, derived, expected)) {
        throw new AddressMismatchError(expected, derived)
    }
}

const enabledDescriptors = (account: WalletAccount): ChainDescriptor[] =>
    getProvider()
        .chains.list()
        .filter(({ id }) => chainAccountOf(account, id) !== undefined)

/** The key a standalone account signs with in each family it is enabled in. */
const standaloneKeysByFamily = (
    account: WalletAccount,
    enabled: readonly ChainDescriptor[],
): Map<ChainFamily, string> => {
    const keys = new Map<ChainFamily, string>()
    for (const { id, family } of enabled) {
        const keyPairId = signingKeyOn(account, id)
        if (keyPairId !== undefined && !keys.has(family)) {
            keys.set(family, keyPairId)
        }
    }
    return keys
}

export const firstHeldAddress = (account: WalletAccount): Optional<string> =>
    CHAIN_IDS.map(id => chainAccountOf(account, id)?.address).find(
        address => address !== undefined,
    )

/** The entry the account's custody gives it on `chainId`, without writing it. */
export const resolveChainEntry = async (
    deps: Pick<AccountUseCaseDeps, 'keys' | 'scopeOn'>,
    account: WalletAccount,
    chainId: ChainId,
    { deviceAddress, claimOwner }: EnableChainOptions = {},
): Promise<ChainAccount> => {
    const { networkId } = deps.scopeOn(chainId)
    const { custody } = account
    if (custody.kind === 'local' && custody.seed === 'bip39') {
        const scheme = seedMintableScheme(chainId)
        const walletId = seedOf(account)
        if (scheme === undefined || walletId === undefined) {
            throw new WalletCannotDeriveError(walletId ?? account.id, chainId)
        }
        const { address, keyPairId } = await deps.keys.deriveHdKey(
            chainId,
            walletId,
            custody.hd,
            { scheme, networkId },
            claimOwner,
        )
        return { address, keyPairId }
    }
    if (custody.kind === 'local' && custody.seed === null) {
        const enabled = enabledDescriptors(account)
        const { family } = getChainDescriptor(chainId)
        const scheme = standaloneKeySchemes(enabled).get(family)
        const keyPairId = standaloneKeysByFamily(account, enabled).get(family)
        const publicKey =
            keyPairId === undefined
                ? undefined
                : deps.keys.publicKeyOf(keyPairId)
        if (scheme === undefined || keyPairId === undefined || !publicKey) {
            throw new ChainNotEligibleError(account.id, chainId)
        }
        return {
            address: addressCodecs
                .get(chainId)
                .fromPublicKey(publicKey, { scheme, networkId }),
            keyPairId,
        }
    }
    if (custody.kind === 'hardware' && deviceAddress === undefined) {
        throw new DeviceAddressRequiredError(chainId)
    }
    const heldAddressOf = () => {
        switch (custody.kind) {
            case 'hardware': {
                return deviceAddress
            }
            case 'watch': {
                return firstHeldAddress(account)
            }
            default: {
                return undefined
            }
        }
    }
    const held = heldAddressOf()
    const codec = addressCodecs.get(chainId)
    if (held === undefined || !codec.isValid(held, networkId)) {
        throw new ChainNotEligibleError(account.id, chainId)
    }
    return { address: codec.normalize(held) }
}
