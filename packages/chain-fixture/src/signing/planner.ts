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
import { Decimal } from 'decimal.js'
import {
    InvalidSignableDataError,
    isTransactionRequest,
    TransportError,
    type AssignFeeToGroup,
    type ChainFeeConfig,
    type FetchSuggestedMinFee,
    type MinFeeForSenderResult,
    type PlannerChainAdapter,
    type SignRequestGroupFacts,
    type TransactionSignRequest,
    type UnsignedTransactionSignRequest,
    type UseSuggestedMinFeeQueryResult,
} from '@perawallet/wallet-core-signing'
import type {
    NetworkId,
    SignedTransaction,
    TransactionNative,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    type FixturePayload,
} from '@perawallet/wallet-core-chain-contract/testing'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    fixtureScope,
} from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import { FIXTURE_MIN_FEE } from '../transaction'
import { toDisplayUnits } from '../units'
import { toBase64, toHex } from './bytes'
import {
    completeMultisigHandoff,
    classifyHandoffPoll,
    resolveHandoffOutcome,
} from './handoff'
import { fixtureLocalKeySignerAdapter } from './local-key-signer'
import {
    createMultisigCosignTransport,
    createMultisigProposeTransport,
    createMultisigStrategy,
    mergeSigningResults,
    takeDraftProposeContext,
} from './multisig'
import {
    fixturePayloadOf,
    fixtureTransaction,
    unsignedFixtureTransaction,
} from './transactions'

const MIN_FEE = BigInt(FIXTURE_MIN_FEE)

/** `DappSignRequest.payload`, and what the planner resolves it to. */
type DappPayload = {
    networkId: NetworkId
    transactions: { signer: string; body: string }[]
}
type ResolvedDappPayload = DappPayload & { signableIndices: number[] }

type RequestFacts = SignRequestGroupFacts & {
    payloadId?: number
    totalLength?: number
}

// The hooks hand back these, so their identity holds across renders.
const feeConfig: ChainFeeConfig = { minTxnFee: MIN_FEE, pqMultiplier: 1n }
const minFeeQuery: Complete<UseSuggestedMinFeeQueryResult> = {
    suggestedMinFee: MIN_FEE,
    isPending: false,
    isError: false,
}
const fetchMinFee: FetchSuggestedMinFee = async () => MIN_FEE
const senderMinFee: Complete<MinFeeForSenderResult> = {
    minFee: MIN_FEE,
    isPending: false,
    error: null,
    isRetrying: false,
    refresh: () => {},
}
const noSenderMinFee: Complete<MinFeeForSenderResult> = {
    minFee: undefined,
    isPending: false,
    error: null,
    isRetrying: false,
    refresh: () => {},
}
const assignFee: AssignFeeToGroup = async ({ transactions }) => ({
    transactions,
    adjustments: [],
})

const factsOf = (
    request: UnsignedTransactionSignRequest,
): Optional<RequestFacts> =>
    (request.chainData as Optional<{ fixture?: RequestFacts }>)?.fixture

const signerOf = (native: TransactionNative): string =>
    (native.transaction as FixturePayload).signer

const signedBy = (
    transactions: TransactionNative[],
    addresses: Set<string>,
): TransactionNative[] =>
    transactions.filter(native => addresses.has(signerOf(native)))

const assembleSignedTransaction = (
    transaction: UnsignedTransaction,
    signature?: { sig: Uint8Array; signerAddress: string },
): SignedTransaction => {
    if (!signature) return unsignedFixtureTransaction(transaction)

    const { signer, body } = fixturePayloadOf(transaction)
    const authorizer = fixtureCodec.areEqual(signature.signerAddress, signer)
        ? undefined
        : signature.signerAddress
    return {
        scope: transaction.scope,
        id: toHex(signature.sig),
        bytes: new TextEncoder().encode(
            JSON.stringify({
                signer,
                body,
                signatures: [Array.from(signature.sig)],
                authorizer,
            }),
        ),
    }
}

