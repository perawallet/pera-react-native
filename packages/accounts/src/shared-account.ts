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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    multisigAdapterFor,
    type MultisigParameters,
} from '@perawallet/wallet-core-multisig'
import type { Optional } from '@perawallet/wallet-core-shared'
import { buildAccount } from './credentials'
import { AddressMismatchError } from './errors'
import type { WalletAccount } from './models'
import { withMultisigParameters } from './multisig'
import { useAccountsStore } from './store'
import { isSameAddress } from './utils'

/**
 * The address the participants control. An invitation, QR code or link names an
 * address but isn't trusted for it: `AddressMismatchError` when that address
 * isn't the one its own participants give.
 */
export const sharedAccountAddress = (
    scope: ChainScope,
    parameters: MultisigParameters,
    claimedAddress: Optional<string>,
): string => {
    const address = multisigAdapterFor(scope).deriveAddress(parameters)
    if (
        claimedAddress !== undefined &&
        !isSameAddress(scope.chainId, claimedAddress, address)
    ) {
        throw new AddressMismatchError(claimedAddress, address)
    }
    return address
}

/** Saves the shared account. Throws `DuplicateAccountError` when the wallet
 *  holds its address, and what `sharedAccountAddress` throws. */
export const addSharedAccount = (
    scope: ChainScope,
    {
        name,
        parameters,
        claimedAddress,
    }: {
        name: string
        parameters: MultisigParameters
        claimedAddress: Optional<string>
    },
): WalletAccount => {
    const { chainId } = scope
    const address = sharedAccountAddress(scope, parameters, claimedAddress)
    return useAccountsStore.getState().addAccount(
        withMultisigParameters(
            buildAccount({
                name,
                custody: { kind: 'multisig' },
                chainId,
                chains: { [chainId]: { address } },
            }),
            chainId,
            parameters,
        ),
    )
}
