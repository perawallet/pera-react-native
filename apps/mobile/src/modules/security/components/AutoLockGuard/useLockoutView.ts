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
import { useUnimportedLegacyAccountsQuery } from '@perawallet/wallet-core-migrate'
import { logger } from '@perawallet/wallet-core-shared'

type UseLockoutViewParams = {
    onResetData?: () => void | Promise<void>
}

type UseLockoutViewResult = {
    isConfirmingReset: boolean
    isResetting: boolean
    mayHaveUnimportedAccounts: boolean
    requestReset: () => void
    cancelReset: () => void
    confirmReset: () => Promise<void>
}

export const useLockoutView = ({
    onResetData,
}: UseLockoutViewParams): UseLockoutViewResult => {
    const [isConfirmingReset, setIsConfirmingReset] = useState(false)
    const [isResetting, setIsResetting] = useState(false)
    const { mayHaveUnimportedAccounts } = useUnimportedLegacyAccountsQuery()
    // The wipe has no re-entry guard, and a state flag is stale until the next
    // render, so both guards on the wipe read refs.
    const isConfirmingRef = useRef(false)
    const isResettingRef = useRef(false)

    const requestReset = useCallback(() => {
        isConfirmingRef.current = true
        setIsConfirmingReset(true)
    }, [])
    const cancelReset = useCallback(() => {
        if (isResettingRef.current) return
        isConfirmingRef.current = false
        setIsConfirmingReset(false)
    }, [])
    const confirmReset = useCallback(async () => {
        if (!isConfirmingRef.current || isResettingRef.current) return
        isResettingRef.current = true
        setIsResetting(true)
        try {
            await onResetData?.()
        } catch (error) {
            // onResetData is expected to settle on its own (the app's unlocks
            // even when the wipe fails); this only keeps a rejection from
            // leaving the slide stuck.
            logger.warn('Lockout reset rejected', { error })
        } finally {
            isResettingRef.current = false
            setIsResetting(false)
        }
    }, [onResetData])

    return {
        isConfirmingReset,
        isResetting,
        mayHaveUnimportedAccounts,
        requestReset,
        cancelReset,
        confirmReset,
    }
}
