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
import { useBottomSheetResult } from '@modules/bottom-sheet'
import type {
    LeftoverDataRetry,
    LeftoverDataRetryResult,
} from '@modules/settings/utils/leftoverDataRetry'

type UseDeleteAllIncompleteContentResult = {
    status: 'idle' | 'retrying' | Exclude<LeftoverDataRetryResult, 'refused'>
    handleRetry: () => Promise<void>
    handleClose: () => void
}

export const useDeleteAllIncompleteContent = (
    retry: LeftoverDataRetry,
): UseDeleteAllIncompleteContentResult => {
    const { dismiss } = useBottomSheetResult()
    const [status, setStatus] =
        useState<UseDeleteAllIncompleteContentResult['status']>('idle')
    const isRunningRef = useRef(false)

    useEffect(() => () => retry.dispose(), [retry])

    const handleRetry = useCallback(async () => {
        if (isRunningRef.current) return
        isRunningRef.current = true
        setStatus('retrying')
        const result = await retry.run()
        isRunningRef.current = false
        // A wallet is being set up, so there is nothing left to offer.
        if (result === 'refused') {
            dismiss()
            return
        }
        setStatus(result)
    }, [retry, dismiss])

    return { status, handleRetry, handleClose: dismiss }
}
