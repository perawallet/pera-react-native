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

import { useEffect, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useToggleAssetPriceAlertMutation } from '@perawallet/wallet-core-assets'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import {
    useInboxInvalidator,
    useInboxQueryOptions,
} from '@perawallet/wallet-core-messages'
import { addSignature } from '@perawallet/wallet-core-multisig'
import { useSettings } from '@perawallet/wallet-core-settings'
import { logger } from '@perawallet/wallet-core-shared'
import { useSigningRequest } from '@perawallet/wallet-core-signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useCapableChainId } from '@hooks/useCapableChainIds'
import { useMultisigCosignDispatch } from '@modules/multisig'
import { encodeWatchReply, type WatchOutcome } from '../protocol'
import { resolveWatchAction } from '../resolveWatchAction'
import type {
    DeclineVariables,
    ReadWatchActionState,
    WatchActionState,
    WatchInFlight,
} from '../watchActionState'
import { useWatchSummaryContext } from './useWatchSummaryContext'

// WatchSessionBridge.swift answers `openPhone` 20 s after the action reached the
// phone, so this budget runs from that arrival too, not from when JS first saw it.
const WATCH_ACTION_TIMEOUT_MS = 15_000

// Falls back to now for a stamp that is missing, or ahead of the JS clock, which
// would otherwise stretch the budget past the bridge's own timeout.
const deadlineOf = (receivedAt: number | undefined): number => {
    const now = Date.now()
    const arrivedAt =
        typeof receivedAt === 'number' && Number.isFinite(receivedAt)
            ? Math.min(receivedAt, now)
            : now
    return arrivedAt + WATCH_ACTION_TIMEOUT_MS
}

/**
 * No Face ID or PIN here by design: the wrist approval is the user's intent,
 * and the request is signed only when it still matches what the watch showed.
 */
export const useWatchActionHandler = (): void => {
    const queryClient = useQueryClient()
    const { privacyMode } = useSettings()
    const context = useWatchSummaryContext(privacyMode)
    const scope = useSelectedScope(context.fallbackMultisigChainId)
    const deviceId = useDeploymentDeviceID(deploymentOf(scope))
    const inboxQueryKey = useInboxQueryOptions(scope).queryOptions.queryKey
    const { invalidate: invalidateInbox } = useInboxInvalidator()
    const {
        pendingSignRequests,
        currentRequest,
        currentActorRef,
        signAndSendRequest,
        rejectRequest,
    } = useSigningRequest()
    const dispatchCosign = useMultisigCosignDispatch()
    const { mutateAsync: decline } = useMutation({
        // TanStack swaps a pending mutation's options on every render, so the
        // scope and device travel in the variables.
        mutationFn: ({
            scope: declineScope,
            deviceId: declineDeviceId,
            signRequestId,
            addresses,
        }: DeclineVariables) =>
            addSignature(
                declineScope,
                signRequestId,
                addresses.map(address => ({
                    address,
                    response: 'declined' as const,
                    device_id: declineDeviceId,
                })),
            ),
        onSuccess: () => invalidateInbox(),
    })

    const priceAlertScope = useSelectedScope(useCapableChainId('priceAlerts'))
    const priceAlertDeviceId = useDeploymentDeviceID(
        deploymentOf(priceAlertScope),
    )
    const {
        toggleAssetPriceAlertAsync: togglePriceAlert,
        isUnavailableOnNetwork: isPriceAlertUnavailable,
    } = useToggleAssetPriceAlertMutation({ scope: priceAlertScope })

    const state: WatchActionState = {
        queryClient,
        context,
        scope,
        deviceId,
        inboxQueryKey,
        pendingSignRequests,
        currentRequest,
        currentActorRef,
        signAndSendRequest,
        rejectRequest,
        dispatchCosign,
        decline,
        priceAlertDeviceId,
        isPriceAlertUnavailable,
        togglePriceAlert,
    }
    const stateRef = useRef(state)
    stateRef.current = state
    const inFlightRef = useRef<WatchInFlight>({
        approvals: new Map(),
        rejections: new Map(),
    })

    useEffect(() => {
        const watch = getProvider().watch
        const read: ReadWatchActionState = () => stateRef.current
        return watch.onAction(({ actionId, body, receivedAt }) => {
            const deadline = deadlineOf(receivedAt)
            void resolveWatchAction(read, inFlightRef.current, body, deadline)
                .catch((error: unknown): WatchOutcome => {
                    logger.error('Watch: handling an action failed', {
                        error,
                    })
                    return 'failed'
                })
                .then(outcome =>
                    watch.respond(actionId, encodeWatchReply(outcome)),
                )
                .catch((error: unknown) => {
                    logger.warn('Watch: replying to an action failed', {
                        error,
                    })
                })
        })
    }, [])
}
