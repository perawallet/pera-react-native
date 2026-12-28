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
import type {
    SigningLifecycleEvent,
    signingEventBus,
} from '@perawallet/wallet-core-signing'
import type { WatchOutcome } from './protocol'

type SigningEventBus = typeof signingEventBus

export type AwaitSigningOutcomeParams = {
    events: {
        subscribe: SigningEventBus['subscribe']
        replay: SigningEventBus['replay']
    }
    requestIds: readonly string[]
    /** Ms until the outcome is `openPhone`. */
    timeoutMs: number
    /** Called each time one of `requestIds` waits at its approval gate. */
    onAwaitingUser: (requestId: string) => void
}

/**
 * `done` once every request completed; the first `failed` or `rejected`
 * settles it at once, so nothing further is approved.
 */
export const awaitSigningOutcome = ({
    events,
    requestIds,
    timeoutMs,
    onAwaitingUser,
}: AwaitSigningOutcomeParams): Promise<WatchOutcome> => {
    // Nothing to wait for means no signature of ours, which must never read as done.
    if (requestIds.length === 0) return Promise.resolve('openPhone')

    return new Promise(resolve => {
        const awaited = new Set(requestIds)
        const completed = new Set<string>()
        let isSettled = false
        const subscription: { unsubscribe?: () => void } = {}

        const settle = (outcome: WatchOutcome) => {
            if (isSettled) return
            isSettled = true
            clearTimeout(timer)
            subscription.unsubscribe?.()
            resolve(outcome)
        }

        const handle = (event: SigningLifecycleEvent) => {
            const { id } = event.request
            if (isSettled || !awaited.has(id)) return
            switch (event.type) {
                case 'awaiting-user': {
                    // Runs inside the bus's publish loop: a throw here would
                    // also cut off every subscriber after this one.
                    try {
                        onAwaitingUser(id)
                    } catch (error) {
                        logger.error('Watch: approving a request failed', {
                            error,
                        })
                        settle('failed')
                    }
                    return
                }
                case 'completed': {
                    completed.add(id)
                    if (completed.size === awaited.size) settle('done')
                    return
                }
                case 'failed': {
                    settle('failed')
                    return
                }
                case 'rejected': {
                    settle('rejected')
                    return
                }
                default: {
                    return
                }
            }
        }

        const timer = setTimeout(() => settle('openPhone'), timeoutMs)

        // Replay first: a request already waiting at its gate published
        // `awaiting-user` before this call and won't publish it again.
        for (const id of awaited) {
            for (const event of events.replay(id)) handle(event)
        }
        if (isSettled) return
        subscription.unsubscribe = events.subscribe(handle)
    })
}

export type AwaitRejectionParams = {
    events: { subscribe: SigningEventBus['subscribe'] }
    requestId: string
    /** Ms until the outcome is decided by whether the request is still queued. */
    timeoutMs: number
    /** Live: whether the request is still in the signing queue. */
    isQueued: () => boolean
    reject: () => void
}

/**
 * `rejected` once the request's `rejected` event arrives or it leaves the
 * queue; `openPhone` when it completes or fails instead, or is still queued
 * when the time is up.
 */
export const awaitRejection = ({
    events,
    requestId,
    timeoutMs,
    isQueued,
    reject,
}: AwaitRejectionParams): Promise<WatchOutcome> =>
    new Promise(resolve => {
        let isSettled = false
        const settle = (outcome: WatchOutcome) => {
            if (isSettled) return
            isSettled = true
            clearTimeout(timer)
            unsubscribe()
            resolve(outcome)
        }

        // Subscribed before rejecting: an actor can reach `rejected`, and drop
        // its retained events, inside `reject` itself.
        const unsubscribe = events.subscribe(event => {
            if (event.request.id !== requestId) return
            if (event.type === 'rejected') settle('rejected')
            if (event.type === 'completed' || event.type === 'failed') {
                settle('openPhone')
            }
        })
        const timer = setTimeout(
            () => settle(isQueued() ? 'openPhone' : 'rejected'),
            timeoutMs,
        )

        try {
            reject()
        } catch (error) {
            logger.error('Watch: rejecting a request failed', { error })
            settle('failed')
            return
        }
        // Without an actor the queue drops the request on the spot, and no
        // lifecycle event follows.
        if (!isQueued()) settle('rejected')
    })
