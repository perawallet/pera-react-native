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

import { useEffect, useState } from 'react'

// Well above a slow Android keystore, where an unlock takes several seconds.
export const STALL_LIMIT_MS = 30_000

/**
 * True once `isPending` has held for the limit, until it clears. The work is
 * not cancelled: one that settles late still counts. Changing `waitKey` clears
 * the stall and gives the work the full limit again.
 */
export const useHasStalled = (isPending: boolean, waitKey = 0): boolean => {
    const [hasTimedOut, setHasTimedOut] = useState(false)

    useEffect(() => {
        if (!isPending) return
        const timer = setTimeout(() => setHasTimedOut(true), STALL_LIMIT_MS)
        return () => {
            clearTimeout(timer)
            setHasTimedOut(false)
        }
    }, [isPending, waitKey])

    return isPending && hasTimedOut
}
