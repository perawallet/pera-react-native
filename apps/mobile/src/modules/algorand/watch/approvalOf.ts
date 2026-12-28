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

import { Decimal } from 'decimal.js'
import {
    mapToDisplayableTransaction,
    type AlgorandTransactionView,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import {
    detectHighGroupFee,
    readAlgorandTransaction,
} from '@perawallet/wallet-core-chain-algorand/signing'
import type { UnsignedTransaction } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    NATIVE_ASSET_ID,
    type WatchApprovalResult,
    type WatchRefusalReason,
    type WatchTransfer,
} from '@modules/watch'

type ReadTransaction = {
    view: AlgorandTransactionView
    fingerprint: string
    signer: string
    isMultisig: boolean
}

const refuse = (reason: WatchRefusalReason): WatchApprovalResult => ({
    isApprovable: false,
    reason,
})

const readTransaction = (
    unsigned: UnsignedTransaction,
): Nullable<ReadTransaction> => {
    try {
        const { transaction, signer, multisig } =
            readAlgorandTransaction(unsigned)
        const view = mapToDisplayableTransaction(transaction)
        return view
            ? {
                  view,
                  fingerprint: transaction.txID(),
                  signer,
                  isMultisig: multisig !== undefined,
              }
            : null
    } catch {
        return null
    }
}

const transferOf = (
    { view, fingerprint, signer, isMultisig }: ReadTransaction,
    fields: Pick<WatchTransfer, 'kind' | 'receiver' | 'assetId'> & {
        amount: bigint
    },
): WatchTransfer => ({
    kind: fields.kind,
    sender: view.sender,
    receiver: fields.receiver,
    signer,
    isMultisig,
    assetId: fields.assetId,
    amount: new Decimal(fields.amount.toString()),
    fee: new Decimal(view.fee.toString()),
    fingerprint,
})

// The watch shows a summary only, so anything that summary can't state in full
// (a group, a rekey, a close, a clawback, a note, any other type) is refused.
export const approvalOf = (
    txs: readonly UnsignedTransaction[],
): WatchApprovalResult => {
    const reads: ReadTransaction[] = []
    for (const unsigned of txs) {
        const read = readTransaction(unsigned)
        if (!read) return refuse('unreadable')
        reads.push(read)
    }

    const [only] = reads
    if (
        only === undefined ||
        reads.length > 1 ||
        only.view.group !== undefined
    ) {
        return refuse('group')
    }
    const { view } = only

    // The phone's own review warns on this same bound.
    if (detectHighGroupFee([view], new Set([view.sender]))) {
        return refuse('high-fee')
    }
    if (view.rekeyTo !== undefined) return refuse('rekey')
    if (view.note !== undefined && view.note.length > 0) return refuse('note')

    const payment = view.paymentTransaction
    const assetTransfer = view.assetTransferTransaction
    if (
        payment?.closeRemainderTo !== undefined ||
        assetTransfer?.closeTo !== undefined
    ) {
        return refuse('close')
    }
    if (assetTransfer?.sender !== undefined) return refuse('clawback')
    if (
        assetTransfer &&
        assetTransfer.amount === 0n &&
        assetTransfer.receiver === view.sender
    ) {
        return refuse('opt-in-out')
    }

    if (view.txType === 'pay' && payment) {
        if (payment.amount === 0n) return refuse('zero-amount')
        return {
            isApprovable: true,
            transfer: transferOf(only, {
                kind: 'payment',
                receiver: payment.receiver,
                assetId: NATIVE_ASSET_ID,
                amount: payment.amount,
            }),
        }
    }
    if (view.txType === 'axfer' && assetTransfer) {
        if (assetTransfer.amount === 0n) return refuse('zero-amount')
        // '0' is the native asset's id in a transfer, so an axfer can't carry it.
        if (assetTransfer.assetId === 0n) return refuse('unsupported-type')
        return {
            isApprovable: true,
            transfer: transferOf(only, {
                kind: 'asset-transfer',
                receiver: assetTransfer.receiver,
                assetId: assetTransfer.assetId.toString(),
                amount: assetTransfer.amount,
            }),
        }
    }
    return refuse('unsupported-type')
}
