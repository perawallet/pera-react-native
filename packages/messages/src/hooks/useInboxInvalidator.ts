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

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNotificationsStore } from '../store'
import { invalidateAllPredicate } from './querykeys'

const LOST_REQUEST_POLL_WINDOW_MS = 30_000

export const useInboxInvalidator = () => {
    const queryClient = useQueryClient()

    // Stable identity so consumers can use it in effect deps (e.g. the
    // push-received subscription) without re-subscribing every render.
    const invalidate = useCallback(() => {
        void queryClient.invalidateQueries({
            predicate: invalidateAllPredicate,
        })
    }, [queryClient])

    /** For a request that may exist but whose reply was lost: the backend can
     *  still be storing it, so a single refresh would miss it. */
    const pollForRequest = useCallback(() => {
        useNotificationsStore
            .getState()
            .setInboxPollUntil(Date.now() + LOST_REQUEST_POLL_WINDOW_MS)
        invalidate()
    }, [invalidate])

    return {
        invalidate,
        pollForRequest,
    }
}
