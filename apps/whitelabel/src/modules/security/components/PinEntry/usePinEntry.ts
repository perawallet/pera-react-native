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

import { useCallback, useState } from 'react'
import { PIN_LENGTH } from '@perawallet/wallet-core-security'

// Lets the last dot draw before verification takes the pad.
const COMPLETION_DELAY = 100

type UsePinEntryParams = {
    onPinComplete: (pin: string) => void
    /** A new value starts a new step, so the digits entered so far are dropped. */
    resetKey?: string
    /** A rising edge drops the rejected digits. */
    hasError?: boolean
    onClearError?: () => void
}

type UsePinEntryResult = {
    pin: string
    handleChange: (next: string) => void
}

export const usePinEntry = ({
    onPinComplete,
    resetKey,
    hasError = false,
    onClearError,
}: UsePinEntryParams): UsePinEntryResult => {
    const [pin, setPin] = useState('')
    // Reset during render, not in an effect: a mount effect can flush after the
    // first tap and wipe that digit, so the PIN never completes.
    const [entryKey, setEntryKey] = useState(resetKey)
    if (entryKey !== resetKey) {
        setEntryKey(resetKey)
        setPin('')
    }
    const [shownError, setShownError] = useState(hasError)
    if (shownError !== hasError) {
        setShownError(hasError)
        if (hasError) setPin('')
    }

    const handleChange = useCallback(
        (next: string) => {
            if (hasError) onClearError?.()
            setPin(next)
            if (next.length === PIN_LENGTH) {
                setTimeout(() => onPinComplete(next), COMPLETION_DELAY)
            }
        },
        [hasError, onClearError, onPinComplete],
    )

    return { pin, handleChange }
}
