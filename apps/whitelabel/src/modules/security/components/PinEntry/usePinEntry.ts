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
import { PIN_LENGTH } from '@perawallet/wallet-core-security'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'

// Lets the last dot draw before verification takes the pad.
const COMPLETION_DELAY = 100
// The same tag as every PIN surface: the native lock is shared and ref-counted.
const SCREEN_CAPTURE_TAG = 'pin-entry'

type UsePinEntryParams = {
    onPinComplete: (pin: string) => void
    /** A new value starts a new step, so the digits entered so far are dropped. */
    resetKey?: string
    /** A rising edge drops the rejected digits. */
    hasError?: boolean
    onClearError?: () => void
}

type UsePinEntryResult = {
    filledCount: number
    handleDigit: (digit: string) => void
    handleDelete: () => void
}

export const usePinEntry = ({
    onPinComplete,
    resetKey,
    hasError = false,
    onClearError,
}: UsePinEntryParams): UsePinEntryResult => {
    // A recording shows the pad's press feedback, which gives the PIN away.
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    // The digits live only in this ref; the pad renders the count.
    const pinRef = useRef('')
    // Held from the last digit until the pad resets: each completion is a
    // verify attempt counted toward lockout, so a tap landing before the
    // re-render must not submit again.
    const isSubmittedRef = useRef(false)
    const [filledCount, setFilledCount] = useState(0)
    const clearPin = () => {
        pinRef.current = ''
        isSubmittedRef.current = false
        setFilledCount(0)
    }
    // Reset during render, not in an effect: a mount effect can flush after the
    // first tap and wipe that digit, so the PIN never completes.
    const [entryKey, setEntryKey] = useState(resetKey)
    if (entryKey !== resetKey) {
        setEntryKey(resetKey)
        clearPin()
    }
    const [shownError, setShownError] = useState(hasError)
    if (shownError !== hasError) {
        setShownError(hasError)
        if (hasError) clearPin()
    }

    useEffect(
        () => () => {
            pinRef.current = ''
        },
        [],
    )

    const handleDigit = useCallback(
        (digit: string) => {
            if (isSubmittedRef.current) return
            const next = pinRef.current + digit
            if (hasError) onClearError?.()
            setFilledCount(next.length)
            if (next.length < PIN_LENGTH) {
                pinRef.current = next
                return
            }
            isSubmittedRef.current = true
            pinRef.current = ''
            setTimeout(() => onPinComplete(next), COMPLETION_DELAY)
        },
        [hasError, onClearError, onPinComplete],
    )

    const handleDelete = useCallback(() => {
        if (isSubmittedRef.current) return
        pinRef.current = pinRef.current.slice(0, -1)
        setFilledCount(pinRef.current.length)
    }, [])

    return { filledCount, handleDigit, handleDelete }
}
