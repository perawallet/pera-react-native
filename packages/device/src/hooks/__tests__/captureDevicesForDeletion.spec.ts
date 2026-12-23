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
import { logger, PeraNetworkError } from '@perawallet/wallet-core-shared'
import { captureDevicesForDeletion } from '../captureDevicesForDeletion'
import { deleteDevice } from '../endpoints'
import {
    resetRegistrationQueuesForTests,
    runInRegistrationQueue,
    withRegistrationsPaused,
} from '../../registrations/registrationQueue'
import { readDeviceSecretHeader } from '../../secret'
import { useDeviceStore } from '../../store'

vi.mock('../endpoints', () => ({ deleteDevice: vi.fn() }))

vi.mock('../../secret', async importOriginal => ({
    ...(await importOriginal<typeof import('../../secret')>()),
    readDeviceSecretHeader: vi.fn(),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: () => null,
            setItem: () => undefined,
            removeItem: () => undefined,
        },
    }),
}))

const SECRETS = { live: 'a1'.repeat(32), developer: 'b2'.repeat(32) }

const never = () => new Promise<never>(() => undefined)

const mismatch = () =>
    new PeraNetworkError('client', {
        status: 422,
        backendCode: 'device_secret_mismatch',
    })

const sentTo = (deployment: string) =>
    vi.mocked(deleteDevice).mock.calls.filter(([each]) => each === deployment)

