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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { isTransientNetworkError } from '../../api/query-client'
import { isExpectedError } from '../../errors/expected'
import {
    calculateBackoff,
    createConcurrencyLimit,
    deferToNextCycle,
    isBackoffDue,
    isPromiseLike,
    mapWithConcurrency,
    nextBackoff,
    settleBatch,
    timeoutErrorOf,
    withDeadline,
    withLock,
    isLockHeld,
    withLockIfFree,
    withTimeout,
} from '../async'

describe('isPromiseLike', () => {
    it('recognises anything with a callable then, not only native promises', () => {
        expect(isPromiseLike(Promise.resolve(1))).toBe(true)
        expect(isPromiseLike({ then: () => {} })).toBe(true)
    })

    it('rejects plain values, null and objects whose then is not callable', () => {
        expect(isPromiseLike('id')).toBe(false)
        expect(isPromiseLike(undefined)).toBe(false)
        expect(isPromiseLike(null)).toBe(false)
        expect(isPromiseLike({ then: 'later' })).toBe(false)
    })
})

describe('deferToNextCycle', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('defers execution to the next event loop cycle', async () => {
        const callback = vi.fn()
        deferToNextCycle(callback)

        expect(callback).not.toHaveBeenCalled()

        await vi.runAllTimersAsync()

        expect(callback).toHaveBeenCalled()
    })

    it('resolves the promise with the callback return value', async () => {
        const callback = vi.fn().mockReturnValue('result')
        const promise = deferToNextCycle(callback)

        await vi.runAllTimersAsync()

        const result = await promise
        expect(result).toBe('result')
        expect(callback).toHaveBeenCalled()
    })

    it('resolves the promise wrapping an async callback', async () => {
        const callback = vi.fn().mockResolvedValue('async-result')
        const promise = deferToNextCycle(callback)

        await vi.runAllTimersAsync()

        const result = await promise
        expect(result).toBe('async-result')
        expect(callback).toHaveBeenCalled()
    })

    it('rejects the promise if the callback throws', async () => {
        const error = new Error('test-error')
        const callback = vi.fn().mockImplementation(() => {
            throw error
        })

        // Catch the rejection as soon as it happens to avoid unhandled rejection warnings
        const promiseResult = deferToNextCycle(callback).catch(err => err)

        await vi.runAllTimersAsync()

        const caughtError = await promiseResult
        expect(caughtError).toBe(error)
        expect(callback).toHaveBeenCalled()
    })

    it('rejects the promise if the async callback rejects', async () => {
        const error = new Error('test-async-error')
        const callback = vi.fn().mockRejectedValue(error)

        // Catch the rejection as soon as it happens to avoid unhandled rejection warnings
        const promiseResult = deferToNextCycle(callback).catch(err => err)

        await vi.runAllTimersAsync()

        const caughtError = await promiseResult
        expect(caughtError).toBe(error)
        expect(callback).toHaveBeenCalled()
    })

    it('supports a custom delay', async () => {
        const callback = vi.fn()
        const delay = 500
        deferToNextCycle(callback, delay)

        vi.advanceTimersByTime(250)
        expect(callback).not.toHaveBeenCalled()

        vi.advanceTimersByTime(250)
        await vi.runAllTimersAsync()

        expect(callback).toHaveBeenCalled()
    })

    it('works as a sleep function when no callback is provided', async () => {
        const delay = 500
        const promise = deferToNextCycle(delay)

        vi.advanceTimersByTime(250)
        let resolved = false
        promise.then(() => {
            resolved = true
        })

        await Promise.resolve() // handle microtasks
        expect(resolved).toBe(false)

        vi.advanceTimersByTime(250)
        await vi.runAllTimersAsync()
        await promise

        expect(true).toBe(true) // Promise should have resolved
    })
})

describe('calculateBackoff', () => {
    it('doubles the interval by default', () => {
        expect(calculateBackoff(1000)).toBe(2000)
    })

    it('honors a custom multiplier', () => {
        expect(calculateBackoff(500, 3)).toBe(1500)
    })

    it('caps at the default maxInterval (30s)', () => {
        expect(calculateBackoff(20000)).toBe(30000)
    })

    it('honors a custom maxInterval', () => {
        expect(calculateBackoff(4000, 2, 5000)).toBe(5000)
    })
})

