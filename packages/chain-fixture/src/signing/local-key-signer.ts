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
    CannotSignError,
    type LocalKeySignerChainAdapter,
    type LocalKeySigningDeps,
    type LocalSigningFunction,
    type SigningResult,
    type SigningStrategy,
    type SignableGroup,
} from '@perawallet/wallet-core-signing'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    ChainScope,
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixturePlanner,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import { unsignedFixtureTransaction } from './transactions'

const keyOf = (account: WalletAccount) => {
    const { address, keyPairId } = account.chains[FIXTURE_CHAIN_ID] ?? {}
    if (!address || !keyPairId) {
        throw new CannotSignError(account.id, 'it holds no fixturehex key')
    }
    return { address, keyPairId }
}

const signTransactions = async (
    deps: LocalKeySigningDeps,
    transactions: UnsignedTransaction[],
    indexesToSign: number[],
    account: WalletAccount,
): Promise<SignedTransaction[]> => {
    const { address, keyPairId } = keyOf(account)
    const requests = transactions.map((transaction, index) =>
        indexesToSign.includes(index)
            ? fixturePlanner
                  .plan(transaction)
                  .filter(({ signer }) =>
                      fixtureCodec.areEqual(signer, address),
                  )
            : [],
    )
    const signatures = await deps.signPayloads(
        keyPairId,
        requests.flat().map(({ payload }) => payload),
    )
    let next = 0

    const signed = transactions.map((transaction, index) =>
        requests[index].length === 0
            ? unsignedFixtureTransaction(transaction)
            : fixturePlanner.assemble(
                  transaction,
                  requests[index].map(({ requestIndex, signer, scheme }) => ({
                      requestIndex,
                      signer,
                      scheme,
                      bytes: signatures[next++],
                  })),
              ),
    )
    return Promise.all(signed)
}

const signGroup = async (
    group: SignableGroup,
    account: WalletAccount,
    sign: LocalSigningFunction,
    scope: ChainScope,
): Promise<SigningResult> => {
    if (group.data.type !== 'transactions') {
        throw new CannotSignError(account.id, 'there are no transactions')
    }
    const { transactions } = group.data
    const signed = await sign(
        transactions,
        transactions.map((_, index) => index),
        account,
        scope,
    )
    return {
        signedData: { type: 'transactions', signed },
        signers: [{ address: keyOf(account).address }],
        originalIndices: group.originalIndices,
    }
}

export const fixtureLocalKeySignerAdapter: Complete<LocalKeySignerChainAdapter> =
    {
        chainId: FIXTURE_CHAIN_ID,
        signTransactions,
        createStrategy: ({ signTransactions: sign, scope }) =>
            ({
                canSign: account =>
                    account.custody.kind === 'local' &&
                    !!account.chains[FIXTURE_CHAIN_ID]?.keyPairId,
                sign: (group, account) =>
                    signGroup(group, account, sign, scope),
            }) satisfies Complete<SigningStrategy>,
        signGroups: ({ groups, allAccounts, signTransactions: sign, scope }) =>
            Promise.all(
                groups.map(group => {
                    const account = allAccounts.find(
                        candidate =>
                            candidate.chains[FIXTURE_CHAIN_ID]?.address ===
                            group.signerAddress,
                    )
                    if (!account) {
                        throw new CannotSignError(
                            group.signerAddress,
                            'the wallet does not hold it',
                        )
                    }
                    return signGroup(group, account, sign, scope)
                }),
            ),
    }
