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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    areRegistrationsPaused,
    guardAgainstPause,
    RegistrationsPausedError,
    resetRegistrationQueuesForTests,
    runInRegistrationQueue,
    whenRegistrationSettles,
    withRegistrationsPaused,
} from '../registrationQueue'

const deferred = <T = void>() => {
    let resolve: (value: T) => void = () => undefined
    const promise = new Promise<T>(settle => {
        resolve = settle
    })
    return { promise, resolve }
}

beforeEach(() => resetRegistrationQueuesForTests())

describe('runInRegistrationQueue', () => {
    it('runs the tasks of one deployment in order and hands each its own result', async () => {
        const gate = deferred()
        const ran: string[] = []

        const first = runInRegistrationQueue('live', async () => {
            await gate.promise
            ran.push('first')
            return 1
        })
        const second = runInRegistrationQueue('live', async () => {
            ran.push('second')
            return 'two'
        })
        const other = runInRegistrationQueue('developer', async () => {
            ran.push('developer')
        })
        await other
        gate.resolve()

        expect(await first).toBe(1)
        expect(await second).toBe('two')
        expect(ran).toEqual(['developer', 'first', 'second'])
    })

    it('goes on after a task that fails', async () => {
        const failed = runInRegistrationQueue('live', async () => {
            throw new Error('boom')
        })
        const next = runInRegistrationQueue('live', async () => 'ran')

        await expect(failed).rejects.toThrow('boom')
        expect(await next).toBe('ran')
    })
})

describe('withRegistrationsPaused', () => {
    it('holds the pause until the last holder is done, also when one throws', async () => {
        const gate = deferred()

        const outer = withRegistrationsPaused(() => gate.promise)
        await expect(
            withRegistrationsPaused(async () => {
                throw new Error('wipe failed')
            }),
        ).rejects.toThrow('wipe failed')

        expect(areRegistrationsPaused()).toBe(true)
        gate.resolve()
        await outer
        expect(areRegistrationsPaused()).toBe(false)
        expect(await runInRegistrationQueue('live', async () => 'ran')).toBe(
            'ran',
        )
    })

    it('refuses a new task at once, even behind one that hangs', async () => {
        const hanging = deferred()
        const task = vi.fn(async () => undefined)
        const running = runInRegistrationQueue('live', () => hanging.promise)

        await withRegistrationsPaused(async () => {
            await expect(
                runInRegistrationQueue('live', task),
            ).rejects.toBeInstanceOf(RegistrationsPausedError)
        })
        hanging.resolve()
        await running

        expect(task).not.toHaveBeenCalled()
    })

    it('drops a waiting task whose turn comes only after the pause', async () => {
        const hanging = deferred()
        const task = vi.fn(async () => undefined)
        const running = runInRegistrationQueue('live', () => hanging.promise)
        const waiting = runInRegistrationQueue('live', task)

        await withRegistrationsPaused(async () => undefined)
        hanging.resolve()
        await running

        await expect(waiting).rejects.toBeInstanceOf(RegistrationsPausedError)
        expect(task).not.toHaveBeenCalled()
    })

    it('stops guarded work that a pause overlapped, during it and after it', async () => {
        const assertNotPaused = guardAgainstPause()
        expect(assertNotPaused).not.toThrow()

        await withRegistrationsPaused(async () => {
            expect(guardAgainstPause).toThrow(RegistrationsPausedError)
            expect(assertNotPaused).toThrow(RegistrationsPausedError)
        })

        expect(assertNotPaused).toThrow(RegistrationsPausedError)
        expect(guardAgainstPause).not.toThrow()
    })
})

describe('whenRegistrationSettles', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('resolves at once when nothing is registering', async () => {
        await expect(
            whenRegistrationSettles('live', 5000),
        ).resolves.toBeUndefined()
        expect(vi.getTimerCount()).toBe(0)
    })

    it('waits for the running task, also one that fails', async () => {
        const gate = deferred()
        const settled = vi.fn()
        const running = runInRegistrationQueue('live', async () => {
            await gate.promise
            throw new Error('boom')
        })
        const wait = whenRegistrationSettles('live', 5000).then(settled)

        await vi.advanceTimersByTimeAsync(1000)
        expect(settled).not.toHaveBeenCalled()
        gate.resolve()
        await expect(running).rejects.toThrow('boom')
        await wait

        expect(vi.getTimerCount()).toBe(0)
    })

    it('gives up after the timeout', async () => {
        const settled = vi.fn()
        void runInRegistrationQueue('live', () => new Promise(() => undefined))
        void whenRegistrationSettles('live', 5000).then(settled)

        await vi.advanceTimersByTimeAsync(4999)
        expect(settled).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)

        expect(settled).toHaveBeenCalledOnce()
    })
})