describe('nextBackoff', () => {
    const options = { firstIntervalMs: 3000, maxIntervalMs: 10_000 }

    it('waits firstIntervalMs after the first failure, from when the attempt began', () => {
        expect(nextBackoff(undefined, 1000, options)).toEqual({
            intervalMs: 3000,
            nextEligibleAt: 4000,
        })
    })

    it('doubles the last wait after each further failure, up to maxIntervalMs', () => {
        let backoff = nextBackoff(undefined, 0, options)
        const waits = [backoff.intervalMs]
        for (let failure = 0; failure < 3; failure++) {
            backoff = nextBackoff(backoff, 0, options)
            waits.push(backoff.intervalMs)
        }

        expect(waits).toEqual([3000, 6000, 10_000, 10_000])
    })
})

describe('isBackoffDue', () => {
    const backoff = { intervalMs: 3000, nextEligibleAt: 10_000 }

    it('is due with no backoff recorded', () => {
        expect(isBackoffDue(undefined, 0)).toBe(true)
    })

    it('is not due before nextEligibleAt, and due from it on', () => {
        expect(isBackoffDue(backoff, 9999)).toBe(false)
        expect(isBackoffDue(backoff, 10_000)).toBe(true)
    })

    it('is due at once when the device clock moved back past the wait', () => {
        expect(isBackoffDue(backoff, 5000)).toBe(true)
    })
})

describe('withTimeout', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('resolves with the underlying promise value when it settles in time', async () => {
        const promise = withTimeout(Promise.resolve('ok'), 1000, 'op')
        await expect(promise).resolves.toBe('ok')
    })

    it('rejects with the default error after the timeout elapses', async () => {
        const pending = new Promise<string>(() => {})
        const wrapped = withTimeout(pending, 500, 'op').catch(error => error)

        await vi.advanceTimersByTimeAsync(500)

        const error = await wrapped
        expect(error).toBeInstanceOf(Error)
        expect((error as Error).message).toBe('op timed out after 500ms')
    })

    it('uses a custom rejectWith factory when provided', async () => {
        class TimeoutError extends Error {
            constructor(
                public op: string,
                public ms: number,
            ) {
                super(`custom: ${op}/${ms}`)
            }
        }
        const pending = new Promise<string>(() => {})
        const wrapped = withTimeout(
            pending,
            250,
            'fetch',
            (op, ms) => new TimeoutError(op, ms),
        ).catch(error => error)

        await vi.advanceTimersByTimeAsync(250)

        const error = await wrapped
        expect(error).toBeInstanceOf(TimeoutError)
        expect((error as TimeoutError).op).toBe('fetch')
        expect((error as TimeoutError).ms).toBe(250)
    })

    it('clears the timer when the promise settles before timeout', async () => {
        const clearSpy = vi.spyOn(globalThis, 'clearTimeout')

        await withTimeout(Promise.resolve('done'), 10000, 'op')

        expect(clearSpy).toHaveBeenCalled()
    })

    it('forwards rejections from the wrapped promise', async () => {
        const wrappedError = new Error('wrapped failed')
        await expect(
            withTimeout(Promise.reject(wrappedError), 1000, 'op'),
        ).rejects.toBe(wrappedError)
    })
})

