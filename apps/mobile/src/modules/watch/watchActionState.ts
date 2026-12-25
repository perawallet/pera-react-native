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

import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { useToggleAssetPriceAlertMutation } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    getSignRequestDetail,
    mapSignRequest,
    type DeclineSignRequestForAddressesVariables,
    type MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    isExternalCallbackSource,
    type SignRequest,
    type useSigningRequest,
} from '@perawallet/wallet-core-signing'
import type { CosignDispatchResult } from '@modules/multisig'
import type { WatchOutcome } from './protocol'
import type { SummaryContext } from './summarize'

type SigningRequestApi = ReturnType<typeof useSigningRequest>

type PriceAlertToggle = ReturnType<
    typeof useToggleAssetPriceAlertMutation
>['toggleAssetPriceAlertAsync']

export type DeclineVariables = DeclineSignRequestForAddressesVariables

export type WatchActionState = {
    queryClient: QueryClient
    context: SummaryContext
    scope: ChainScope
    deviceId: Nullable<string>
    inboxQueryKey: QueryKey
    pendingSignRequests: SignRequest[]
    currentRequest: SigningRequestApi['currentRequest']
    currentActorRef: SigningRequestApi['currentActorRef']
    signAndSendRequest: (request: SignRequest) => void
    rejectRequest: (request: SignRequest) => void
    dispatchCosign: (signRequest: MultisigSignRequest) => CosignDispatchResult
    decline: (variables: DeclineVariables) => Promise<unknown>
    // Price alerts live on their own chain, so they bring their own device id
    // rather than borrow the multisig scope's.
    priceAlertDeviceId: Nullable<string>
    isPriceAlertUnavailable: boolean
    togglePriceAlert: PriceAlertToggle
}

// Actions resolve across awaits, so every step reads the state as of now.
export type ReadWatchActionState = () => WatchActionState

/** What is under way per watch request id, so actions on one request never overlap. */
export type WatchInFlight = {
    /** With the digest each approve carried. */
    approvals: Map<string, { digest: string; outcome: Promise<WatchOutcome> }>
    rejections: Map<string, Promise<WatchOutcome>>
}

// Only what a dApp sent is ever listed on the watch.
export const findDappRequest = (
    pendingSignRequests: SignRequest[],
    id: string,
): Optional<SignRequest> =>
    pendingSignRequests.find(
        request =>
            request.id === id && isExternalCallbackSource(request.sourceType),
    )

export const readSignRequest = (
    state: WatchActionState,
    signRequestId: string,
): Promise<MultisigSignRequest> => {
    const { queryClient, scope, deviceId } = state
    if (!deviceId) {
        return Promise.reject(new Error('No device id for the multisig scope'))
    }
    return queryClient.fetchQuery({
        queryKey: ['watch', 'sign-request', scope, signRequestId],
        queryFn: async () =>
            mapSignRequest(
                await getSignRequestDetail(scope, deviceId, signRequestId),
            ),
        staleTime: 0,
        // A fetch paused offline would hold the answer past the watch's wait.
        networkMode: 'always',
    })
}
