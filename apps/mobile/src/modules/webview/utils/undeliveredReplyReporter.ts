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

import { generateOrderedUniqueId } from '@perawallet/wallet-core-shared'
import {
    useUndeliveredReplyStore,
    type UndeliveredReplyKind,
} from '../hooks/useUndeliveredReplyStore'

export type ReportUndeliveredReply = (
    kind: UndeliveredReplyKind,
    delivered: Promise<boolean>,
    reviewSheetId?: string,
) => Promise<void>

/** One per request: however many replies follow, it adds at most one notice. */
export const createUndeliveredReplyReporter = (): ReportUndeliveredReply => {
    let isSettled = false
    return async (kind, delivered, reviewSheetId) => {
        const isDelivered = await delivered.catch(() => false)
        // A page that heard the first reply is not told of a later one it missed.
        if (isSettled) return
        isSettled = true
        if (isDelivered) return
        useUndeliveredReplyStore.getState().addNotice({
            id: generateOrderedUniqueId(),
            kind,
            reviewSheetId,
        })
    }
}
