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

import { vi } from 'vitest'
import type { PushNotificationInitResult } from '@perawallet/wallet-extension-platform'

const {
    mockInitializeNotifications,
    mockInitializeRemoteConfig,
    mockReportAnrExits,
} = vi.hoisted(() => ({
    mockInitializeNotifications:
        vi.fn<() => Promise<PushNotificationInitResult>>(),
    mockInitializeRemoteConfig: vi.fn<() => Promise<void>>(),
    mockReportAnrExits: vi.fn<() => Promise<void>>(),
}))

vi.mock('../services/anr-exits', () => ({
    reportAnrExits: mockReportAnrExits,
}))

// Stub the platform-service singletons so initialize() exercises only the
// push-notification resilience wrapper. The resilient allSettled trio just
// needs to settle.
vi.mock('../resources', () => ({
    platformServices: {
        crashReporting: {
            initializeCrashReporting: vi.fn(),
        },
        remoteConfig: {
            initializeRemoteConfig: mockInitializeRemoteConfig,
        },
        analytics: {
            initializeAnalytics: vi.fn(),
        },
        pushNotification: {
            initializeNotifications: mockInitializeNotifications,
        },
    },
}))

// Keep the real withTimeout (initialize depends on it) but silence the
// expected degradation warn.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...actual,
        logger: {
            ...actual.logger,
            warn: vi.fn(),
        },
    }
})

import { WithReactNativePlatformExtension } from '../extension'

describe('WithReactNativePlatformExtension', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockInitializeRemoteConfig.mockResolvedValue(undefined)
    })

    describe('initialize', () => {
        it('resolves with token undefined within budget when initializeNotifications never resolves', async () => {
            vi.useFakeTimers()
            try {
                mockInitializeNotifications.mockReturnValue(
                    new Promise<PushNotificationInitResult>(() => {}),
                )

                const extension = WithReactNativePlatformExtension({})
                // initialize no longer waits on push registration, so it
                // resolves before the budget elapses; the budget now bounds the
                // notifications promise it handed back.
                const { notifications } = await extension.initialize()
                await vi.advanceTimersByTimeAsync(8000)
                const result = await notifications

                expect(result.token).toBeUndefined()
                expect(typeof result.unsubscribe).toBe('function')
            } finally {
                mockInitializeNotifications.mockReset()
                vi.useRealTimers()
            }
        })

        it('resolves within budget when the remote config fetch never settles', async () => {
            vi.useFakeTimers()
            try {
                mockInitializeRemoteConfig.mockReturnValue(
                    new Promise(() => {}),
                )
                mockInitializeNotifications.mockResolvedValue({
                    token: 'abc',
                    unsubscribe: vi.fn(),
                })

                const extension = WithReactNativePlatformExtension({})
                const initialized = vi.fn()
                void extension.initialize().then(initialized)

                await vi.advanceTimersByTimeAsync(4999)
                expect(initialized).not.toHaveBeenCalled()

                await vi.advanceTimersByTimeAsync(1)
                expect(initialized).toHaveBeenCalledTimes(1)
            } finally {
                mockInitializeNotifications.mockReset()
                vi.useRealTimers()
            }
        })

        it('does not wait for the ANR report', async () => {
            mockReportAnrExits.mockReturnValueOnce(new Promise(() => {}))
            mockInitializeNotifications.mockResolvedValueOnce({
                token: 'abc',
                unsubscribe: vi.fn(),
            })

            await WithReactNativePlatformExtension({}).initialize()

            expect(mockReportAnrExits).toHaveBeenCalledTimes(1)
        })

        it('resolves with token undefined when initializeNotifications rejects', async () => {
            mockInitializeNotifications.mockRejectedValueOnce(
                new Error('notifications init failed'),
            )

            const extension = WithReactNativePlatformExtension({})
            const { notifications } = await extension.initialize()
            const result = await notifications

            expect(result.token).toBeUndefined()
            expect(typeof result.unsubscribe).toBe('function')
        })

        it('returns the token from a successful initializeNotifications (no regression)', async () => {
            const unsubscribe = vi.fn()
            mockInitializeNotifications.mockResolvedValueOnce({
                token: 'abc',
                unsubscribe,
            })

            const extension = WithReactNativePlatformExtension({})
            const { notifications } = await extension.initialize()
            const result = await notifications

            expect(result.token).toBe('abc')
            expect(result.unsubscribe).toBe(unsubscribe)
        })
    })
})
