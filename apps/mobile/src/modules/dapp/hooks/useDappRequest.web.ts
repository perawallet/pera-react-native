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

// Goes through browser-runtime's approval-client accessors: apps/mobile's
// oxlint forbids the ambient `chrome` global.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
    getCurrentApproval,
    getPendingApproval,
    rejectApproval,
    resolveApproval,
    type PendingApproval,
} from '@perawallet/wallet-core-browser-runtime'
import {
    track,
    watchConsent,
    type EventValue,
} from '@perawallet/wallet-core-device'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { showConfirmedThenClose } from '@hooks/useApprovalConfirmedStore.web'

type UseDappRequestResult = {
    requestId: Nullable<string>
    approval: Nullable<PendingApproval>
    isLoading: boolean
    approve: (addresses: string[], shownSiteWarning?: string) => Promise<void>
    reject: () => Promise<void>
    /**
     * Set when a decision could not reach the bridge (MV3 evicted the service
     * worker and its pending map while the user deliberated). The window stays
     * open: the dApp was never answered, and closing would report a success.
     */
    deliveryError: boolean
}

const readRequestId = (): Nullable<string> =>
    new URLSearchParams(window.location.search).get('requestId')

const trackConnect = (
    approval: Nullable<PendingApproval>,
    result: EventValue<'dapp_connect', 'result'>,
): void => {
    if (approval?.kind !== 'connection-proposal') return
    track('dapp_connect', { result, chain_id: approval.requested.chains[0] })
}

export const useDappRequest = (): UseDappRequestResult => {
    const [requestId, setRequestId] = useState<Nullable<string>>(readRequestId)
    const [approval, setApproval] = useState<Nullable<PendingApproval>>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [deliveryError, setDeliveryError] = useState(false)
    // Set inside approve()/reject() so a window close after an explicit
    // decision doesn't send a redundant pagehide reject.
    const settledRef = useRef(false)

    useEffect(() => {
        const queryId = readRequestId()
        let cancelled = false
        const fetchApproval = queryId
            ? getPendingApproval(queryId)
            : getCurrentApproval()
        void fetchApproval.then(res => {
            if (cancelled) return
            setApproval(res)
            if (queryId) {
                setRequestId(queryId)
            } else if (res) {
                setRequestId(res.requestId)
            }
            setIsLoading(false)
        })
        return () => {
            cancelled = true
        }
    }, [])

    useEffect(() => {
        if (!requestId) return
        const handlePageHide = (): void => {
            if (settledRef.current) return
            settledRef.current = true
            // Best-effort on the way out: the bridge may already be gone, and
            // an unhandled rejection during unload helps nobody.
            void rejectApproval(requestId).catch(() => undefined)
        }
        window.addEventListener('pagehide', handlePageHide)
        return () => {
            window.removeEventListener('pagehide', handlePageHide)
        }
    }, [requestId])

    const approve = useCallback(
        async (
            addresses: string[],
            shownSiteWarning?: string,
        ): Promise<void> => {
            if (!requestId) return
            settledRef.current = true
            const hasConsentHeld = watchConsent()
            try {
                await resolveApproval(requestId, addresses, shownSiteWarning)
            } catch {
                // Undelivered: leave the window open and say so. Re-arm the
                // pagehide reject too — the request is still unsettled from
                // the bridge's point of view if it ever comes back.
                settledRef.current = false
                if (hasConsentHeld()) trackConnect(approval, 'failed')
                setDeliveryError(true)
                return
            }
            if (hasConsentHeld()) trackConnect(approval, 'approved')
            // settledRef stays set through the delay, so a user close then
            // sends no pagehide reject.
            await showConfirmedThenClose()
        },
        [requestId, approval],
    )

    const reject = useCallback(async (): Promise<void> => {
        if (!requestId) return
        settledRef.current = true
        trackConnect(approval, 'rejected')
        try {
            await rejectApproval(requestId)
        } catch {
            // Unlike approve, closing is still the right move: the user asked
            // to dismiss, there is nothing for them to act on, and the dApp
            // sees its own timeout rather than a fabricated approval.
        }
        window.close()
    }, [requestId, approval])

    return { requestId, approval, isLoading, approve, reject, deliveryError }
}
