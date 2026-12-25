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

import { logger } from '@perawallet/wallet-core-shared'
import { approveWatchRequest } from './approveWatchRequest'
import { parseWatchAction, type WatchOutcome } from './protocol'
import { rejectWatchRequest } from './rejectWatchRequest'
import { setWatchPriceAlert } from './setWatchPriceAlert'
import type { ReadWatchActionState, WatchInFlight } from './watchActionState'

const refresh = async (read: ReadWatchActionState): Promise<WatchOutcome> => {
    const { queryClient, inboxQueryKey } = read()
    try {
        await queryClient.refetchQueries(
            { queryKey: inboxQueryKey },
            { throwOnError: true },
        )
        return 'done'
    } catch (error) {
        logger.warn('Watch: refreshing the inbox failed', { error })
        return 'failed'
    }
}

// Async so even a synchronous throw reaches the caller as a rejection, which
// it answers with `failed`; the in-flight entry is still set before any await.
export const resolveWatchAction = async (
    read: ReadWatchActionState,
    inFlight: WatchInFlight,
    body: string,
    deadline: number,
): Promise<WatchOutcome> => {
    const action = parseWatchAction(body)
    if (!action) return 'failed'
    switch (action.type) {
        case 'approve': {
            return approveWatchRequest(
                read,
                inFlight,
                action.requestId,
                action.digest,
                deadline,
            )
        }
        case 'reject': {
            return rejectWatchRequest(
                read,
                inFlight,
                action.requestId,
                deadline,
            )
        }
        case 'setPriceAlert': {
            return setWatchPriceAlert(read, action.assetId, action.isEnabled)
        }
        case 'refresh': {
            return refresh(read)
        }
        default: {
            const unknown: never = action
            logger.warn('Watch: unknown action', { action: unknown })
            return 'failed'
        }
    }
}
