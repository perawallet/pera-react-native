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

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    decideApproval,
    fetchTransaction,
    inviteUser,
    registerMlDsaPasskey,
    registerWithWorkspace,
    requestTransfer,
    submitTransaction,
    type PqeConnectRequest,
    type PqeDecision,
    type PqeInvitation,
    type PqeInviteRequest,
    type PqeTransaction,
    type PqeTransferRequest,
} from '@perawallet/wallet-extension-pq-enterprise'
import { addPqeAccounts } from '../accounts'
import {
    forgetOpenedKey,
    rememberOpenedKey,
    withPqeSession,
} from '../api/session'
import { ensureWallets, grantSelfApprover } from '../api/workspace'
import { PQE_CHAIN_ID, pqeNetworkOf } from '../network'
import { newPasskeySeed, sealPasskey } from '../passkey/sealedKey'
import { usePqeStore } from '../store/store'
import { PQE_QUERY_PREFIX } from './querykeys'

const useInvalidatePqe = () => {
    const queryClient = useQueryClient()
    return () => queryClient.invalidateQueries({ queryKey: [PQE_QUERY_PREFIX] })
}

/**
 * Joins or creates the workspace, makes a Falcon wallet on Pera's selected
 * Algorand network when the workspace has none there, and adds its wallets
 * there as accounts.
 */
export const useConnectPqeMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: async (
            request: PqeConnectRequest,
        ): Promise<WalletAccount[]> => {
            const network = pqeNetworkOf(getSelectedScope(PQE_CHAIN_ID))
            const registration = await registerWithWorkspace(request, {
                credentialName: 'Pera Wallet',
                createPasskey: async input =>
                    registerMlDsaPasskey({ ...input, seed: newPasskeySeed() }),
            })
            const { secret, passkey } = registration.created
            usePqeStore.getState().setConnection(
                {
                    apiUrl: request.apiUrl,
                    origin: request.origin,
                    credentialId: registration.credentialId,
                    principalId: registration.principalId,
                    principalName: registration.principalName,
                    passkey: await sealPasskey(secret),
                },
                registration.session,
            )
            rememberOpenedKey(registration.credentialId, passkey)
            const wallets = await withPqeSession(async context => {
                // A workspace Pera created is Pera's to run, so it may submit.
                if (request.mode === 'create') await grantSelfApprover(context)
                return ensureWallets(context, network)
            })
            return addPqeAccounts(wallets)
        },
        onSuccess: invalidate,
    })
}

export const useDisconnectPqe = () => {
    const queryClient = useQueryClient()
    return () => {
        forgetOpenedKey()
        usePqeStore.getState().disconnect()
        queryClient.removeQueries({ queryKey: [PQE_QUERY_PREFIX] })
    }
}

export const useRequestPqeTransferMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: (request: PqeTransferRequest): Promise<PqeTransaction> =>
            withPqeSession(context => requestTransfer(context, request)),
        onSuccess: invalidate,
    })
}

/** Approving the decision that completes the quorum also submits the transfer, as the approver would next. */
export const useDecidePqeApprovalMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: ({
            approvalId,
            transactionId,
            value,
        }: {
            approvalId: string
            transactionId: string
            value: PqeDecision
        }) =>
            withPqeSession(async context => {
                await decideApproval(context, approvalId, value)
                if (value !== 'approve') return
                const transaction = await fetchTransaction(
                    context,
                    transactionId,
                )
                if (transaction.status === 'queued') {
                    await submitTransaction(context, transactionId)
                }
            }),
        onSuccess: invalidate,
    })
}

export const useInvitePqeUserMutation = () =>
    useMutation({
        mutationFn: (request: PqeInviteRequest): Promise<PqeInvitation> =>
            withPqeSession(context => inviteUser(context, request)),
    })

export const useSubmitPqeTransactionMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: (transactionId: string) =>
            withPqeSession(context =>
                submitTransaction(context, transactionId),
            ),
        onSuccess: invalidate,
    })
}
