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

import { useCallback, useMemo } from 'react'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    addressOn,
    getAuthAccount,
    hasCustody,
    isDelegatedAccount,
    useAllAccounts,
    useSigningAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    plannerAdapterForScope,
    type DappResolveResult,
    type DappSignRequest,
} from '../chain-adapter'

export type DappSignRequestResolverOptions = {
    authorizedAddresses?: Set<string>
    maxTransactions?: number
}

export type UseDappSignRequestResolverResult = (
    request: DappSignRequest,
    options?: DappSignRequestResolverOptions,
) => DappResolveResult

const addressesOn = (
    accounts: readonly WalletAccount[],
    scope: ChainScope,
): Set<string> =>
    new Set(
        accounts.flatMap(account => {
            const address = addressOn(account, scope)
            return address === undefined ? [] : [address]
        }),
    )

// Binds `signableAddresses` from the wallet so transports can't forget it.
export const useDappSignRequestResolver = (
    scope: ChainScope,
): UseDappSignRequestResolverResult => {
    const signingAccounts = useSigningAccounts(scope.chainId)
    const allAccounts = useAllAccounts()
    const signableAddresses = useMemo(
        () => addressesOn(signingAccounts, scope),
        [signingAccounts, scope],
    )
    const heldAddresses = useMemo(
        () => addressesOn(allAccounts, scope),
        [allAccounts, scope],
    )
    const delegatedAddresses = useMemo(
        () =>
            addressesOn(
                allAccounts.filter(a => isDelegatedAccount(a, scope.chainId)),
                scope,
            ),
        [allAccounts, scope],
    )
    const multisigAddresses = useMemo(
        () =>
            addressesOn(
                allAccounts.filter(a => hasCustody(a, 'multisig')),
                scope,
            ),
        [allAccounts, scope],
    )
    const multisigSignedAddresses = useMemo(
        () =>
            addressesOn(
                allAccounts.filter(account => {
                    const auth = getAuthAccount(
                        account,
                        allAccounts,
                        scope.chainId,
                    )
                    return auth !== null && hasCustody(auth, 'multisig')
                }),
                scope,
            ),
        [allAccounts, scope],
    )
    return useCallback(
        (request, options = {}) =>
            plannerAdapterForScope(scope).resolveDappRequest(request, {
                signableAddresses,
                multisigAddresses,
                multisigSignedAddresses,
                authorizedAddresses: options.authorizedAddresses,
                heldAddresses,
                delegatedAddresses,
                maxTransactions: options.maxTransactions,
            }),
        [
            scope,
            signableAddresses,
            multisigAddresses,
            multisigSignedAddresses,
            heldAddresses,
            delegatedAddresses,
        ],
    )
}