describe('mapWithConcurrency', () => {
    /**
     * Mappers that block until released, so the test controls exactly when a
     * worker is free to claim its next item. `started` is the ground truth for
     * how many ran concurrently.
     */
    const gatedMapper = () => {
        const started: number[] = []
        const release: Array<() => void> = []
        const mapper = (item: number) => {
            started.push(item)
            return new Promise<number>(resolve => {
                release.push(() => resolve(item * 2))
            })
        }
        return {
            mapper,
            started,
            /** Release the oldest `count` in-flight mappers. */
            releaseNext: async (count: number) => {
                for (let i = 0; i < count; i++) release.shift()?.()
                // Let the freed workers claim their next item.
                await new Promise(resolve => setTimeout(resolve, 0))
            },
            /**
             * Release everything, including the replacements each release
             * admits — releasing only the currently-in-flight set would strand
             * the workers that pick up after it.
             */
            drain: async () => {
                while (release.length > 0) {
                    for (const resolve of release.splice(0, release.length)) {
                        resolve()
                    }
                    await new Promise(resolve => setTimeout(resolve, 0))
                }
            },
        }
    }

    // Asserts the exact ceiling in both directions: `<= limit` alone would also
    // pass a fully sequential implementation, which is the bug most likely to
    // hide here.
    it('saturates the limit and never exceeds it', async () => {
        const items = Array.from({ length: 20 }, (_, i) => i)
        const { mapper, started, releaseNext, drain } = gatedMapper()

        const pending = mapWithConcurrency(items, 3, mapper)
        await new Promise(resolve => setTimeout(resolve, 0))

        // Exactly the limit is in flight, and nothing more can start until one
        // of them settles.
        expect(started).toHaveLength(3)

        // Each completion admits exactly one replacement — never a burst.
        await releaseNext(1)
        expect(started).toHaveLength(4)
        await releaseNext(2)
        expect(started).toHaveLength(6)

        await drain()
        await pending
        expect(started).toHaveLength(20)
    })

    it('runs every item exactly once', async () => {
        const items = Array.from({ length: 20 }, (_, i) => i)
        const seen: number[] = []

        await mapWithConcurrency(items, 3, async item => {
            seen.push(item)
            return item
        })

        expect(seen).toHaveLength(20)
        expect(new Set(seen)).toEqual(new Set(items))
    })

    it('runs everything concurrently when the limit exceeds the item count', async () => {
        const { mapper, started } = gatedMapper()

        void mapWithConcurrency([1, 2, 3], 10, mapper)
        await new Promise(resolve => setTimeout(resolve, 0))

        expect(started).toHaveLength(3)
    })

    // Callers map a result index back to its input to report which subject
    // failed, so drifting order would misattribute failures.
    it('aligns results positionally with the input, not with completion order', async () => {
        const results = await mapWithConcurrency(
            [10, 20, 30],
            2,
            async item => {
                // Invert the delay so completion order reverses input order.
                await new Promise(resolve => setTimeout(resolve, 30 - item))
                return item
            },
        )

        expect(results).toEqual([
            { status: 'fulfilled', value: 10 },
            { status: 'fulfilled', value: 20 },
            { status: 'fulfilled', value: 30 },
        ])
    })

    it('isolates a rejection without failing the batch', async () => {
        const boom = new Error('boom')

        const results = await mapWithConcurrency([1, 2, 3], 2, async item => {
            if (item === 2) throw boom
            return item
        })

        expect(results).toEqual([
            { status: 'fulfilled', value: 1 },
            { status: 'rejected', reason: boom },
            { status: 'fulfilled', value: 3 },
        ])
    })

    it('returns an empty array without invoking the mapper', async () => {
        const mapper = vi.fn()

        expect(await mapWithConcurrency([], 4, mapper)).toEqual([])
        expect(mapper).not.toHaveBeenCalled()
    })

    // A limit computed from config could arrive as 0; flooring at 1 keeps that
    // from hanging forever with no worker to drain the queue.
    it.each([0, -1])('still drains when the limit is %i', async limit => {
        const results = await mapWithConcurrency([1, 2], limit, async i => i)

        expect(results).toEqual([
            { status: 'fulfilled', value: 1 },
            { status: 'fulfilled', value: 2 },
        ])
    })
})

describe('createConcurrencyLimit', () => {
    const gate = () => {
        const release: (() => void)[] = []
        let running = 0
        let peak = 0
        const task = (value: number) => async () => {
            running++
            peak = Math.max(peak, running)
            await new Promise<void>(resolve => release.push(resolve))
            running--
            return value
        }
        const tick = () => new Promise(resolve => setTimeout(resolve, 0))
        return {
            task,
            tick,
            running: () => running,
            peak: () => peak,
            releaseOne: async () => {
                release.shift()?.()
                await tick()
            },
        }
    }

    it('caps tasks from separate callers at the limit, admitting one per finish', async () => {
        const limit = createConcurrencyLimit(2)
        const { task, tick, running, peak, releaseOne } = gate()

        const first = Promise.all([1, 2, 3].map(n => limit(task(n))))
        const second = Promise.all([4, 5, 6].map(n => limit(task(n))))
        await tick()
        expect(running()).toBe(2)

        await releaseOne()
        expect(running()).toBe(2)

        for (let i = 0; i < 5; i++) await releaseOne()
        await expect(first).resolves.toEqual([1, 2, 3])
        await expect(second).resolves.toEqual([4, 5, 6])
        expect(peak()).toBe(2)
    })

    it('admits a priority task ahead of every waiter queued before it', async () => {
        const limit = createConcurrencyLimit(1)
        const { task, tick, releaseOne } = gate()
        const order: number[] = []
        const run = (n: number, isPriority = false) =>
            limit(task(n), { isPriority }).then(value => order.push(value))

        const all = Promise.all([run(1), run(2), run(3, true), run(4, true)])
        await tick()
        for (let i = 0; i < 4; i++) await releaseOne()
        await all

        expect(order).toEqual([1, 3, 4, 2])
    })

    it('moves a waiter ahead once its priority turns on after it queued', async () => {
        const limit = createConcurrencyLimit(1)
        const { task, tick, releaseOne } = gate()
        const order: number[] = []
        const promoted = { isPriority: false }

        const all = Promise.all([
            limit(task(1)).then(value => order.push(value)),
            limit(task(2)).then(value => order.push(value)),
            limit(task(3), { isPriority: () => promoted.isPriority }).then(
                value => order.push(value),
            ),
        ])
        await tick()
        promoted.isPriority = true
        for (let i = 0; i < 3; i++) await releaseOne()
        await all

        expect(order).toEqual([1, 3, 2])
    })

    it('frees the slot when a task rejects', async () => {
        const limit = createConcurrencyLimit(1)
        const boom = new Error('boom')

        await expect(limit(() => Promise.reject(boom))).rejects.toBe(boom)
        await expect(limit(async () => 'next')).resolves.toBe('next')
    })

    it('still runs tasks when the limit is 0', async () => {
        const limit = createConcurrencyLimit(0)

        await expect(limit(async () => 1)).resolves.toBe(1)
    })
})