describe('captureDevicesForDeletion', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
        vi.spyOn(logger, 'error').mockImplementation(() => undefined)
        resetRegistrationQueuesForTests()
        useDeviceStore.getState().resetState()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        useDeviceStore.getState().setDeviceID('developer', 'DEV-ID')
        vi.mocked(deleteDevice).mockReset().mockResolvedValue(undefined)
        vi.mocked(readDeviceSecretHeader)
            .mockReset()
            .mockImplementation(async deployment => SECRETS[deployment])
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it('sends nothing on capture, then deletes each device with the secret read before', async () => {
        const deleteDevices = await captureDevicesForDeletion()
        expect(deleteDevice).not.toHaveBeenCalled()
        vi.mocked(readDeviceSecretHeader).mockResolvedValue(null)

        await deleteDevices()

        expect(sentTo('live')).toEqual([
            ['live', { id: 'LIVE-ID' }, SECRETS.live],
        ])
        expect(sentTo('developer')).toEqual([
            ['developer', { id: 'DEV-ID' }, SECRETS.developer],
        ])
        expect(readDeviceSecretHeader).toHaveBeenCalledTimes(2)
    })

    it('deletes without a secret where there is none, and skips a deployment without a device', async () => {
        vi.mocked(readDeviceSecretHeader).mockResolvedValue(null)
        useDeviceStore.getState().setDeviceID('developer', null)

        await (
            await captureDevicesForDeletion()
        )()

        expect(vi.mocked(deleteDevice).mock.calls).toEqual([
            ['live', { id: 'LIVE-ID' }, null],
        ])
        expect(logger.warn).not.toHaveBeenCalled()
    })

    it.each([
        ['cannot be read', () => Promise.reject(new Error('locked'))],
        ['does not answer within a second', never],
    ])(
        'deletes without the secret of a deployment when it %s',
        async (_name, read) => {
            vi.mocked(readDeviceSecretHeader).mockImplementation(
                async deployment =>
                    deployment === 'live' ? read() : SECRETS.developer,
            )

            const captured = captureDevicesForDeletion()
            await vi.advanceTimersByTimeAsync(1000)
            await (
                await captured
            )()

            expect(sentTo('live')).toEqual([['live', { id: 'LIVE-ID' }, null]])
            expect(sentTo('developer')).toEqual([
                ['developer', { id: 'DEV-ID' }, SECRETS.developer],
            ])
            expect(logger.warn).toHaveBeenCalledTimes(1)
        },
    )

    it('still sends a secret that is read just within the second', async () => {
        vi.mocked(readDeviceSecretHeader).mockImplementation(
            deployment =>
                new Promise(resolve =>
                    setTimeout(() => resolve(SECRETS[deployment]), 999),
                ),
        )

        const captured = captureDevicesForDeletion()
        await vi.advanceTimersByTimeAsync(999)
        await (
            await captured
        )()

        expect(sentTo('live')).toEqual([
            ['live', { id: 'LIVE-ID' }, SECRETS.live],
        ])
        expect(logger.warn).not.toHaveBeenCalled()
    })

    it.each(['live', 'developer'] as const)(
        'still deletes the other device when the %s one fails, and logs the failure without a secret',
        async failing => {
            vi.mocked(deleteDevice).mockImplementation(async deployment => {
                if (deployment === failing) throw new Error('offline')
            })

            await (
                await captureDevicesForDeletion()
            )()

            expect(sentTo('live')).toHaveLength(1)
            expect(sentTo('developer')).toHaveLength(1)
            expect(vi.mocked(logger.error).mock.calls).toEqual([
                [
                    'Failed to delete the device',
                    { deployment: failing, error: expect.any(Error) },
                ],
            ])
            const logged = JSON.stringify(vi.mocked(logger.error).mock.calls)
            expect(logged).not.toContain(SECRETS[failing])
        },
    )

    it('tries once more without the secret when the server holds another one', async () => {
        vi.mocked(deleteDevice).mockImplementation(
            async (deployment, _, own) => {
                if (deployment === 'live' && own !== null) throw mismatch()
            },
        )

        await (
            await captureDevicesForDeletion()
        )()

        expect(sentTo('live')).toEqual([
            ['live', { id: 'LIVE-ID' }, SECRETS.live],
            ['live', { id: 'LIVE-ID' }, null],
        ])
        expect(sentTo('developer')).toHaveLength(1)
        expect(logger.error).not.toHaveBeenCalled()
    })

    it('gives up after that second try, and never makes one when no secret was sent', async () => {
        vi.mocked(readDeviceSecretHeader).mockImplementation(async deployment =>
            deployment === 'live' ? SECRETS.live : null,
        )
        vi.mocked(deleteDevice).mockImplementation(async () => {
            throw mismatch()
        })

        await (
            await captureDevicesForDeletion()
        )()

        expect(sentTo('live')).toHaveLength(2)
        expect(sentTo('developer')).toHaveLength(1)
        expect(logger.error).toHaveBeenCalledTimes(2)
    })

    it('waits at most five seconds for a delete', async () => {
        vi.mocked(deleteDevice).mockImplementation(never)
        const settled = vi.fn()

        const deleted = (await captureDevicesForDeletion())().then(settled)
        await vi.advanceTimersByTimeAsync(4999)
        expect(settled).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        await deleted

        expect(deleteDevice).toHaveBeenCalledTimes(2)
        expect(logger.error).toHaveBeenCalledTimes(2)
    })

    it('deletes the device a registration still on its way comes back with', async () => {
        useDeviceStore.getState().setDeviceID('live', null)
        let answer = () => {}
        const registering = runInRegistrationQueue('live', async () => {
            await new Promise<void>(resolve => {
                answer = resolve
            })
            useDeviceStore.getState().setDeviceID('live', 'JUST-MADE')
        })

        await withRegistrationsPaused(async () => {
            const deleted = (await captureDevicesForDeletion())()
            await vi.advanceTimersByTimeAsync(1000)
            expect(deleteDevice).not.toHaveBeenCalled()
            answer()
            await deleted
        })
        await registering

        expect(sentTo('live')).toEqual([
            ['live', { id: 'JUST-MADE' }, SECRETS.live],
        ])
    })

    it('waits at most five seconds for registrations, on both deployments together', async () => {
        void runInRegistrationQueue('live', never)
        void runInRegistrationQueue('developer', never)

        await withRegistrationsPaused(async () => {
            const deleted = (await captureDevicesForDeletion())()
            await vi.advanceTimersByTimeAsync(4999)
            expect(deleteDevice).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)
            await deleted
        })

        expect(deleteDevice).toHaveBeenCalledTimes(2)
    })
})
