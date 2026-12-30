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

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    bridgeTransactionReviewer,
    isArbitraryDataRequest,
    isAuthDataRequest,
    isTransactionRequest,
    type DelegatedUnsignableReason,
    type ReviewerChainAdapter,
    type SignRequest,
    type TransactionListItem,
} from '@perawallet/wallet-core-signing'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { UnsignedTransaction } from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixtureReviewer,
    type FixturePayload,
} from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureAuthorityAt } from '../authorities'
import { FIXTURE_CHAIN_ID, fixtureScope } from '../chain'
import type { Complete } from '../complete'

const TRANSFER_PREFIX = 'to:'

const bridged = bridgeTransactionReviewer(fixtureReviewer)

const payloadOf = (transaction: UnsignedTransaction): FixturePayload =>
    transaction.payload as FixturePayload

const addressOf = (account: WalletAccount): Optional<string> =>
    account.chains[FIXTURE_CHAIN_ID]?.address

const signerAddressesOf = (request: SignRequest): string[] => {
    if (isTransactionRequest(request)) {
        return request.txs.flatMap(transaction => {
            const { signer, cosigners = [] } = payloadOf(transaction)
            return [signer, ...cosigners]
        })
    }
    if (isArbitraryDataRequest(request)) {
        return request.data.map(({ signer }) => signer)
    }
    return isAuthDataRequest(request)
        ? [request.authData.signer]
        : [request.message.signer]
}

const delegatedUnsignableReason = (
    request: SignRequest,
    accounts: WalletAccount[],
): Nullable<DelegatedUnsignableReason> => {
    for (const senderAddress of signerAddressesOf(request)) {
        const authAddress = fixtureAuthorityAt(fixtureScope(), senderAddress)
        if (authAddress === undefined) continue
        const auth = accounts.find(
            account => addressOf(account) === authAddress,
        )
        if (!auth) return { kind: 'authMissing', senderAddress, authAddress }
        if (auth.custody.kind === 'watch') {
            return { kind: 'authIsWatch', senderAddress, authAddress }
        }
    }
    return null
}

export const fixtureReviewerAdapter: Complete<ReviewerChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    decoder: {
        decode: bridged.decoder.decode,
    } satisfies Complete<ReviewerChainAdapter['decoder']>,
    warnings: {
        detect: bridged.warnings.detect,
    } satisfies Complete<ReviewerChainAdapter['warnings']>,
    policy: {
        autoApproveLocal: bridged.policy.autoApproveLocal,
        matchesApprovedPreview: (transaction, preview) => {
            const signed = payloadOf(transaction)
            const approved = payloadOf(preview)
            return (
                signed.signer === approved.signer &&
                signed.body === approved.body
            )
        },
    } satisfies Complete<ReviewerChainAdapter['policy']>,
    createTransactionListItems: (transactions, signableIndices) =>
        transactions.map((transaction, groupIndex): TransactionListItem => ({
            type: 'transaction',
            transaction,
            groupIndex,
            isExternal: signableIndices
                ? !signableIndices.has(groupIndex)
                : false,
        })),
    classifyRequestStructure: listItems =>
        listItems.length === 1 ? 'single' : 'list',
    // The fixture's transactions can't move more than they say.
    aggregateTransactionWarnings: () => [],
    resolveAllSignerAddresses: request => [
        ...new Set(signerAddressesOf(request)),
    ],
    resolveSigningAccounts: (request, accounts) => {
        const signers = new Set(signerAddressesOf(request))
        return accounts.filter(account => {
            const address = addressOf(account)
            return address !== undefined && signers.has(address)
        })
    },
    getDelegatedUnsignableReason: delegatedUnsignableReason,
    decodeArbitraryDataForDisplay: data => {
        try {
            const text = atob(data)
            return /^[\x20-\x7e\s]*$/.test(text)
                ? { kind: 'text', text }
                : { kind: 'hex', hex: data }
        } catch {
            return { kind: 'hex', hex: data }
        }
    },
    reviewedAddresses: native => {
        const { body } = native.transaction as FixturePayload
        const recipient = body.startsWith(TRANSFER_PREFIX)
            ? body.slice(TRANSFER_PREFIX.length)
            : undefined
        return recipient && fixtureCodec.isValid(recipient)
            ? [{ address: recipient, role: 'recipient' }]
            : []
    },
    toTransactionNative: transaction =>
        transaction.chainData.family === 'fixture'
            ? { family: 'fixture', transaction: transaction.payload }
            : null,
}
