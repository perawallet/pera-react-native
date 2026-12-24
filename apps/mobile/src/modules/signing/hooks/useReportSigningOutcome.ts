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
import { useCallback, useRef } from 'react'
import {
    track,
    watchConsent,
    type EventValue,
} from '@perawallet/wallet-core-device'
import {
    chainIdOfSignRequest,
    isExternalCallbackSource,
    useSigningEvent,
    type SignRequest,
    type SigningLifecycleEvent,
} from '@perawallet/wallet-core-signing'
import { submitFailureReasonOf } from '@utils/submitFailureReason'

type OutcomeEvent = Extract<
    SigningLifecycleEvent,
    { type: 'completed' | 'failed' | 'rejected' }
>

const isOutcome = (event: SigningLifecycleEvent): event is OutcomeEvent =>
    event.type === 'completed' ||
    event.type === 'failed' ||
    event.type === 'rejected'

const reportGiftCard = (event: OutcomeEvent): void => {
    if (event.type === 'completed') {
        // Co-signers still have to approve a proposal, so nothing was paid.
        if (event.result.type === 'proposed') return
        track('gift_card_complete', {
            chain_id: chainIdOfSignRequest(event.request),
        })
        return
    }
    track('gift_card_fail', {
        reason: event.error ? submitFailureReasonOf(event.error) : 'cancelled',
    })
}

const trackDappSign = (
    request: SignRequest,
    result: EventValue<'dapp_sign', 'result'>,
): void =>
    track('dapp_sign', { result, chain_id: chainIdOfSignRequest(request) })

// A proposal to co-signers counts as approved: this person said yes.
const reportDappSign = (event: OutcomeEvent): void => {
    const failure = event.type !== 'completed' && event.error
    const answer = event.type === 'completed' ? 'approved' : 'rejected'
    trackDappSign(event.request, failure ? 'failed' : answer)
}

const report = (event: OutcomeEvent): void => {
    const { sourceType } = event.request
    if (sourceType === 'gift-card') {
        reportGiftCard(event)
        return
    }
    // A scanned request also answers through a callback, but no dApp sent it.
    if (isExternalCallbackSource(sourceType) && sourceType !== 'deeplink') {
        reportDappSign(event)
    }
}

type WatchedRequest = {
    request: SignRequest
    hasConsentHeld: () => boolean
}

type UseReportSigningOutcomeResult = {
    /**
     * Reports the answer a connection's request got ahead of its signing
     * event, for a window that closes before that event comes.
     */
    reportAnswer: (
        connectionId: string,
        result: EventValue<'dapp_sign', 'result'>,
    ) => void
}

/**
 * Reports how dApp and gift card requests end, from the signing events so that
 * every way to approve or dismiss one counts. Mount once per page, before
 * anything that queues a request: one it did not see start is not reported,
 * because the consent it started with is unknown.
 */
export const useReportSigningOutcome = (): UseReportSigningOutcomeResult => {
    // Emptied by the first outcome: a failure is announced again when it is
    // dismissed.
    const requestsRef = useRef(new Map<string, WatchedRequest>())

    useSigningEvent(
        () => true,
        event => {
            const requests = requestsRef.current
            const { request } = event
            if (event.type === 'started') {
                requests.set(request.id, {
                    request,
                    hasConsentHeld: watchConsent(),
                })
                return
            }
            if (!isOutcome(event)) return
            const watched = requests.get(request.id)
            requests.delete(request.id)
            if (watched?.hasConsentHeld()) report(event)
        },
    )

    const reportAnswer = useCallback<
        UseReportSigningOutcomeResult['reportAnswer']
    >((connectionId, result) => {
        for (const [id, watched] of requestsRef.current) {
            if (watched.request.transportId !== connectionId) continue
            requestsRef.current.delete(id)
            if (watched.hasConsentHeld()) trackDappSign(watched.request, result)
        }
    }, [])

    return { reportAnswer }
}
