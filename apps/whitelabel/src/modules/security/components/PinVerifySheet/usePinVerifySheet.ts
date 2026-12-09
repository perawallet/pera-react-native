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

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { usePinVerificationStore } from '../../hooks/usePinVerificationStore'

type UsePinVerifySheetResult = {
    isOpen: boolean
    /** The request whose content is mounted, kept through the closing animation. */
    contentId: Nullable<number>
    handleVerified: () => void
    handleCancel: () => void
    handleDismissed: () => void
}

export const usePinVerifySheet = (): UsePinVerifySheetResult => {
    const isOpen = usePinVerificationStore(state => state.isOpen)
    const requestId = usePinVerificationStore(state => state.requestId)
    const close = usePinVerificationStore(state => state.close)
    const finish = usePinVerificationStore(state => state.finish)
    const resetState = usePinVerificationStore(state => state.resetState)

    // Emptying the sheet mid-close changes its dynamic size, and gorhom then
    // re-snaps it; the content goes only once the dismissal has finished.
    const [contentId, setContentId] = useState<Nullable<number>>(
        isOpen ? requestId : null,
    )
    if (isOpen && contentId !== requestId) setContentId(requestId)

    // The request the closing animation belongs to. A newer request can open
    // before gorhom reports that dismissal, which must not answer it.
    const closingIdRef = useRef(requestId)
    useEffect(() => {
        if (!isOpen) closingIdRef.current = requestId
    }, [isOpen, requestId])

    // A caller must never wait on a host that is gone.
    useEffect(() => () => resetState(), [resetState])

    const handleDismissed = useCallback(() => {
        const closingId = closingIdRef.current
        setContentId(current => (current === closingId ? null : current))
        finish(closingId)
    }, [finish])

    return {
        isOpen,
        contentId,
        handleVerified: () => {
            if (contentId !== null) close(contentId, true)
        },
        handleCancel: () => {
            if (contentId !== null) close(contentId, false)
        },
        handleDismissed,
    }
}
