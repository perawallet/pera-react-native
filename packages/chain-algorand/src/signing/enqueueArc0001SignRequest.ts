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

import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { encodeTransactionRaw, type Arc0001ResolveResult } from '../blockchain'
import type {
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    encodeToBase64,
    generateOrderedUniqueId,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    FEE_ADJUSTMENT_DELIVERY_MESSAGE_MARKER,
    FeeAdjustmentDeliveryError,
    type EnqueueDappRequestDeps,
    type ExternalSignTxnTransport,
    type FeeAdjustment,
    type RejectReason,
    type TransactionSignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import {
    buildWalletConnectSignResult,
    emptySignResult,
} from './multisig/buildWalletConnectSignResult'
import { algorandRequestChainData } from './requestChainData'
import {
    algorandTransactionOf,
    toUnsignedAlgorandTransactions,
    withAlgorandAuthorizer,
} from './unsignedTransaction'
import { validateTransactionRoundTrip } from './validateTransactionRoundTrip'

// Bridges an ARC-0001 resolver result to the signing pipeline: builds the
// TransactionSignRequest, short-circuits when nothing is signable, and pads the
// eventual result back to the original length per the spec's slot-order contract.
//
// Fees: the group is always run through `assignFeeToGroup` before enqueueing
// so the user reviews final fees. A group needing no raise is a free no-op:
// same references, no network traffic, every field byte-identical to what the
// resolver produced.
export const enqueueArc0001SignRequest = async (
    resolved: Arc0001ResolveResult,
    transport: ExternalSignTxnTransport,
    {
        assignFeeToGroup,
        addSignRequest,
        removeSignRequest,
    }: EnqueueDappRequestDeps,
): Promise<Nullable<TransactionSignRequest>> => {
    const { allDecoded, toSign, signerOverrides } = resolved
    const totalLength = allDecoded.length
    const passthrough =
        resolved.passthrough.size > 0
            ? Object.fromEntries(resolved.passthrough)
            : undefined

    if (toSign.length === 0) {
        void transport.respondWithResult(
            emptySignResult(totalLength, passthrough),
        )
        return null
    }

    const indicesToSign = toSign.map(t => t.index)
    // An overridden slot is signed by the dApp's named authority, which the
    // payload must carry for the planner to sign as it.
    const decodedGroup = toUnsignedAlgorandTransactions(
        allDecoded,
        getSelectedScope(ALGORAND_CHAIN_ID),
    )
    signerOverrides.forEach((authorizer, subsetIndex) => {
        const index = indicesToSign[subsetIndex]
        decodedGroup[index] = withAlgorandAuthorizer(
            decodedGroup[index],
            authorizer,
        )
    })

    let assigned: Awaited<ReturnType<typeof assignFeeToGroup>>
    try {
        assigned = await assignFeeToGroup({
            transactions: decodedGroup,
            signableIndices: indicesToSign,
            signerOverrides:
                signerOverrides.size > 0 ? signerOverrides : undefined,
            isExternallyPriced: true,
        })
        // The review makes this check against the bytes on the request, which
        // a raise replaces below with our own re-encoding.
        if (assigned.adjustments.length > 0) {
            validateTransactionRoundTrip(
                toSign.map(t => t.decoded),
                toSign.map(t => t.walletTxn.txn),
            )
        }
    } catch (err) {
        // Incoming group was invalid as received (stale/tampered group ID, or
        // a transaction we didn't decode in full). Surface it to the dApp;
        // never enqueue.
        transport.respondWithError(toError(err))
        return null
    }

    // No-raise path reproduces the resolver's exact field values: full payload
    // as groupContext, the signable subset as txs, and the dApp's original wire
    // bytes passed through verbatim.
    let groupContext: UnsignedTransaction[] = decodedGroup
    let txs: UnsignedTransaction[] = indicesToSign.map(i => decodedGroup[i])
    let rawTransactionsBase64 = toSign.map(t => t.walletTxn.txn)
    let feeAdjustments: Optional<FeeAdjustment[]>

    if (assigned.adjustments.length > 0) {
        groupContext = assigned.transactions
        txs = indicesToSign.map(i => assigned.transactions[i])
        // Re-encode the signable subset from the modified group so the wire
        // bytes carry the raised fees and recomputed grp.
        rawTransactionsBase64 = indicesToSign.map(i =>
            encodeToBase64(
                encodeTransactionRaw(
                    algorandTransactionOf(assigned.transactions[i]),
                ),
            ),
        )
        feeAdjustments = assigned.adjustments
    }

    const signRequest: UnsignedTransactionSignRequest = {
        id: generateOrderedUniqueId(),
        type: 'transactions',
        transport: 'callback',
        sourceType: transport.sourceType,
        transportId: transport.transportId,
        sourceMetadata: transport.sourceMetadata,
        verifiedOrigin: transport.verifiedOrigin,
        txs,
        chainData: algorandRequestChainData({
            // Full payload so the pipeline can recompute the group hash;
            // `txs` is just the signable subset.
            groupContext,
            // Index map back into `groupContext` so the signing UI can
            // render the full atomic group while marking which slots the
            // wallet will sign.
            signableIndices: indicesToSign,
            rawTransactionsBase64,
            payloadId: transport.payloadId,
            totalLength,
            passthrough,
            signerOverrides:
                signerOverrides.size > 0 ? signerOverrides : undefined,
            feeAdjustments,
        }),
        approve: async (signed: Nullable<SignedTransaction>[]) => {
            const result = emptySignResult(totalLength, passthrough)
            signed.forEach((tx, i) => {
                if (tx) {
                    result[indicesToSign[i]] = encodeToBase64(tx.bytes)
                }
            })
            try {
                await transport.respondWithResult(result)
            } catch (err) {
                // Only a fee-adjusted request gets the dApp-compat framing; an
                // ordinary request's delivery failure propagates unchanged.
                if (!feeAdjustments) {
                    throw err
                }
                throw new FeeAdjustmentDeliveryError(
                    `The dApp rejected or failed to accept the ${FEE_ADJUSTMENT_DELIVERY_MESSAGE_MARKER} response`,
                    { cause: toError(err) },
                )
            }
        },
        // Multisig sync-flow delivery: assembled msig bytes already embed the
        // original txn verbatim (so participant signatures verify on algod).
        // Pad nulls into the unsignable slots and hand straight to the
        // transport, with no algosdk re-encode.
        approveSignedBytes: async (signedBytes: Uint8Array[]) => {
            // Same mapping the post-kill recovery path uses, so live and
            // resumed deliveries produce a byte-identical response.
            const result = buildWalletConnectSignResult(
                signedBytes,
                indicesToSign,
                totalLength,
                passthrough,
            )
            await transport.respondWithResult(result)
        },
        reject: async (reason: RejectReason = { kind: 'user' }) => {
            if (
                reason.kind === 'softReject' &&
                transport.respondWithSoftReject
            ) {
                await transport.respondWithSoftReject(reason.error)
                removeSignRequest(signRequest)
                return
            }
            transport.respondWithReject()
        },
        error: async (err: Error) => {
            if (transport.respondWithError(err)) {
                removeSignRequest(signRequest)
            }
        },
    }

    addSignRequest(signRequest)
    return signRequest
}
