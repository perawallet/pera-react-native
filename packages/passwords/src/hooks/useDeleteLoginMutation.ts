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
import { usePasskeyAutofillService } from '@perawallet/wallet-core-passkeys'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { publishLoginIdentities } from '../identities/publishIdentities'
import { deleteLogin } from '../storage/loginStore'
import { loginsQueryKeyRoot } from './useLoginsQuery'

export type UseDeleteLoginMutationResult = {
    deleteLogin: (id: string) => Promise<void>
    isPending: boolean
    isError: boolean
    error: Nullable<Error>
}

export const useDeleteLoginMutation = (): UseDeleteLoginMutationResult => {
    const service = usePasskeyAutofillService()
    const queryClient = useQueryClient()

    const mutation = useMutation({
        mutationFn: async (id: string) => {
            await deleteLogin(id)
            try {
                await service.pruneAppLinks(id)
            } catch (err) {
                // A stale link only widens what an app is offered, and the
                // entry it points at is already gone, so a failed prune must
                // not fail the delete the user asked for.
                logger.warn('pruneAppLinks failed', { error: err })
            }
        },
        onSuccess: async () => {
            await publishLoginIdentities(service)
            void queryClient.invalidateQueries({
                queryKey: loginsQueryKeyRoot,
            })
        },
    })

    return {
        deleteLogin: mutation.mutateAsync,
        isPending: mutation.isPending,
        isError: mutation.isError,
        error: mutation.error as Nullable<Error>,
    }
}
