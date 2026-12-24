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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
    CrashReportingService,
    KeyValueStorageService,
} from '@perawallet/wallet-extension-platform'
import { reportAnrExits } from '../anr-exits'

const nativeMock = vi.hoisted(() => ({
    current: null as { anrExitsSinceUpdate: () => Promise<unknown> } | null,
}))

vi.mock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'PeraAnrExits' ? nativeMock.current : null,
}))

const NO_FOCUSED_WINDOW =
    'user request after error: Input dispatching timed out (com.algorand.android/com.algorand.android.MainActivity does not have a focused window)'

describe('reportAnrExits', () => {
    const recordNonFatalError =
        vi.fn<CrashReportingService['recordNonFatalError']>()
    let stored: Map<string, string>

    const report = () =>
        reportAnrExits({ recordNonFatalError }, {
            getItem: key => stored.get(key) ?? null,
            setItem: (key, value) => {
                stored.set(key, value)
            },
        } satisfies Pick<KeyValueStorageService, 'getItem' | 'setItem'>)

    const givenExits = (
        ...exits: { timestamp: number; description: string | null }[]
    ) => {
        nativeMock.current = { anrExitsSinceUpdate: async () => exits }
    }

    const reportedKeys = () =>
        recordNonFatalError.mock.calls.map(([, groupingKey]) => groupingKey)

    beforeEach(() => {
        vi.clearAllMocks()
        stored = new Map()
        nativeMock.current = null
    })

    it.each([
        [NO_FOCUSED_WINDOW, 'no-focused-window'],
        [
            'Input dispatching timed out (Waiting because no window has focus but there is a focused application)',
            'no-focused-window',
        ],
        [
            'Input dispatching timed out (a.b/a.b.MainActivity (server) is not responding. Waited 5001ms for MotionEvent)',
            'input-dispatching',
        ],
        [
            'bg anr: Broadcast of Intent { act=android.intent.action.VIEW }',
            'broadcast',
        ],
        ['executing service a.b/.HeadlessService', 'service'],
        [
            'Context.startForegroundService() did not then call Service.startForeground()',
            'service',
        ],
        ['something new', 'other'],
        [null, 'other'],
    ])('reports %j as %s', async (description, type) => {
        givenExits({ timestamp: 10, description })

        await report()

        expect(reportedKeys()).toEqual([`ANR exit: ${type}`])
    })

    it("sends only the type, never the system's own text", async () => {
        givenExits({
            timestamp: 10,
            description: 'Broadcast of Intent { dat=perawallet://ADDRESS }',
        })

        await report()

        const [error] = recordNonFatalError.mock.calls[0] ?? []
        expect((error as Error).message).toBe('ANR exit: broadcast')
    })

    it('reports each exit once across launches', async () => {
        givenExits({ timestamp: 10, description: NO_FOCUSED_WINDOW })
        await report()
        await report()
        givenExits(
            { timestamp: 20, description: 'executing service a.b/.S' },
            { timestamp: 10, description: NO_FOCUSED_WINDOW },
        )

        await report()

        expect(reportedKeys()).toEqual([
            'ANR exit: no-focused-window',
            'ANR exit: service',
        ])
    })

    it('does nothing where the module is absent', async () => {
        await report()

        expect(recordNonFatalError).not.toHaveBeenCalled()
    })

    it('never rejects when the native call fails', async () => {
        nativeMock.current = {
            anrExitsSinceUpdate: () => Promise.reject(new Error('binder')),
        }

        await expect(report()).resolves.toBeUndefined()
        expect(recordNonFatalError).not.toHaveBeenCalled()
    })
})
