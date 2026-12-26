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

// @vitest-environment jsdom
import {
    act,
    cleanup,
    renderHook,
    type RenderHookResult,
} from '@testing-library/react'
import { focusManager, onlineManager } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import {
    deviceIdForDeployment,
    useDeviceStore,
    withRegistrationsPaused,
    type DeviceAccountRegistration,
} from '@perawallet/wallet-core-device'
import { logger } from '@perawallet/wallet-core-shared'
import type { SyncResult } from '../syncDeviceProofs'
import {
    clearProofSetbacksForTests,
    useDeviceProofSync,
} from '../useDeviceProofSync'
import { keystore, resetKeystore, setRemoteFlag } from './fakeProvider'

vi.mock('@perawallet/wallet-extension-provider', async () =>
    (await import('./fakeProvider')).createProviderMock(),
)

// Its own spec covers a run; this one covers when a run starts and what follows.
const sync = vi.hoisted(() => vi.fn())
vi.mock('../syncDeviceProofs', () => ({ syncDeviceProofs: sync }))

const COMPLETE: SyncResult = {
    outcome: 'complete',
    provenCount: 0,
    mustReplaceDevice: false,
}
const INCOMPLETE: SyncResult = { ...COMPLETE, outcome: 'incomplete' }
const MUST_REPLACE: SyncResult = {
    ...COMPLETE,
    outcome: 'secretRefused',
    mustReplaceDevice: true,
}
const MINUTE = 60_000

const account = (address: string): DeviceAccountRegistration => ({
    chainId: 'algorand',
    address,
    accountType: 'algo25',
    rank: 2,
    receiveNotifications: true,
})

const state = () => useDeviceStore.getState()
const liveId = () => deviceIdForDeployment(state(), 'live')
const requests = () => state().registrationRequests
const change = (update: () => void) =>
    act(async () => {
        update()
        await vi.advanceTimersByTimeAsync(0)
    })
const pass = (ms: number) =>
    act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
    })
const accept = (...addresses: string[]) =>
    state().setRegisteredAccounts('live', addresses.map(account))
const markDue = (deployment: WalletMode = 'live', id = 'DEV-1') => {
    state().markDeviceSecretMade(deployment)
    state().markDeviceSecretHeld(deployment, id)
}
const goTo = (deployment: WalletMode) =>
    useNetworkStore.setState({ mode: deployment })

const gate = { isOpen: true, listeners: new Set<() => void>() }
const proofGate = {
    isOpen: () => gate.isOpen,
    subscribe: (listener: () => void) => {
        gate.listeners.add(listener)
        return () => gate.listeners.delete(listener)
    },
}
const setGateOpen = (isOpen: boolean) =>
    change(() => {
        gate.isOpen = isOpen
        gate.listeners.forEach(listener => listener())
    })

/** A run that ends when the test says so. */
const holdRun = () => {
    let end: (result: SyncResult) => void = () => undefined
    sync.mockImplementationOnce(
        () =>
            new Promise<SyncResult>(resolve => {
                end = resolve
            }),
    )
    return (result: SyncResult) => end(result)
}

