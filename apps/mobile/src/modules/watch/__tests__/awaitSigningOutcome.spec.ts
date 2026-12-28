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

// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
    SignRequest,
    SigningLifecycleEvent,
} from '@perawallet/wallet-core-signing'
import { awaitRejection, awaitSigningOutcome } from '../awaitSigningOutcome'

type Handler = (event: SigningLifecycleEvent) => void

const createEvents = (retained: SigningLifecycleEvent[] = []) => {
    const handlers = new Set<Handler>()
    const unsubscribe = vi.fn()
    return {
        subscribe: vi.fn((handler: Handler) => {
            handlers.add(handler)
            return () => {
                unsubscribe()
                handlers.delete(handler)
            }
        }),
        replay: vi.fn((requestId: string) =>
            retained.filter(event => event.request.id === requestId),
        ),
        emit: (event: SigningLifecycleEvent) => {
            for (const handler of [...handlers]) handler(event)
        },
        unsubscribe,
    }
}

const event = (
    type: SigningLifecycleEvent['type'],
    requestId: string,
): SigningLifecycleEvent =>
    ({
        type,
        request: { id: requestId } as SignRequest,
        result: {},
        error: new Error('boom'),
    }) as unknown as SigningLifecycleEvent

const settledState = async (promise: Promise<unknown>) => {
    const marker = Symbol('pending')
    const result = await Promise.race([
        promise,
        new Promise(resolve => setTimeout(() => resolve(marker), 0)),
    ])
    return result === marker ? 'pending' : result
}

describe('awaitSigningOutcome', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('approves on awaiting-user and resolves done after completed', async () => {
        const events = createEvents()
        const onAwaitingUser = vi.fn()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser,
        })

        events.emit(event('awaiting-user', 'a'))
        events.emit(event('completed', 'a'))

        expect(onAwaitingUser).toHaveBeenCalledWith('a')
        await expect(outcome).resolves.toBe('done')
    })

    it('uses replayed awaiting-user', async () => {
        const events = createEvents([event('awaiting-user', 'a')])
        const onAwaitingUser = vi.fn()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser,
        })

        expect(onAwaitingUser).toHaveBeenCalledWith('a')
        expect(events.replay.mock.invocationCallOrder[0]).toBeLessThan(
            events.subscribe.mock.invocationCallOrder[0]!,
        )
        events.emit(event('completed', 'a'))
        await expect(outcome).resolves.toBe('done')
    })

    it('waits for every request before resolving done', async () => {
        const events = createEvents()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a', 'b'],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        events.emit(event('completed', 'a'))
        expect(await settledState(outcome)).toBe('pending')

        events.emit(event('completed', 'b'))
        await expect(outcome).resolves.toBe('done')
    })

    it('ignores events for other requests', async () => {
        const events = createEvents()
        const onAwaitingUser = vi.fn()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser,
        })

        events.emit(event('awaiting-user', 'other'))
        events.emit(event('completed', 'other'))

        expect(onAwaitingUser).not.toHaveBeenCalled()
        expect(await settledState(outcome)).toBe('pending')
    })

    it('failed wins over completed', async () => {
        const events = createEvents()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a', 'b'],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        events.emit(event('completed', 'a'))
        events.emit(event('failed', 'b'))

        await expect(outcome).resolves.toBe('failed')
    })

    it('resolves rejected when the user rejects on the phone', async () => {
        const events = createEvents()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        events.emit(event('rejected', 'a'))

        await expect(outcome).resolves.toBe('rejected')
    })

    it('times out to openPhone', async () => {
        vi.useFakeTimers()
        const events = createEvents()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        await vi.advanceTimersByTimeAsync(15_000)

        await expect(outcome).resolves.toBe('openPhone')
        expect(events.unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('unsubscribes after resolving', async () => {
        const events = createEvents()
        const onAwaitingUser = vi.fn()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser,
        })

        events.emit(event('completed', 'a'))
        await outcome
        events.emit(event('awaiting-user', 'a'))

        expect(events.unsubscribe).toHaveBeenCalledTimes(1)
        expect(onAwaitingUser).not.toHaveBeenCalled()
    })

    it('does not subscribe when the replay already settles it', async () => {
        const events = createEvents([event('failed', 'a')])

        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        await expect(outcome).resolves.toBe('failed')
        expect(events.subscribe).not.toHaveBeenCalled()
    })

    // Nothing to wait for is no signature, so it can never read as done.
    it('never resolves done for an empty list', async () => {
        const events = createEvents()

        const outcome = await awaitSigningOutcome({
            events,
            requestIds: [],
            timeoutMs: 15_000,
            onAwaitingUser: vi.fn(),
        })

        expect(outcome).toBe('openPhone')
        expect(events.subscribe).not.toHaveBeenCalled()
    })

    it('keeps a throwing approve out of the event bus', async () => {
        const events = createEvents()
        const outcome = awaitSigningOutcome({
            events,
            requestIds: ['a'],
            timeoutMs: 15_000,
            onAwaitingUser: () => {
                throw new Error('gate gone')
            },
        })

        expect(() => events.emit(event('awaiting-user', 'a'))).not.toThrow()
        await expect(outcome).resolves.toBe('failed')
        expect(events.unsubscribe).toHaveBeenCalledTimes(1)
    })
})

