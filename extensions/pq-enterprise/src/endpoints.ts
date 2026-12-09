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
import { pqeFetch } from './client'
import { signedRequest } from './flows'
import type {
    PqeApproval,
    PqeBalance,
    PqeInvitation,
    PqeInviteRequest,
    PqeMe,
    PqeNetwork,
    PqeSessionContext,
    PqeTransaction,
    PqeTransferRequest,
    PqeWallet,
} from './models'

type List<T> = { items: T[] }

type ApiBalance = {
    asset: string
    // lanekeep-ignore-next-line pera/amount-types reason: JSON wire response shape; decoded with new Decimal in toPqeBalance
    amount: string
    decimals: number
}

type ApiTransaction = {
    id: string
    status: string
    subStatus?: string
    source: { walletId: string }
    destination?: { address?: string }
    asset?: string
    // lanekeep-ignore-next-line pera/amount-types reason: JSON wire response shape; decoded with new Decimal in toPqeTransaction
    amount?: string
    approvalId?: string
    chain?: { txHash?: string }
    createdAt: string
}

type ApiApproval = {
    id: string
    status: string
    subject: { type: string; id: string }
    subjectDigest: string
    expiresAt: string
}

export const toPqeBalance = (balance: ApiBalance): PqeBalance => ({
    asset: balance.asset,
    amount: new Decimal(balance.amount),
    decimals: balance.decimals,
})

export const toPqeTransaction = (tx: ApiTransaction): PqeTransaction => ({
    id: tx.id,
    status: tx.status,
    subStatus: tx.subStatus,
    walletId: tx.source.walletId,
    destinationAddress: tx.destination?.address,
    asset: tx.asset,
    amount: tx.amount === undefined ? undefined : new Decimal(tx.amount),
    approvalId: tx.approvalId,
    txHash: tx.chain?.txHash,
    createdAt: tx.createdAt,
})

export const toPqeApproval = (approval: ApiApproval): PqeApproval => ({
    id: approval.id,
    status: approval.status,
    subjectType: approval.subject.type,
    subjectId: approval.subject.id,
    subjectDigest: approval.subjectDigest,
    expiresAt: approval.expiresAt,
})

const get = <T>(context: PqeSessionContext, path: string): Promise<T> =>
    pqeFetch<T>({ apiUrl: context.apiUrl, path, token: context.token })

export const fetchWallets = async (
    context: PqeSessionContext,
): Promise<PqeWallet[]> =>
    (await get<List<PqeWallet>>(context, '/v1/wallets')).items

export const fetchWalletBalances = async (
    context: PqeSessionContext,
    walletId: string,
): Promise<PqeBalance[]> =>
    (
        await get<List<ApiBalance>>(context, `/v1/wallets/${walletId}/balances`)
    ).items.map(toPqeBalance)

export const fetchTransactions = async (
    context: PqeSessionContext,
): Promise<PqeTransaction[]> =>
    (await get<List<ApiTransaction>>(context, '/v1/transactions')).items.map(
        toPqeTransaction,
    )

export const fetchTransaction = async (
    context: PqeSessionContext,
    transactionId: string,
): Promise<PqeTransaction> =>
    toPqeTransaction(
        await get<ApiTransaction>(context, `/v1/transactions/${transactionId}`),
    )

export const fetchPendingApprovals = async (
    context: PqeSessionContext,
): Promise<PqeApproval[]> =>
    (
        await get<List<ApiApproval>>(context, '/v1/approvals?status=pending')
    ).items.map(toPqeApproval)

/** The approvers sign the fee ceiling, so it comes from the custodian's own estimate, as the console does it. */
export const requestTransfer = async (
    context: PqeSessionContext,
    { walletId, destination, asset, amount }: PqeTransferRequest,
): Promise<PqeTransaction> => {
    const transfer = {
        operation: 'transfer',
        source: { walletId },
        destination: { type: 'one_time_address', address: destination },
        asset,
        amount: amount.toFixed(0),
    }
    // lanekeep-ignore-next-line pera/amount-types reason: JSON wire response shape; the fee ceiling is passed through verbatim
    const estimate = await pqeFetch<{ fee: { amount: string } }>({
        apiUrl: context.apiUrl,
        method: 'POST',
        path: '/v1/transactions/estimate',
        token: context.token,
        body: JSON.stringify(transfer),
    })
    const created = await signedRequest<ApiTransaction>(
        context,
        'POST',
        '/v1/transactions',
        JSON.stringify({
            ...transfer,
            feeCeiling: estimate.fee.amount,
            publishBy: new Date(Date.now() + 30 * 60_000).toISOString(),
            validityLimit: 1000,
        }),
    )
    return toPqeTransaction(created)
}

export const submitTransaction = (
    context: PqeSessionContext,
    transactionId: string,
): Promise<unknown> =>
    signedRequest(context, 'POST', `/v1/transactions/${transactionId}/submit`)

export const fetchVaults = async (
    context: PqeSessionContext,
): Promise<{ id: string }[]> =>
    (await get<List<{ id: string }>>(context, '/v1/vaults')).items

export const fetchNetworks = async (
    context: PqeSessionContext,
): Promise<PqeNetwork[]> =>
    (await get<List<PqeNetwork>>(context, '/v1/networks')).items

export const fetchMe = (context: PqeSessionContext): Promise<PqeMe> =>
    get<PqeMe>(context, '/v1/me')

export const createWallet = (
    context: PqeSessionContext,
    wallet: {
        vaultId: string
        network: string
        mode: string
        /** Required for a preview mode such as `pq`. */
        acceptPreview?: boolean
    },
): Promise<PqeWallet> =>
    signedRequest<PqeWallet>(
        context,
        'POST',
        '/v1/wallets',
        JSON.stringify(wallet),
    )

type ApiInvitedUser = {
    id: string
    invitation: { token: string; expiresAt: string }
}

export const inviteUser = async (
    context: PqeSessionContext,
    request: PqeInviteRequest,
): Promise<PqeInvitation> => {
    const { id, invitation } = await signedRequest<ApiInvitedUser>(
        context,
        'POST',
        '/v1/users',
        JSON.stringify(request),
    )
    const link = new URL('/register', context.origin)
    link.searchParams.set('token', invitation.token)
    return {
        userId: id,
        link: link.toString(),
        expiresAt: invitation.expiresAt,
    }
}

/** Replaces the principal's whole role list. */
export const setRoles = (
    context: PqeSessionContext,
    principalId: string,
    roles: PqeMe['roles'],
): Promise<unknown> =>
    signedRequest(
        context,
        'PUT',
        `/v1/principals/${principalId}/roles`,
        JSON.stringify({ roles }),
    )
