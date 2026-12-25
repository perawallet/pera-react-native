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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { addSignature } from '../api/endpoints'
import type { ProposeSignRequestResponse } from '../api/schema'
import { getSignRequestDetailQueryKey } from './querykeys'

// TanStack swaps a pending mutation's options on every render, so the scope
// and device travel in the variables.
export type DeclineSignRequestForAddressesVariables = {
    scope: ChainScope
    deviceId: string
    signRequestId: string
    addresses: string[]
}

type UseDeclineSignRequestForAddressesMutationParams = {
    /** Runs after a successful decline, e.g. to refresh an inbox this package can't reach. */
    onSuccess?: () => void
}

export type UseDeclineSignRequestForAddressesMutationResult = {
    declineAsync: (
        variables: DeclineSignRequestForAddressesVariables,
    ) => Promise<ProposeSignRequestResponse>
}

/**
 * Declines any sign request for several signer addresses in one post, unlike
 * `useDeclineSignRequestMutation`, which is bound to one request and address.
 */
export const useDeclineSignRequestForAddressesMutation = ({
    onSuccess,
}: UseDeclineSignRequestForAddressesMutationParams = {}): UseDeclineSignRequestForAddressesMutationResult => {
    const rqClient = useQueryClient()
    const { mutateAsync } = useMutation({
        mutationFn: ({
            scope,
            deviceId,
            signRequestId,
            addresses,
        }: DeclineSignRequestForAddressesVariables) =>
            addSignature(
                scope,
                signRequestId,
                addresses.map(address => ({
                    address,
                    response: 'declined' as const,
                    device_id: deviceId,
                })),
            ),
        onSuccess: (_data, { scope, signRequestId }) => {
            void rqClient.invalidateQueries({
                queryKey: getSignRequestDetailQueryKey(scope, signRequestId),
            })
            onSuccess?.()
        },
    })
    const declineAsync = useCallback(
        (variables: DeclineSignRequestForAddressesVariables) =>
            mutateAsync(variables),
        [mutateAsync],
    )
    return { declineAsync }
}
