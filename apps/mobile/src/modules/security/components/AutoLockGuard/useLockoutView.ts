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

type UseLockoutViewParams = {
    onResetData?: () => void
}

type UseLockoutViewResult = {
    isConfirmingReset: boolean
    requestReset: () => void
    cancelReset: () => void
    confirmReset: () => void
}

export const useLockoutView = ({
    onResetData,
}: UseLockoutViewParams): UseLockoutViewResult => {
    const [isConfirmingReset, setIsConfirmingReset] = useState(false)

    const requestReset = useCallback(() => setIsConfirmingReset(true), [])
    const cancelReset = useCallback(() => setIsConfirmingReset(false), [])
    const confirmReset = useCallback(() => {
        if (!isConfirmingReset) return
        onResetData?.()
    }, [isConfirmingReset, onResetData])

    return { isConfirmingReset, requestReset, cancelReset, confirmReset }
}
