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
import {
    decideApproval,
    registerWithWorkspace,
    requestTransfer,
    submitTransaction,
    type PqeConnectRequest,
    type PqeDecision,
    type PqeTransferRequest,
} from '@perawallet/wallet-extension-pq-enterprise'
import { keystoreSubtle } from '@perawallet/wallet-extension-provider'
import {
    forgetOpenedKey,
    rememberOpenedKey,
    withPqeSession,
} from '../api/session'
import { createDefaultWallet, grantSelfApprover } from '../api/workspace'
import { sealPasskey } from '../passkey/sealedKey'
import { registerPasskey } from '../passkey/softwarePasskey'
import { usePqeStore } from '../store/store'
import { PQE_QUERY_PREFIX } from './querykeys'

const useInvalidatePqe = () => {
    const queryClient = useQueryClient()
    return () => queryClient.invalidateQueries({ queryKey: [PQE_QUERY_PREFIX] })
}

export const useConnectPqeMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: async (request: PqeConnectRequest) => {
            const registration = await registerWithWorkspace(request, {
                credentialName: 'Pera Wallet',
                createPasskey: input =>
                    registerPasskey({ ...input, subtle: keystoreSubtle }),
            })
            const { key, pkcs8 } = registration.created
            usePqeStore.getState().setConnection(
                {
                    apiUrl: request.apiUrl,
                    origin: request.origin,
                    credentialId: registration.credentialId,
                    principalId: registration.principalId,
                    principalName: registration.principalName,
                    passkey: await sealPasskey(key, pkcs8),
                },
                registration.session,
            )
            rememberOpenedKey(registration.credentialId, key)
            // A workspace Pera created is Pera's to run: it may submit, and it starts with a wallet.
            if (request.mode === 'create') {
                await withPqeSession(async context => {
                    await grantSelfApprover(context)
                    await createDefaultWallet(context)
                })
            }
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

export const useCreatePqeWalletMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: () => withPqeSession(createDefaultWallet),
        onSuccess: invalidate,
    })
}

export const useRequestPqeTransferMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: (request: PqeTransferRequest) =>
            withPqeSession(context => requestTransfer(context, request)),
        onSuccess: invalidate,
    })
}

export const useDecidePqeApprovalMutation = () => {
    const invalidate = useInvalidatePqe()
    return useMutation({
        mutationFn: ({
            approvalId,
            value,
        }: {
            approvalId: string
            value: PqeDecision
        }) =>
            withPqeSession(context =>
                decideApproval(context, approvalId, value),
            ),
        onSuccess: invalidate,
    })
}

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
