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

import { useMemo } from 'react'

import {
    chainAccountOf,
    useAllAccounts,
    useSigningAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    aggregateTransactionWarnings,
    readAlgorandNative,
    type AlgorandTransactionView,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { type ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    useSigningPipeline,
    type TransactionWarning,
} from '@perawallet/wallet-core-signing'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand/descriptor'

// The history view only surfaces the per-transaction, address-based warnings.
// High fee is a signing-review concern (see useSigningPipeline) and is never
// emitted by the aggregator used here, so it's excluded from this view's type.
type AddressWarning = Extract<TransactionWarning, { senderAddress: string }>

export type AddressWarningType = AddressWarning['type']

type WarningsByType = Record<AddressWarningType, AddressWarning[]>

type UseTransactionWarningsResult = {
    warningCount: number
    warningsByType: WarningsByType
}

const addressesOn = (account: WalletAccount, chainId: ChainId): string[] => {
    const address = chainAccountOf(account, chainId)?.address
    return address ? [address] : []
}

export const useTransactionWarnings = (
    transaction: AlgorandTransactionView,
): UseTransactionWarningsResult => {
    const allAccounts = useAllAccounts()
    const signingAccounts = useSigningAccounts(ALGORAND_CHAIN_ID)
    const { allTransactions, authorizerByIndex } = useSigningPipeline()

    const userAccountAddresses = useMemo(
        () =>
            new Set(
                allAccounts.flatMap(a => addressesOn(a, ALGORAND_CHAIN_ID)),
            ),
        [allAccounts],
    )

    const signableAddresses = useMemo(
        () =>
            new Set(
                signingAccounts.flatMap(a => addressesOn(a, ALGORAND_CHAIN_ID)),
            ),
        [signingAccounts],
    )

    const warnings = useMemo(() => {
        const { rawTransaction } = transaction
        const index = rawTransaction
            ? allTransactions.findIndex(
                  native =>
                      readAlgorandNative(native)?.rawTransaction ===
                      rawTransaction,
              )
            : -1
        const authorizer = authorizerByIndex.get(index)
        return aggregateTransactionWarnings(
            [transaction],
            userAccountAddresses,
            signableAddresses,
            authorizer ? new Map([[0, authorizer]]) : undefined,
        )
    }, [
        transaction,
        allTransactions,
        authorizerByIndex,
        userAccountAddresses,
        signableAddresses,
    ])

    const warningsByType: WarningsByType = useMemo(() => {
        const addressWarnings = warnings.filter(
            (w): w is AddressWarning => w.type !== 'high-fee',
        )
        return {
            'close-account': addressWarnings.filter(
                w => w.type === 'close-account',
            ),
            'close-asset': addressWarnings.filter(
                w => w.type === 'close-asset',
            ),
            delegation: addressWarnings.filter(w => w.type === 'delegation'),
            'asset-freeze': addressWarnings.filter(
                w => w.type === 'asset-freeze',
            ),
            'app-clear': addressWarnings.filter(w => w.type === 'app-clear'),
            'app-update': addressWarnings.filter(w => w.type === 'app-update'),
            'app-delete': addressWarnings.filter(w => w.type === 'app-delete'),
            'asset-roles': addressWarnings.filter(
                w => w.type === 'asset-roles',
            ),
            'asset-destroy': addressWarnings.filter(
                w => w.type === 'asset-destroy',
            ),
            'non-participation': addressWarnings.filter(
                w => w.type === 'non-participation',
            ),
        }
    }, [warnings])

    return {
        warningCount: warnings.length,
        warningsByType,
    }
}
