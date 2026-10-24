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
    authorityOf,
    chainAccountOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    multisigAdapterFor,
    type MultisigChainAdapter,
    type MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'

/**
 * The backend is a relay, not a trust anchor, for what a participant cosigns.
 * `localAccounts` names the senders the joint account authorizes through a rekey.
 *
 * @throws Error when the request must not be cosigned.
 */
export const validateCosignRequest = (
    signRequest: MultisigSignRequest,
    localAccounts: WalletAccount[],
    scope: ChainScope,
    adapter: MultisigChainAdapter = multisigAdapterFor(scope),
): void => {
    const { address } = signRequest.multisigAccount
    const jointAuthorizedSenders = new Set([
        address,
        ...localAccounts
            .filter(account => authorityOf(account, scope) === address)
            .flatMap(
                account =>
                    chainAccountOf(account, scope.chainId)?.address ?? [],
            ),
    ])
    const validation = adapter.validateSignRequest(
        signRequest,
        jointAuthorizedSenders,
    )
    switch (validation.kind) {
        case 'valid': {
            return
        }
        case 'address-mismatch': {
            throw new Error(
                `Sign request ${signRequest.id}: joint account address does not derive from its participant set`,
            )
        }
        case 'no-transactions': {
            throw new Error(
                `Sign request ${signRequest.id} has no transaction lists`,
            )
        }
        case 'unauthorized-sender': {
            throw new Error(
                `Sign request ${signRequest.id}: transaction ${validation.txIndex} is not authorized by the joint account ${address}`,
            )
        }
        default: {
            // An adapter can return a verdict newer than this switch; only
            // `valid` may let a cosign through.
            const unknown: never = validation
            throw new Error(
                `Sign request ${signRequest.id}: unknown validation verdict ${(unknown as { kind: string }).kind}`,
            )
        }
    }
}