export const fixturePlannerAdapter: Complete<PlannerChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,

    resolveDappRequest: (request, context) => {
        const payload = request.payload as Nullable<Partial<DappPayload>>
        if (!payload?.networkId || !Array.isArray(payload.transactions)) {
            throw new InvalidSignableDataError('not a fixturehex request')
        }
        const signableIndices = payload.transactions.flatMap(
            ({ signer }, index) =>
                context.signableAddresses.has(signer) &&
                (context.authorizedAddresses?.has(signer) ?? true)
                    ? [index]
                    : [],
        )
        return {
            payload: {
                networkId: payload.networkId,
                transactions: payload.transactions,
                signableIndices,
            },
        }
    },
    enqueueDappRequest: async (resolved, transport, deps) => {
        const { networkId, transactions, signableIndices } =
            resolved.payload as ResolvedDappPayload
        const emptyResult = () => transactions.map((): Nullable<string> => null)
        if (signableIndices.length === 0) {
            await transport.respondWithResult(emptyResult())
            return null
        }
        const scope = fixtureScope(networkId)
        const groupContext = transactions.map(({ signer, body }) =>
            fixtureTransaction(scope, signer, body),
        )
        const assigned = await deps.assignFeeToGroup({
            transactions: groupContext,
            signableIndices,
        })
        const request: TransactionSignRequest = {
            id: transport.transportId,
            type: 'transactions',
            transport: 'callback',
            transportId: transport.transportId,
            sourceType: transport.sourceType,
            sourceMetadata: transport.sourceMetadata,
            verifiedOrigin: transport.verifiedOrigin,
            txs: signableIndices.map(index => assigned.transactions[index]),
            chainData: {
                fixture: {
                    groupContext: assigned.transactions,
                    signableIndices,
                    payloadId: transport.payloadId,
                    totalLength: transactions.length,
                },
            },
            approve: async signed => {
                const result = emptyResult()
                signed.forEach((transaction, index) => {
                    if (transaction) {
                        result[signableIndices[index]] = toBase64(
                            transaction.bytes,
                        )
                    }
                })
                await transport.respondWithResult(result)
            },
            reject: async () => transport.respondWithReject(),
            error: async error => {
                transport.respondWithError(error)
            },
        }
        deps.addSignRequest(request)
        return request
    },

    minFeeForSender: ({ suggestedMinFee, configMinTxnFee }) =>
        configMinTxnFee > suggestedMinFee ? configMinTxnFee : suggestedMinFee,
    useFeeConfig: () => feeConfig,
    useSuggestedMinFeeQuery: () => minFeeQuery,
    useFetchSuggestedMinFee: () => fetchMinFee,
    useMinFeeForSender: senderAddress =>
        senderAddress ? senderMinFee : noSenderMinFee,
    useAssignFeeToGroup: () => assignFee,
    unsignedTransactionBytesOf: ({ bytes }) => {
        const { signer, body } = JSON.parse(
            new TextDecoder().decode(bytes),
        ) as FixturePayload
        return new TextEncoder().encode(JSON.stringify({ signer, body }))
    },
    // One base unit per transaction, not FIXTURE_MIN_FEE: these two have to
    // agree with what the bridged reviewer totals for the same group.
    reviewGroupFees: (transactions, signableAddresses) => ({
        totalFee: toDisplayUnits(
            new Decimal(signedBy(transactions, signableAddresses).length),
            fixtureDescriptor.nativeAsset.decimals,
        ),
        highFeeWarning: null,
    }),
    computeBalanceImpact: (transactions, userAddresses) => ({
        deltas: [],
        totalFeeBaseUnits: BigInt(signedBy(transactions, userAddresses).length),
        hasCloseRemainder: false,
        closedAssetIds: [],
        createdAssets: [],
        // A call's effect can't be read off its body.
        hasUntrackedReturn: transactions.some(native =>
            (native.transaction as FixturePayload).body.startsWith('call'),
        ),
    }),
    needsSimulation: transactions =>
        transactions.some(native =>
            (native.transaction as FixturePayload).body.startsWith('call'),
        ),
    simulateGroup: async (_groupTxs, scope) => {
        assertFixtureScope(scope)
        return []
    },
    programPayload: program =>
        Uint8Array.from([...new TextEncoder().encode('FXP'), ...program]),
    encodeProgramAccount: (program, sig, signerAddress) => {
        if (sig.length === 0 || !fixtureCodec.isValid(signerAddress)) {
            throw new InvalidSignableDataError(
                `the program signature is not ${FIXTURE_NATIVE_ASSET_ID}'s`,
            )
        }
        return Uint8Array.from([...program, ...sig])
    },
    validateGroup: (transactions, { isCosigner }) => {
        transactions.forEach(fixturePayloadOf)
        if (!isCosigner && transactions.length === 0) {
            throw new InvalidSignableDataError('the group is empty')
        }
    },
    readTransactionsData: data => {
        data.transactions.forEach(fixturePayloadOf)
        return {
            transactions: data.transactions,
            indicesToSign: data.transactions.map((_, index) => index),
        }
    },
    signedForAddresses: request =>
        request.txs[0]?.chainData.family === 'fixture'
            ? request.txs.map(transaction => ({
                  address: fixturePayloadOf(transaction).signer,
                  isSigner: false,
              }))
            : undefined,
    signableGroupChainData: (_request, indices) => ({
        fixture: { indicesToSign: indices },
    }),
    reviewGroupOf: request => {
        const facts = factsOf(request)
        return {
            transactions: facts?.groupContext ?? request.txs,
            groupContext: facts?.groupContext,
            signableIndices: facts?.signableIndices,
            signerOverrides: facts?.signerOverrides,
            feeAdjustments: facts?.feeAdjustments,
        }
    },
    signRequestChainData: facts => ({ fixture: facts }),
    handoffDeliveryOf: request => {
        const facts = factsOf(request)
        return facts?.payloadId === undefined
            ? undefined
            : {
                  payloadId: facts.payloadId,
                  indicesToSign: facts.signableIndices ?? [],
                  totalLength: facts.totalLength ?? 0,
              }
    },
    mergeSigningResults,
    signedTransactionsOf: ({ signedData }, scope) => {
        assertFixtureScope(scope)
        if (signedData.type !== 'transactions') {
            throw new TransportError('the result carries no transactions')
        }
        return signedData.signed.map(signed =>
            signed.id === '' ? null : signed,
        )
    },
    assembleSignedTransaction,

    createMultisigStrategy,
    signMultisigGroups: input => fixtureLocalKeySignerAdapter.signGroups(input),
    createMultisigProposeTransport,
    createMultisigCosignTransport,
    takeDraftProposeContext,
    classifyHandoffPoll,
    resolveHandoffOutcome,
    completeMultisigHandoff,
    isSignRequestMultisigUnsignable: (request, accounts) => {
        if (!isTransactionRequest(request)) return false
        const held = new Set(
            accounts.flatMap(account =>
                account.custody.kind === 'local'
                    ? (account.chains[FIXTURE_CHAIN_ID]?.address ?? [])
                    : [],
            ),
        )
        return request.txs.some(transaction => {
            const { signer } = fixturePayloadOf(transaction)
            const native = accounts.find(
                account => account.chains[FIXTURE_CHAIN_ID]?.address === signer,
            )?.chains[FIXTURE_CHAIN_ID]?.native
            const multisig =
                native?.family === 'fixture' ? native.multisig : undefined
            return (
                multisig !== undefined &&
                !multisig.addresses.some(address => held.has(address))
            )
        })
    },
}
