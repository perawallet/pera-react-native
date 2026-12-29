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
import { AppState } from 'react-native'
import type { Optional } from '@perawallet/wallet-core-shared'
import { isActiveAppState } from '@utils/app-state'

// Well above a slow Android keystore, where an unlock takes several seconds.
export const STALL_LIMIT_MS = 30_000

/**
 * True once `isPending` has held for the limit, until it clears. The work is
 * not cancelled: one that settles late still counts. Changing `waitKey` clears
 * the stall and gives the work the full limit again, and so does coming back
 * from the background, where the OS suspends the work but not the clock.
 */
export const useHasStalled = (isPending: boolean, waitKey = 0): boolean => {
    const [hasTimedOut, setHasTimedOut] = useState(false)

    useEffect(() => {
        if (!isPending) return
        let timer: Optional<ReturnType<typeof setTimeout>>
        const start = () => {
            timer ??= setTimeout(() => setHasTimedOut(true), STALL_LIMIT_MS)
        }
        const stop = () => {
            clearTimeout(timer)
            timer = undefined
        }
        if (AppState.currentState !== 'background') start()
        // iOS 'inactive' is only an overlay, so it neither stops nor restarts it.
        const subscription = AppState.addEventListener('change', state => {
            if (state === 'background') stop()
            else if (isActiveAppState(state)) start()
        })
        return () => {
            subscription.remove()
            stop()
            setHasTimedOut(false)
        }
    }, [isPending, waitKey])

    return isPending && hasTimedOut
}