describe('awaitRejection', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('catches a rejected event published while rejecting', async () => {
        const events = createEvents()

        const outcome = awaitRejection({
            events,
            requestId: 'a',
            timeoutMs: 15_000,
            isQueued: () => true,
            reject: () => events.emit(event('rejected', 'a')),
        })

        await expect(outcome).resolves.toBe('rejected')
        expect(events.unsubscribe).toHaveBeenCalledTimes(1)
    })

    it('resolves rejected when rejecting drops the request from the queue', async () => {
        const events = createEvents()
        let isQueued = true

        const outcome = awaitRejection({
            events,
            requestId: 'a',
            timeoutMs: 15_000,
            isQueued: () => isQueued,
            reject: () => {
                isQueued = false
            },
        })

        await expect(outcome).resolves.toBe('rejected')
    })

    it('waits for the rejected event of its own request', async () => {
        const events = createEvents()
        const outcome = awaitRejection({
            events,
            requestId: 'a',
            timeoutMs: 15_000,
            isQueued: () => true,
            reject: vi.fn(),
        })

        events.emit(event('rejected', 'other'))
        expect(await settledState(outcome)).toBe('pending')

        events.emit(event('rejected', 'a'))
        await expect(outcome).resolves.toBe('rejected')
    })

    it.each(['completed', 'failed'] as const)(
        'resolves openPhone when the request %s instead',
        async type => {
            const events = createEvents()
            const outcome = awaitRejection({
                events,
                requestId: 'a',
                timeoutMs: 15_000,
                isQueued: () => true,
                reject: vi.fn(),
            })

            events.emit(event(type, 'a'))

            await expect(outcome).resolves.toBe('openPhone')
        },
    )

    it.each([
        [true, 'openPhone'],
        [false, 'rejected'],
    ])(
        'times out by whether the request is still queued (%s)',
        async (isQueued, expected) => {
            vi.useFakeTimers()
            const events = createEvents()
            let queued = true
            const outcome = awaitRejection({
                events,
                requestId: 'a',
                timeoutMs: 15_000,
                isQueued: () => queued,
                reject: vi.fn(),
            })

            queued = isQueued
            await vi.advanceTimersByTimeAsync(15_000)

            await expect(outcome).resolves.toBe(expected)
            expect(events.unsubscribe).toHaveBeenCalledTimes(1)
        },
    )

    it('resolves failed when rejecting throws', async () => {
        const events = createEvents()

        const outcome = awaitRejection({
            events,
            requestId: 'a',
            timeoutMs: 15_000,
            isQueued: () => true,
            reject: () => {
                throw new Error('no actor')
            },
        })

        await expect(outcome).resolves.toBe('failed')
        expect(events.unsubscribe).toHaveBeenCalledTimes(1)
    })
})
