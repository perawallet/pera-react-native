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

import { useCallback, useRef, useState } from 'react'

type UseLockoutViewParams = {
    onResetData?: () => void | Promise<void>
}

type UseLockoutViewResult = {
    isConfirmingReset: boolean
    isResetting: boolean
    requestReset: () => void
    cancelReset: () => void
    confirmReset: () => Promise<void>
}

export const useLockoutView = ({
    onResetData,
}: UseLockoutViewParams): UseLockoutViewResult => {
    const [isConfirmingReset, setIsConfirmingReset] = useState(false)
    const [isResetting, setIsResetting] = useState(false)
    // The wipe has no re-entry guard, and a state flag is stale until the next
    // render, so a second slide in the same frame needs a ref.
    const isResettingRef = useRef(false)

    const requestReset = useCallback(() => setIsConfirmingReset(true), [])
    const cancelReset = useCallback(() => {
        if (isResettingRef.current) return
        setIsConfirmingReset(false)
    }, [])
    const confirmReset = useCallback(async () => {
        if (!isConfirmingReset || isResettingRef.current) return
        isResettingRef.current = true
        setIsResetting(true)
        try {
            await onResetData?.()
        } catch {
            // The wipe failed and the view is still up: let the user retry or cancel.
        } finally {
            isResettingRef.current = false
            setIsResetting(false)
        }
    }, [isConfirmingReset, onResetData])

    return {
        isConfirmingReset,
        isResetting,
        requestReset,
        cancelReset,
        confirmReset,
    }
}