describe('useDeviceProofSync', () => {
    const onProven = vi.fn()
    let hook: RenderHookResult<void, { isActive: boolean }>
    const mount = async (isActive = true) => {
        hook = renderHook(
            props =>
                useDeviceProofSync({ ...props, gate: proofGate, onProven }),
            {
                initialProps: { isActive },
            },
        )
        await pass(0)
    }
    const setActive = (isActive: boolean) =>
        change(() => hook.rerender({ isActive }))

    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
        sync.mockReset().mockResolvedValue(COMPLETE)
        onProven.mockReset()
        resetKeystore()
        clearProofSetbacksForTests()
        gate.isOpen = true
        useNetworkStore.getState().resetState()
        state().resetState()
        state().setDeviceID('live', 'DEV-1')
        accept('A')
        onlineManager.setOnline(true)
        focusManager.setFocused(true)
    })

    afterEach(() => {
        cleanup()
        focusManager.setFocused(undefined)
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    describe('runs', () => {
        it('after the unlock, not before, and once for each', async () => {
            await mount(false)
            await pass(20 * MINUTE)
            expect(sync).not.toHaveBeenCalled()

            await setActive(true)
            expect(sync).toHaveBeenCalledExactlyOnceWith(
                'live',
                expect.any(Function),
            )
            await pass(20 * MINUTE)
            expect(sync).toHaveBeenCalledOnce()

            await setActive(false)
            await setActive(true)
            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('once when the hook is mounted again after an unlock', async () => {
            await mount()
            hook.unmount()
            sync.mockClear()

            await mount(false)
            await setActive(true)

            expect(sync).toHaveBeenCalledOnce()
        })

        it('once the first registration has ended, not beside it', async () => {
            useDeviceStore.setState({ registeredAccounts: {} })
            await mount()
            expect(sync).not.toHaveBeenCalled()

            await change(() => accept('A'))
            expect(sync).toHaveBeenCalledOnce()
        })

        it('once for a device that was just created', async () => {
            state().resetState()
            await mount()
            expect(sync).not.toHaveBeenCalled()

            await change(() => {
                state().setDeviceID('live', 'DEV-1')
                accept('A')
            })
            expect(sync).toHaveBeenCalledOnce()
        })

        it('when the device id changes', async () => {
            await mount()
            await change(() => state().setDeviceID('live', 'DEV-2'))

            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('when the server accepts another account list, not for the same one', async () => {
            await mount()
            await change(() => accept('A'))
            await change(() =>
                state().setRegisteredAccounts('live', [
                    { ...account('A'), receiveNotifications: false },
                ]),
            )
            expect(sync).toHaveBeenCalledOnce()

            await change(() => accept('A', 'B'))
            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('when the flag turns on, and never while it is off', async () => {
            keystore.remoteFlag = false
            await mount()
            await change(() => accept('A', 'B'))
            await change(() => state().setRegistrationPending('live', true))
            expect(sync).not.toHaveBeenCalled()

            await change(() => setRemoteFlag(true))
            expect(sync).toHaveBeenCalledOnce()
        })

        it('with the flag off for a deployment that has a secret', async () => {
            keystore.remoteFlag = false
            state().markDeviceSecretMade('live')
            await mount()

            expect(sync).toHaveBeenCalledOnce()
        })

        it('for the other deployment after a switch', async () => {
            state().setDeviceID('developer', 'TEST-1')
            state().setRegisteredAccounts('developer', [account('A')])
            await mount()
            await change(() => goTo('developer'))

            expect(sync.mock.calls.map(([deployment]) => deployment)).toEqual([
                'live',
                'developer',
            ])
        })

        it('once when the server refuses the secret', async () => {
            await mount()
            await change(() => {
                state().markDeviceSecretRefused('live', 'DEV-1')
            })
            await change(() => state().setRegistrationPending('live', true))

            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('when a registration was not sent for want of its secret', async () => {
            await mount()
            await change(() => state().setRegistrationPending('live', true))

            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('once more, never twice at a time, when asked during a run', async () => {
            const end = holdRun()
            await mount()
            await change(() => accept('A', 'B'))
            await change(() => accept('A', 'B', 'C'))
            expect(sync).toHaveBeenCalledOnce()

            await change(() => end(COMPLETE))
            expect(sync).toHaveBeenCalledTimes(2)
        })
    })

    it('starts nothing while the gate is closed, and tells a run that it closed', async () => {
        const end = holdRun()
        await mount()
        const mayRun = sync.mock.lastCall![1]
        expect(mayRun()).toBe(true)

        await setGateOpen(false)
        expect(mayRun()).toBe(false)
        await change(() => end(INCOMPLETE))
        await change(() => focusManager.setFocused(false))
        await change(() => focusManager.setFocused(true))
        await pass(MINUTE)
        expect(sync).toHaveBeenCalledOnce()

        await setGateOpen(true)
        expect(sync).toHaveBeenCalledTimes(2)
        await setGateOpen(false)
        await setGateOpen(true)
        expect(sync).toHaveBeenCalledTimes(2)
    })

    describe('an incomplete run', () => {
        beforeEach(() => {
            sync.mockResolvedValue(INCOMPLETE)
        })

        it('is repeated after 30 s, 2 min, then every 10 min', async () => {
            await mount()
            for (const [index, delay] of [
                0.5 * MINUTE,
                2 * MINUTE,
                10 * MINUTE,
                10 * MINUTE,
            ].entries()) {
                await pass(delay - 1)
                expect(sync).toHaveBeenCalledTimes(index + 1)
                await pass(1)
                expect(sync).toHaveBeenCalledTimes(index + 2)
            }
        })

        it('is repeated at most 8 times in an hour', async () => {
            await mount()
            await pass(60 * MINUTE)

            expect(sync).toHaveBeenCalledTimes(8)
        })

        it.each([
            [
                'reconnect',
                () => onlineManager.setOnline(false),
                () => onlineManager.setOnline(true),
            ],
            [
                'return to the app',
                () => focusManager.setFocused(false),
                () => focusManager.setFocused(true),
            ],
        ])('is repeated on %s, and waits for it', async (_, leave, back) => {
            await mount()
            await change(leave)
            await pass(60 * MINUTE)
            expect(sync).toHaveBeenCalledOnce()

            await change(back)
            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('is not repeated once the wallet is locked or the screen is gone', async () => {
            await mount()
            await setActive(false)
            await pass(60 * MINUTE)
            await setActive(true)
            hook.unmount()
            await pass(60 * MINUTE)

            expect(sync).toHaveBeenCalledTimes(2)
        })

        it('never marks the registration as pending', async () => {
            await mount()
            await pass(60 * MINUTE)

            expect(state().pendingRegistrationDeployments).toEqual([])
            expect(requests()).toBe(0)
        })
    })

    it.each(['complete', 'skipped'] as const)(
        'does not repeat a run that ended as %s',
        async outcome => {
            sync.mockResolvedValue({ ...COMPLETE, outcome })
            await mount()
            await pass(60 * MINUTE)
            await change(() => focusManager.setFocused(false))
            await change(() => focusManager.setFocused(true))

            expect(sync).toHaveBeenCalledOnce()
        },
    )

    it('runs on return to the app while a registration is pending', async () => {
        state().setRegistrationPending('live', true)
        await mount()
        await change(() => focusManager.setFocused(false))
        await change(() => focusManager.setFocused(true))

        expect(sync).toHaveBeenCalledTimes(2)
    })

    describe('a secret that the server holds now', () => {
        it('asks for one registration, before the run has ended', async () => {
            const end = holdRun()
            await mount()
            await change(() => markDue())
            expect(requests()).toBe(1)

            await change(() => end({ ...COMPLETE, provenCount: 1 }))
            await pass(60 * MINUTE)
            expect(requests()).toBe(1)
        })

        it('asks for it also while locked, as after a joint request', async () => {
            await mount(false)
            await change(() => markDue())

            expect(requests()).toBe(1)
        })

        it('asks for it when another window stored it', async () => {
            await mount()
            await change(() =>
                useDeviceStore.setState({
                    secretRegistration: { live: 'due' },
                }),
            )

            expect(requests()).toBe(1)
        })

        it('leaves one that is due at launch to the registration of the launch', async () => {
            markDue()
            await mount()
            expect(requests()).toBe(0)

            await change(() => state().markRegistrationAccepted('live', true))
            expect(onProven).toHaveBeenCalledOnce()
        })

        it.each([
            [
                'refused',
                async () => state().markDeviceSecretRefused('live', 'DEV-1'),
            ],
            [
                'answered with a new device',
                async (round: number) =>
                    state().setDeviceID('live', `NEW-${round}`),
            ],
            [
                'answered with a new device after it was settled',
                async (round: number) => {
                    state().markRegistrationAccepted('live', true)
                    state().setDeviceID('live', `NEW-${round}`)
                },
            ],
        ])(
            'is proven at once the first time that registration is %s, then with the usual delays',
            async (_, answer) => {
                sync.mockImplementation(async () => {
                    markDue('live', liveId() ?? '')
                    return { ...COMPLETE, provenCount: 1 }
                })
                await mount()
                await change(() => void answer(0))
                expect(sync).toHaveBeenCalledTimes(2)

                for (const [index, delay] of [
                    0.5 * MINUTE,
                    2 * MINUTE,
                    10 * MINUTE,
                    10 * MINUTE,
                ].entries()) {
                    await change(() => void answer(index + 1))
                    await pass(delay - 1)
                    expect(sync).toHaveBeenCalledTimes(index + 2)
                    await pass(1)
                    expect(sync).toHaveBeenCalledTimes(index + 3)
                }
            },
        )

        it('keeps those delays over a lock, and lets a return run at once', async () => {
            await mount()
            await change(() => state().markDeviceSecretRefused('live', 'DEV-1'))
            await setActive(false)
            await setActive(true)
            sync.mockClear()
            await change(() => state().setDeviceID('live', 'NEW-1'))
            expect(sync).not.toHaveBeenCalled()

            await change(() => focusManager.setFocused(false))
            await change(() => focusManager.setFocused(true))
            expect(sync).toHaveBeenCalledOnce()
        })

        it('is proven again at once when it was due since before the launch', async () => {
            markDue()
            useDeviceStore.setState({ registeredAccounts: {} })
            await mount()
            await change(() => state().markDeviceSecretRefused('live', 'DEV-1'))

            expect(sync).toHaveBeenCalledOnce()
        })
    })

    describe('the lists', () => {
        it.each(['complete', 'incomplete'] as const)(
            'are read again after a proof in a run that ended as %s',
            async outcome => {
                sync.mockResolvedValueOnce({
                    ...COMPLETE,
                    outcome,
                    provenCount: 1,
                })
                await mount()

                expect(onProven).toHaveBeenCalledOnce()
            },
        )

        it('are read again for a second account, with no registration of its own', async () => {
            await mount()
            expect(onProven).not.toHaveBeenCalled()

            sync.mockResolvedValueOnce({ ...COMPLETE, provenCount: 1 })
            await change(() => accept('A', 'B'))

            expect(onProven).toHaveBeenCalledOnce()
            expect(requests()).toBe(0)
        })

        it('are read again once the due registration is accepted', async () => {
            await mount()
            await change(() => markDue())
            expect(onProven).not.toHaveBeenCalled()

            await change(() => state().markRegistrationAccepted('live', true))
            expect(onProven).toHaveBeenCalledOnce()
        })
    })

    describe('a device that must be replaced', () => {
        const register = (id: string) =>
            change(() => {
                state().setDeviceID('live', id)
                accept('A')
            })

        it('is replaced with one registration and one more run', async () => {
            sync.mockResolvedValueOnce(MUST_REPLACE)
            await mount()

            expect(liveId()).toBeNull()
            expect(requests()).toBe(1)
            await register('DEV-2')
            await pass(60 * MINUTE)

            expect(sync).toHaveBeenCalledTimes(2)
            expect(liveId()).toBe('DEV-2')
            expect(requests()).toBe(1)
        })

        it('is replaced only once a day, also after another unlock', async () => {
            sync.mockResolvedValue(MUST_REPLACE)
            await mount()
            await register('DEV-2')
            hook.unmount()
            await mount()
            await pass(60 * MINUTE)

            expect(liveId()).toBe('DEV-2')
            expect(requests()).toBe(1)
        })

        it('is replaced for each deployment on its own', async () => {
            sync.mockResolvedValue(MUST_REPLACE)
            state().setDeviceID('developer', 'TEST-1')
            state().setRegisteredAccounts('developer', [account('A')])
            await mount()
            await change(() => goTo('developer'))

            expect(liveId()).toBeNull()
            expect(deviceIdForDeployment(state(), 'developer')).toBeNull()
        })

        it('is kept when only the outcome says that the secret is refused', async () => {
            sync.mockResolvedValue({
                ...MUST_REPLACE,
                mustReplaceDevice: false,
            })
            await mount()

            expect(liveId()).toBe('DEV-1')
        })

        it('is kept when another window replaced it during the run', async () => {
            const end = holdRun()
            await mount()
            await change(() => {
                state().setDeviceID('live', 'DEV-2')
                end(MUST_REPLACE)
            })

            expect(liveId()).toBe('DEV-2')
            expect(requests()).toBe(0)
        })

        it('is kept while the gate is closed, and replaced once it opens', async () => {
            sync.mockResolvedValue(MUST_REPLACE)
            const end = holdRun()
            await mount()
            await setGateOpen(false)
            await change(() => end(MUST_REPLACE))
            expect(liveId()).toBe('DEV-1')

            await setGateOpen(true)
            expect(liveId()).toBeNull()
        })

        it('is kept when the wallet was locked during the run', async () => {
            const end = holdRun()
            await mount()
            await setActive(false)
            await change(() => end(MUST_REPLACE))

            expect(liveId()).toBe('DEV-1')
        })

        it('is replaced later when a wipe that failed held it up', async () => {
            sync.mockResolvedValue(MUST_REPLACE)
            const end = holdRun()
            await mount()
            await withRegistrationsPaused(async () => {
                await change(() => end(MUST_REPLACE))
                expect(liveId()).toBe('DEV-1')
            })
            await pass(0.5 * MINUTE)

            expect(liveId()).toBeNull()
        })
    })
})
