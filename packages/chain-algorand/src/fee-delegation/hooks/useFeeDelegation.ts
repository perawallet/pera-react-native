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

import { useCallback } from 'react'
import {
    isMultisigAccount,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { compactSignedResults, useTransactionEncoder } from '../../blockchain'
import {
    type ChainScope,
    type SignedTransaction,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    submitAndAutoRefresh,
    useSigningRequest,
} from '@perawallet/wallet-core-signing'
import type {
    TransactionSignRequest,
    UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import { canCallIntegrityGuardedRoute } from '@perawallet/wallet-core-app-integrity'
import {
    decodeFromBase64,
    encodeToBase64,
    generateOrderedUniqueId,
} from '@perawallet/wallet-core-shared'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'

import { getAlgorandAuthAccount } from '../../accounts/signer-resolution'
import { algorandAddressOf } from '../../accounts/vocabulary'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { algorandNetworkOf } from '../../network-id'
import {
    algorandTransactionOf,
    toUnsignedAlgorandTransactions,
} from '../../signing/unsignedTransaction'
import { algorandRequestChainData } from '../../signing/requestChainData'
import { requestFeeDelegation } from '../api'
import {
    FeeDelegationAttestationRequiredError,
    FeeDelegationResponseMismatchError,
    FeeDelegationSharedAccountError,
} from '../errors'
import { returnedTransactionsMatchSent } from '../utils'

export type FeeDelegatedSubmitParams = {
    /** The wallet account whose transactions are being sponsored. */
    account: string
    /**
     * The UNSIGNED wallet transactions to sponsor. The backend prepends its
     * sponsor payment and re-groups everything (the group id changes), so
     * nothing may be signed before the response comes back.
     */
    transactions: UnsignedTransaction[]
    /**
     * Also top the account up to its minimum balance, including new asset
     * opt-ins. Named after the backend field; box/app-storage MBR is out of
     * its scope.
     */
    includeAssetOptInMbr?: boolean
    /** Asset ids of the opt-in transactions contained in `transactions`. */
    optInAssetIds?: bigint[]
    /** Source metadata shown in the signing sheet for the wallet slot(s). */
    sourceMetadata: TransactionSignRequest['sourceMetadata']
}

export type UseFeeDelegationResult = {
    /** Resolves with the ids of the wallet's own transactions once the node accepts the group. */
    submitWithFeeDelegation: (
        params: FeeDelegatedSubmitParams,
    ) => Promise<string[]>
}

/**
 * A slot in the server re-grouped group: either the sponsor's pre-signed
 * transaction (passed straight through to algod) or an unsigned wallet
 * transaction that must be signed against the NEW group id.
 */
type GroupSlot =
    | { kind: 'preSigned'; signed: SignedTransaction }
    | { kind: 'toSign'; flatIndex: number }

/**
 * Hand the wallet-signable slot(s) to the signing pipeline as a headless
 * callback request and resolve with the signed bytes. `groupContext` is the
 * full re-grouped payload (sponsor pre-signed + wallet txns) so the pipeline's
 * group-integrity check recomputes the hash over what the sponsor signed.
 */
const requestSignatures = (
    addSignRequest: (request: TransactionSignRequest) => void,
    unsignedTxs: UnsignedTransaction[],
    groupContext: UnsignedTransaction[],
    signableIndices: number[],
    sourceMetadata: TransactionSignRequest['sourceMetadata'],
): Promise<SignedTransaction[]> =>
    new Promise((resolve, reject) => {
        const request: UnsignedTransactionSignRequest = {
            id: generateOrderedUniqueId(),
            type: 'transactions',
            transport: 'callback',
            sourceType: 'local',
            txs: unsignedTxs,
            chainData: algorandRequestChainData({
                groupContext,
                signableIndices,
            }),
            sourceMetadata,
            approve: async signed => {
                // Single full-group headless sign (no per-slot padding), so
                // every entry is expected to be present — the null filter is
                // defensive only.
                resolve(compactSignedResults(signed))
            },
            reject: async () => {
                reject(new Error('User rejected fee-delegated signing'))
            },
            error: async (err: Error) => {
                reject(err)
            },
        }
        addSignRequest(request)
    })

const isSignedByCoSigners = (address: string, scope: ChainScope): boolean => {
    const { accounts } = useAccountsStore.getState()
    const account = accounts.find(
        candidate => algorandAddressOf(candidate) === address,
    )
    const auth = account && getAlgorandAuthAccount(account, accounts, scope)
    return !!auth && isMultisigAccount(auth)
}

/**
 * Submits a transaction group with backend-sponsored fees (and optionally MBR
 * funding) via `POST /api/v3/fee-delegation`:
 *
 * 1. Requires a valid app-integrity attestation token (the route sits behind
 *    the integrity guard) — throws `FeeDelegationAttestationRequiredError`
 *    when none is available. Dev/staging builds are exempt: the integrity
 *    policy sends a backend-recognized bypass header there instead (dev builds
 *    never register an attestation at all — see registerAppIntegrity.ts).
 * 2. Sends the unsigned group; the backend adds a sponsor fee/MBR-paying
 *    transaction and RE-GROUPS it (changing the group id); only AFTER
 *    receiving the re-grouped txns are the wallet slots signed.
 * 3. Sponsor slots come back pre-signed (`stxn`); wallet slots are signed
 *    through the signing pipeline, scattered back into submission order, and
 *    submitted.
 *
 * Throws `FeeDelegationSharedAccountError` for an account whose signature comes
 * from co-signers.
 */
export const useFeeDelegation = (): UseFeeDelegationResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { addSignRequest } = useSigningRequest()
    const {
        encodeTransaction,
        encodeTransactionRaw,
        encodeSignedTransaction,
        decodeTransaction,
        decodeSignedTransaction,
    } = useTransactionEncoder()

    const submitWithFeeDelegation = useCallback(
        async ({
            account,
            transactions,
            includeAssetOptInMbr = false,
            optInAssetIds = [],
            sourceMetadata,
        }: FeeDelegatedSubmitParams): Promise<string[]> => {
            if (isSignedByCoSigners(account, scope)) {
                throw new FeeDelegationSharedAccountError()
            }
            if (!canCallIntegrityGuardedRoute()) {
                throw new FeeDelegationAttestationRequiredError()
            }

            const sent = transactions.map(algorandTransactionOf)
            const { txnGroup } = await requestFeeDelegation(
                {
                    // ARC-0001 carries prefix-free msgpack; `encodeTransaction`
                    // emits the signable bytes, which lead with the "TX" domain
                    // separator and are not wire-safe. (The match check below
                    // keeps using the signable form on BOTH sides, so it is
                    // unaffected.)
                    txnGroup: sent.map(txn => ({
                        txn: encodeToBase64(encodeTransactionRaw(txn)),
                    })),
                    account,
                    includeAssetOptInMbr,
                    optInAssetIds: optInAssetIds.map(id => id.toString()),
                },
                algorandNetworkOf(scope),
            )

            // Decode the re-grouped txns into a merge plan: slots carrying
            // `stxn` are sponsor-signed; the rest are the wallet's own and
            // must be signed AFTER the re-group.
            const slots: GroupSlot[] = []
            const unsignedTxs: ReturnType<typeof decodeTransaction>[] = []
            const groupContext: ReturnType<typeof decodeTransaction>[] = []

            for (const entry of txnGroup) {
                if (entry.stxn) {
                    // Re-encoded, as the sponsor's slot always has been on submit.
                    const signed = decodeSignedTransaction(
                        decodeFromBase64(entry.stxn),
                    )
                    slots.push({
                        kind: 'preSigned',
                        signed: {
                            scope,
                            id: signed.txn.txID(),
                            bytes: encodeSignedTransaction(signed),
                        },
                    })
                    groupContext.push(signed.txn)
                } else {
                    const unsignedTxn = decodeTransaction(
                        decodeFromBase64(entry.txn),
                    )
                    slots.push({
                        kind: 'toSign',
                        flatIndex: unsignedTxs.length,
                    })
                    unsignedTxs.push(unsignedTxn)
                    groupContext.push(unsignedTxn)
                }
            }

            // Trust-anchor check: a non-custodial wallet must never sign a
            // transaction it did not build. The backend legitimately re-groups
            // (so the group id changes), but every to-sign slot it hands back
            // must otherwise be byte-identical to a transaction the wallet sent,
            // in order, and sent by `account`. Reject the whole group otherwise
            // — a compromised backend or TLS MITM must not be able to substitute
            // an attacker-favorable transaction into the wallet's slot.
            if (
                !returnedTransactionsMatchSent({
                    sent,
                    returnedToSign: unsignedTxs,
                    account,
                    encodeTransaction,
                })
            ) {
                throw new FeeDelegationResponseMismatchError()
            }

            const signableIndices = slots.reduce<number[]>(
                (indices, slot, index) => {
                    if (slot.kind === 'toSign') {
                        indices.push(index)
                    }
                    return indices
                },
                [],
            )

            const flatSigned = await requestSignatures(
                addSignRequest,
                toUnsignedAlgorandTransactions(unsignedTxs, scope),
                toUnsignedAlgorandTransactions(groupContext, scope),
                signableIndices,
                sourceMetadata,
            )

            // Scatter the wallet signatures back into submission order,
            // interleaved with the sponsor's pre-signed slots, and submit.
            const orderedSigned = slots.map(slot =>
                slot.kind === 'preSigned'
                    ? slot.signed
                    : flatSigned[slot.flatIndex]!,
            )

            await submitAndAutoRefresh(scope, orderedSigned, {
                flow: 'fee-delegation',
                sender: account,
            })
            return flatSigned.map(signed => signed.id)
        },
        [
            scope,
            addSignRequest,
            encodeTransaction,
            encodeTransactionRaw,
            encodeSignedTransaction,
            decodeTransaction,
            decodeSignedTransaction,
        ],
    )

    return { submitWithFeeDelegation }
}
