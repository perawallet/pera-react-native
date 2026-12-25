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
import { submitAddress, type SubmitAddressResult } from '../api/onboarding'
import { getCardApiError } from '../api/errors'
import type { AddressInput } from '../models'
import { finalizeCardRegistration } from './finalizeCardRegistration'
import { toCardMutationResult, type CardMutationResult } from './types'

export type UseSubmitAddressMutationResult = CardMutationResult<
    AddressInput,
    SubmitAddressResult
>

export const useSubmitAddressMutation = (
    scope: ChainScope,
): UseSubmitAddressMutationResult => {
    const queryClient = useQueryClient()
    const mutation = useMutation<SubmitAddressResult, Error, AddressInput>({
        mutationFn: address => submitAddress({ address, scope }),
        // Baanx creates the account here and answers its token. An answer
        // without one leaves the session to the login after KYC.
        onSuccess: async ({ accessToken, userId }) => {
            if (accessToken === null) return
            await finalizeCardRegistration({
                queryClient,
                accessToken,
                userId,
                scope,
            })
        },
        // Surface Baanx's real (often nested-stringified) error for diagnosis:
        // the screen only shows a generic toast.
        onError: async error => {
            const apiError = await getCardApiError(error)
            logger.warn('Card address submission failed', { error: apiError })
        },
        throwOnError: false,
    })

    return toCardMutationResult(mutation)
}