describe('settleBatch', () => {
    it('resolves every read in order', async () => {
        await expect(
            settleBatch([1, 2, 3], async n => n * 10, 0),
        ).resolves.toEqual([10, 20, 30])
    })

    it('reads a failure as the fallback when another read answered', async () => {
        await expect(
            settleBatch(
                [1, 2],
                async n => {
                    if (n === 1) throw new Error('flaky')
                    return true
                },
                false,
            ),
        ).resolves.toEqual([false, true])
    })

    it('rejects with the first failure when every read fails', async () => {
        const first = new Error('offline')

        await expect(
            settleBatch(
                [1, 2],
                async n => {
                    throw n === 1 ? first : new Error('also offline')
                },
                false,
            ),
        ).rejects.toBe(first)
    })

    it('resolves empty for no items', async () => {
        await expect(settleBatch([], async () => true, false)).resolves.toEqual(
            [],
        )
    })
})

describe('timeoutErrorOf', () => {
    it('names the error TimeoutError so the expected-error filter reads it as connectivity', () => {
        const error = timeoutErrorOf('portfolio history', 30_000)

        expect(error.name).toBe('TimeoutError')
        expect(error.message).toBe('portfolio history timed out after 30000ms')
        expect(isExpectedError(error)).toBe(true)
        expect(isTransientNetworkError(error)).toBe(true)
    })
})

describe('withDeadline', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('resolves with what run resolves, and stops its timer', async () => {
        const result = await withDeadline(async () => 'ok', 1000, 'op')

        expect(result).toBe('ok')
        expect(vi.getTimerCount()).toBe(0)
    })

    it('rejects with a TimeoutError and aborts the signal run was given once the deadline passes', async () => {
        let handed: AbortSignal | undefined
        const outcome = withDeadline(
            signal => {
                handed = signal
                return new Promise<never>((_, reject) =>
                    signal.addEventListener('abort', () =>
                        reject(new Error('aborted')),
                    ),
                )
            },
            500,
            'op',
        ).catch(error => error)

        await vi.advanceTimersByTimeAsync(499)
        expect(handed?.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect(handed?.aborted).toBe(true)
        expect(await outcome).toMatchObject({
            name: 'TimeoutError',
            message: 'op timed out after 500ms',
        })
    })

    it('aborts run when the outer signal aborts, and leaves run to say how it failed', async () => {
        const outer = new AbortController()
        const cancelled = new Error('cancelled')
        const outcome = withDeadline(
            signal =>
                new Promise<never>((_, reject) =>
                    signal.addEventListener('abort', () => reject(cancelled)),
                ),
            500,
            'op',
            outer.signal,
        ).catch(error => error)

        outer.abort()

        expect(await outcome).toBe(cancelled)
    })

    it('hands run an already-aborted signal when the outer one is aborted before the call', async () => {
        const outer = new AbortController()
        outer.abort()
        let wasAborted = false

        await withDeadline(
            async signal => {
                wasAborted = signal.aborted
            },
            500,
            'op',
            outer.signal,
        )

        expect(wasAborted).toBe(true)
    })
})

describe('isLockHeld', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('Given no Web Locks, when a holder in this realm runs, then it is held until that settles', async () => {
        vi.stubGlobal('navigator', {})
        let release: () => void = () => {}
        const holder = withLockIfFree(
            'seen',
            () => new Promise<void>(resolve => (release = resolve)),
        )
        expect(await isLockHeld('seen')).toBe(true)
        expect(await isLockHeld('other')).toBe(false)

        release()
        await holder
        expect(await isLockHeld('seen')).toBe(false)
    })

    it('Given Web Locks, when another page holds the name, then it is held', async () => {
        const query = async () => ({ held: [{ name: 'seen' }], pending: [] })
        vi.stubGlobal('navigator', { locks: { query } })
        expect(await isLockHeld('seen')).toBe(true)
        expect(await isLockHeld('other')).toBe(false)
    })
})

