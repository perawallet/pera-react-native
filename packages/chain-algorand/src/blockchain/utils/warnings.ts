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

import type { AlgorandTransactionView } from '../models/transaction-view'
import { encodeAlgorandAddress } from './addresses'
import { getAssetConfigType } from './transactions'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { TransactionWarning } from '@perawallet/wallet-core-signing'

const APP_CALL_WARNING_TYPES: Partial<
    Record<string, 'app-clear' | 'app-update' | 'app-delete'>
> = {
    clear: 'app-clear',
    update: 'app-update',
    delete: 'app-delete',
}

const appCallWarningOf = (
    tx: AlgorandTransactionView,
): Nullable<TransactionWarning> => {
    const { applicationId, onCompletion } = tx.applicationTransaction ?? {}
    const type = onCompletion && APP_CALL_WARNING_TYPES[onCompletion]
    // Id 0 creates the app, so there is nothing yet to clear, change or remove.
    return type && applicationId
        ? {
              type,
              senderAddress: tx.sender,
              targetId: applicationId.toString(),
          }
        : null
}

const assetConfigWarningOf = (
    tx: AlgorandTransactionView,
): Nullable<TransactionWarning> => {
    const { assetId, params } = tx.assetConfigTransaction ?? {}
    if (!assetId) return null
    const subject = { senderAddress: tx.sender, targetId: assetId.toString() }
    return getAssetConfigType(tx) === 'destroy'
        ? { type: 'asset-destroy', ...subject }
        : {
              type: 'asset-roles',
              ...subject,
              roles: {
                  manager: params?.manager,
                  reserve: params?.reserve,
                  freeze: params?.freeze,
                  clawback: params?.clawback,
              },
          }
}

export const aggregateTransactionWarnings = (
    transactions: AlgorandTransactionView[],
    userAccountAddresses: Set<string>,
    signableAddresses: Set<string>,
    // Maps a transaction's index → the authorizing address (the dApp-supplied
    // ARC-0001 signer override). When set, gating keys off this entity instead
    // of `tx.sender` so the warning logic agrees with the signing decision,
    // which also signs as `signerOverride ?? tx.sender`. Keys index into
    // `transactions`.
    authorizerByIndex?: Map<number, string>,
): TransactionWarning[] => {
    const warnings: TransactionWarning[] = []

    for (const [index, tx] of transactions.entries()) {
        if (!tx.sender) {
            continue
        }

        // The account that actually authorizes the transaction — the override
        // when the dApp supplied one, otherwise the sender. `senderAddress` in
        // each warning stays `tx.sender`: that's the account being
        // rekeyed/closed/frozen on-chain, regardless of who signs for it.
        const authorizer = authorizerByIndex?.get(index) ?? tx.sender

        if (userAccountAddresses.has(authorizer)) {
            if (tx.paymentTransaction?.closeRemainderTo) {
                warnings.push({
                    type: 'close-account',
                    senderAddress: tx.sender,
                    targetAddress: tx.paymentTransaction.closeRemainderTo,
                })
            }

            if (tx.assetTransferTransaction?.closeTo) {
                warnings.push({
                    type: 'close-asset',
                    senderAddress: tx.sender,
                    targetAddress: tx.assetTransferTransaction.closeTo,
                    assetId: tx.assetTransferTransaction.assetId.toString(),
                })
            }

            if (tx.assetFreezeTransaction) {
                warnings.push({
                    type: 'asset-freeze',
                    senderAddress: tx.sender,
                    targetAddress: tx.assetFreezeTransaction.address,
                    assetId: tx.assetFreezeTransaction.assetId.toString(),
                })
            }

            const appCallWarning = appCallWarningOf(tx)
            if (appCallWarning) {
                warnings.push(appCallWarning)
            }

            const assetConfigWarning = assetConfigWarningOf(tx)
            if (assetConfigWarning) {
                warnings.push(assetConfigWarning)
            }

            if (tx.keyregTransaction?.nonParticipation) {
                warnings.push({
                    type: 'non-participation',
                    senderAddress: tx.sender,
                    targetAddress: tx.sender,
                })
            }
        }

        // Gate rekey on signability, not mere ownership: only flag rekeys the
        // wallet can actually sign for (standard, ledger,
        // multisig-with-local-participant). Watch-only accounts and dApp
        // escrow/contract accounts (Folks Finance, Tinyman) are excluded.
        // A named signer signs with its own key, so held is enough (as in the resolver).
        const signsRekey = authorizerByIndex?.has(index)
            ? userAccountAddresses.has(authorizer)
            : signableAddresses.has(authorizer)
        if (signsRekey && tx.rekeyTo?.publicKey) {
            const rekeyTarget = encodeAlgorandAddress(tx.rekeyTo.publicKey)
            warnings.push({
                type: 'delegation',
                senderAddress: tx.sender,
                targetAddress: rekeyTarget,
            })
        }
    }

    return warnings
}
