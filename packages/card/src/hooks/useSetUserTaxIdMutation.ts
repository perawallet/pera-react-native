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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import { getCardApiError } from '../api/errors'
import { CardTaxIdInvalidError, fetchUser, setUserTaxId } from '../api/user'
import type { TaxIdInput } from '../models'
import { cardQueryKeys } from './querykeys'
import { toCardMutationResult, type CardMutationResult } from './types'

const BAD_REQUEST_STATUS = 400
const UNPROCESSABLE_STATUS = 422

export type UseSetUserTaxIdMutationResult = CardMutationResult<TaxIdInput>

/**
 * Stores the tax ID a card order needs. Rejects a format Baanx refuses with
 * {@link CardTaxIdInvalidError}.
 */
export const useSetUserTaxIdMutation = (
    scope: ChainScope,
): UseSetUserTaxIdMutationResult => {
    const queryClient = useQueryClient()
    const mutation = useMutation<void, Error, TaxIdInput>({
        mutationFn: async input => {
            try {
                await setUserTaxId({ scope, input })
            } catch (error) {
                const apiError = await getCardApiError(error)
                if (apiError.status === UNPROCESSABLE_STATUS) {
                    throw new CardTaxIdInvalidError()
                }
                // Baanx reports "already set" only as message text, so a 400
                // is settled against the user record: an earlier attempt whose
                // response never arrived has done the job.
                if (apiError.status === BAD_REQUEST_STATUS) {
                    const user = await fetchUser({ scope })
                    if (user?.hasTin) return
                }
                throw error
            }
        },
        onSettled: () =>
            queryClient.invalidateQueries({
                queryKey: cardQueryKeys.user(scope),
            }),
        onError: async error => {
            const apiError = await getCardApiError(error)
            logger.warn('Card tax ID submission failed', { error: apiError })
        },
        throwOnError: false,
    })

    return toCardMutationResult(mutation)
}