describe('withLockIfFree', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('Given no holder, when it is called, then fn runs and its value comes back', async () => {
        const fn = vi.fn(async () => 'done')

        expect(await withLockIfFree('lock-free', fn)).toBe('done')
        expect(fn).toHaveBeenCalledOnce()
    })

    it('Given no Web Locks and a holder in this realm, when it is called again, then fn is skipped, and it runs again once the holder settles or throws', async () => {
        vi.stubGlobal('navigator', {})
        let release: () => void = () => {}
        const holder = withLockIfFree(
            'lock',
            () => new Promise<void>(resolve => (release = resolve)),
        )
        const skipped = vi.fn(async () => 'second')

        expect(await withLockIfFree('lock', skipped)).toBeUndefined()
        expect(skipped).not.toHaveBeenCalled()

        release()
        await holder
        expect(await withLockIfFree('lock', async () => 'after')).toBe('after')
        await expect(
            withLockIfFree('lock', async () => {
                throw new Error('boom')
            }),
        ).rejects.toThrow('boom')
        expect(await withLockIfFree('lock', async () => 'again')).toBe('again')
    })

    it('Given Web Locks, when it is called, then it asks for the name without waiting and skips fn when the manager grants none', async () => {
        const request = vi.fn(
            async (
                _name: string,
                _options: unknown,
                callback: (lock: unknown) => Promise<unknown>,
            ) => callback(null),
        )
        vi.stubGlobal('navigator', { locks: { request } })
        const fn = vi.fn(async () => 'ran')

        expect(await withLockIfFree('lock-web', fn)).toBeUndefined()

        expect(request).toHaveBeenCalledWith(
            'lock-web',
            { ifAvailable: true },
            expect.any(Function),
        )
        expect(fn).not.toHaveBeenCalled()
    })

    it('Given Web Locks that grant the lock, when it is called, then fn runs and its value comes back', async () => {
        vi.stubGlobal('navigator', {
            locks: {
                request: async (
                    _name: string,
                    _options: unknown,
                    callback: (lock: unknown) => Promise<unknown>,
                ) => callback({ name: 'lock-web' }),
            },
        })

        expect(await withLockIfFree('lock-web', async () => 7)).toBe(7)
    })
})

describe('withLock', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    // Grants one exclusive request per name at a time, as the browser does.
    const webLocks = () => {
        const tails = new Map<string, Promise<unknown>>()
        return {
            request: (name: string, callback: () => Promise<unknown>) => {
                const turn = (tails.get(name) ?? Promise.resolve()).then(
                    callback,
                    callback,
                )
                tails.set(name, turn)
                return turn
            },
        }
    }

    describe.each([
        ['Web Locks', () => ({ locks: webLocks() })],
        ['no Web Locks', () => ({})],
    ])('with %s', (_label, createNavigator) => {
        beforeEach(() => {
            vi.stubGlobal('navigator', createNavigator())
        })

        it('runs calls for one name one after the other, in call order', async () => {
            const order: string[] = []
            let release: () => void = () => {}
            const first = withLock('lock', async () => {
                order.push('first starts')
                await new Promise<void>(resolve => (release = resolve))
                order.push('first ends')
                return 1
            })
            const second = withLock('lock', async () => {
                order.push('second')
                return 2
            })
            const third = withLock('lock', async () => {
                order.push('third')
                return 3
            })
            await new Promise(resolve => setTimeout(resolve, 0))
            expect(order).toEqual(['first starts'])

            release()

            expect(await Promise.all([first, second, third])).toEqual([1, 2, 3])
            expect(order).toEqual([
                'first starts',
                'first ends',
                'second',
                'third',
            ])
        })

        it('does not hold up another name', async () => {
            let release: () => void = () => {}
            const holder = withLock(
                'lock',
                () => new Promise<void>(resolve => (release = resolve)),
            )

            expect(await withLock('other', async () => 'ran')).toBe('ran')

            release()
            await holder
        })

        it('frees the lock when a holder rejects', async () => {
            const failed = withLock('lock', async () => {
                throw new Error('boom')
            })
            const next = withLock('lock', async () => 'next')

            await expect(failed).rejects.toThrow('boom')
            expect(await next).toBe('next')
        })
    })
})
