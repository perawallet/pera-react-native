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

import { AppState, type NativeEventSubscription } from 'react-native'
import type { Optional } from '@perawallet/wallet-core-shared'
import { generateBridgeToken } from '../hooks/handlers-shared'

export const REPLY_RECEIPT_TIMEOUT_MS = 10_000
export const REPLY_RECEIPT_GRACE_MS = 500

export type ReplyReceipt = {
    message: string
    arrived: Promise<boolean>
}

// In module scope so a receipt still lands once its webview is gone.
const pending = new Map<string, () => void>()

export const createReplyReceipt = (): ReplyReceipt => {
    const value = generateBridgeToken()
    const arrived = new Promise<boolean>(resolve => {
        let timer: ReturnType<typeof setTimeout>
        let resumeListener: Optional<NativeEventSubscription>
        const settle = (isReceived: boolean) => {
            clearTimeout(timer)
            resumeListener?.remove()
            pending.delete(value)
            resolve(isReceived)
        }
        // A receipt the page already posted can still be queued behind a timer.
        const giveUpAfterGrace = () => {
            resumeListener?.remove()
            resumeListener = undefined
            timer = setTimeout(() => settle(false), REPLY_RECEIPT_GRACE_MS)
        }
        timer = setTimeout(() => {
            if (AppState.currentState === 'active') {
                giveUpAfterGrace()
                return
            }
            // A backgrounded webview may not run the script until the app is back.
            resumeListener = AppState.addEventListener('change', state => {
                if (state === 'active') giveUpAfterGrace()
            })
        }, REPLY_RECEIPT_TIMEOUT_MS)
        pending.set(value, () => settle(true))
    })
    return { message: JSON.stringify({ peraReceipt: value }), arrived }
}

/** True for anything shaped like a receipt, which belongs nowhere else. */
export const claimReplyReceipt = (data: unknown): boolean => {
    if (typeof data !== 'object' || data === null) return false
    const { peraReceipt } = data as { peraReceipt?: unknown }
    if (typeof peraReceipt !== 'string') return false
    pending.get(peraReceipt)?.()
    return true
}
