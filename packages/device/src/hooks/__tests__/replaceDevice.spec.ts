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

const SECRET_ID = 'device-secret/live'

// Web Locks reach over every worker of the test run, and Node can spin for ever
// when two of them ask for one name. Without them `withLock` queues in here.
Object.defineProperty(globalThis, 'navigator', { value: undefined })

const disk = vi.hoisted(() => ({
    keys: [] as { id: string }[],
    secrets: new Map<string, Uint8Array>(),
    storage: new Map<string, string>(),
    isDamaged: false,
    onRefresh: async () => undefined as void,
    onRemove: () => undefined as void,
    events: [] as { name: string; payload: unknown }[],
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    DEVICE_SECRET_PREFIX: 'device-secret/',
    getKeystore: () => ({ ready: Promise.resolve() }),
    getKeystoreStore: () => ({ state: disk }),
    isMasterKeyReadError: () => false,
    nameInKeystore: (name: string) => name,
    keystoreSubtle: globalThis.crypto.subtle,
    refreshKeysFromOtherWindows: () => disk.onRefresh(),
    getProvider: () => ({
        keyValueStorage: {
            getItem: (key: string) => disk.storage.get(key) ?? null,
            setItem: (key: string, value: string) =>
                disk.storage.set(key, value),
            removeItem: (key: string) => disk.storage.delete(key),
        },
        analytics: {
            logEvent: (name: string, payload: unknown) =>
                disk.events.push({ name, payload }),
        },
        key: {
            store: {
                remove: async (id: string) => {
                    disk.onRemove()
                    disk.secrets.delete(id)
                    disk.keys = disk.keys.filter(key => key.id !== id)
                },
                secrets: {
                    put: async (bytes: Uint8Array, { id }: { id: string }) => {
                        disk.secrets.set(id, Uint8Array.from(bytes))
                        disk.keys = [...disk.keys, { id }]
                    },
                    get: async (id: string) => {
                        if (disk.isDamaged) throw new Error('damaged')
                        const bytes = disk.secrets.get(id)
                        return bytes && Uint8Array.from(bytes)
                    },
                },
            },
        },
    }),
}))

import { logger } from '@perawallet/wallet-core-shared'
import {
    resetRegistrationQueuesForTests,
    runInRegistrationQueue,
    withRegistrationsPaused,
} from '../../registrations/registrationQueue'
import { ensureDeviceSecret, readDeviceSecretStatus } from '../../secret'
import {
    deviceIdForDeployment,
    useDeviceStore,
    verifiedHardwareKeysOf,
} from '../../store'
import { sendRegistration } from '../sendRegistration'
import { replaceDevice } from '../useDevice'

const state = () => useDeviceStore.getState()
const liveId = () => deviceIdForDeployment(state(), 'live')
const storedId = () =>
    JSON.parse(disk.storage.get('device-store') ?? '{}').state.deviceIDs[
        'algorand/mainnet'
    ]

const gate = () => {
    let open: () => void = () => undefined
    const opened = new Promise<void>(resolve => {
        open = resolve
    })
    return { open, opened }
}

describe('replaceDevice', () => {
    beforeEach(async () => {
        disk.keys = []
        disk.secrets.clear()
        disk.isDamaged = false
        disk.onRefresh = async () => undefined
        disk.onRemove = () => undefined
        disk.events = []
        vi.spyOn(logger, 'warn').mockImplementation(() => undefined)
        resetRegistrationQueuesForTests()
        state().resetState()
        state().setDeviceID('live', 'DEV-1')
        state().setDeviceID('developer', 'TEST-1')
        await ensureDeviceSecret('live')
        state().markDeviceSecretRefused('live', 'DEV-1')
        useDeviceStore.setState({
            hardwareProofs: {
                'algorand/mainnet': {
                    deviceId: 'DEV-1',
                    provenAt: { 'algorand:LEDGER': 1 },
                },
            },
        })
    })

    it('forgets all of the device and asks for one registration', async () => {
        expect(await replaceDevice('live')).toBe(true)

        expect(liveId()).toBeNull()
        expect(disk.secrets.size).toBe(0)
        expect(state()).toMatchObject({
            secretDeployments: [],
            secretRegistration: {},
            refusedSecretDeployments: [],
            registrationRequests: 1,
        })
        state().setDeviceID('live', 'DEV-1')
        expect(verifiedHardwareKeysOf(state(), 'live')).toEqual([])
        expect(deviceIdForDeployment(state(), 'developer')).toBe('TEST-1')
    })

    it.each([
        [
            'lost',
            () => {
                disk.keys = []
                disk.secrets.clear()
            },
        ],
        ['damaged', () => (disk.isDamaged = true)],
    ])('leaves no trace of a %s secret', async (_, arrange) => {
        arrange()

        await replaceDevice('live')

        expect(liveId()).toBeNull()
        expect(await readDeviceSecretStatus('live')).toBe('none')
        expect(state().registrationRequests).toBe(1)
    })

    it('still asks for a new device when the secret cannot be removed', async () => {
        disk.onRemove = () => {
            throw new Error('cannot remove')
        }

        await replaceDevice('live')

        expect(liveId()).toBeNull()
        expect(state().registrationRequests).toBe(1)
    })

    it('has dropped the stored id before the secret goes', async () => {
        const ids: unknown[] = []
        disk.onRemove = () => ids.push(storedId())

        await replaceDevice('live')

        expect(ids).toEqual([null])
    })

    it('waits for the registration that runs, and spares the device it created', async () => {
        const { open, opened } = gate()
        const registration = runInRegistrationQueue('live', async () => {
            await opened
            state().setDeviceID('live', 'DEV-2')
        })
        const replaced = replaceDevice('live')
        open()
        await Promise.all([registration, replaced])

        expect(liveId()).toBe('DEV-2')
        expect(disk.secrets.has(SECRET_ID)).toBe(true)
        expect(state().registrationRequests).toBe(0)
    })

    it('keeps the device for a wipe that starts before the secret goes', async () => {
        const { open, opened } = gate()
        const waiting = gate()
        disk.onRefresh = () => {
            waiting.open()
            return opened
        }
        const replaced = replaceDevice('live')
        await waiting.opened
        await withRegistrationsPaused(async () => {
            open()
            await expect(replaced).rejects.toMatchObject({
                name: 'RegistrationsPausedError',
            })
        })

        expect(liveId()).toBe('DEV-1')
        expect(disk.secrets.has(SECRET_ID)).toBe(true)
        expect(state().registrationRequests).toBe(0)
        expect(state().deviceReplacedAt.live).toBeUndefined()

        disk.onRefresh = async () => undefined
        expect(await replaceDevice('live')).toBe(true)
    })

    describe('when the device healed while this waited for its turn', () => {
        const replaceAfter = async (heal: () => void) => {
            const { open, opened } = gate()
            const task = runInRegistrationQueue('live', async () => {
                await opened
                heal()
            })
            const replaced = replaceDevice('live')
            open()
            await task
            return replaced
        }
        const acceptRegistration = () =>
            state().markRegistrationAccepted('live', false)
        const holdSecret = () => state().markDeviceSecretHeld('live', 'DEV-1')

        it.each([
            ['the server took the secret', holdSecret],
            ['a registration was accepted', acceptRegistration],
            [
                'a registration carried it',
                () => {
                    holdSecret()
                    state().markRegistrationAccepted('live', true)
                },
            ],
        ])('keeps it: %s', async (_, heal) => {
            expect(await replaceAfter(heal)).toBe(false)

            expect(liveId()).toBe('DEV-1')
            expect(disk.secrets.has(SECRET_ID)).toBe(true)
            expect(state().deviceReplacedAt).toEqual({})
        })

        it('replaces it when nothing was open at the call and nothing came', async () => {
            useDeviceStore.setState({ secretRegistration: {} })

            expect(await replaceAfter(() => undefined)).toBe(true)
        })
    })

    describe('once a day', () => {
        const HOUR = 60 * 60 * 1000

        // The next page or launch knows only what is stored.
        const restart = async (id: string | null = 'DEV-2') => {
            state().setDeviceID('live', id)
            const stored = disk.storage.get('device-store') ?? ''
            state().resetState()
            disk.storage.set('device-store', stored)
            await useDeviceStore.persist.rehydrate()
        }
        const at = (now: number) => vi.spyOn(Date, 'now').mockReturnValue(now)

        it.each([
            ['not after 23 hours', 23 * HOUR, false],
            ['after 24 hours', 24 * HOUR, true],
            ['after the clock was set back', -HOUR, true],
        ])('replaces again: %s', async (_, passed, isReplaced) => {
            const now = 1_800_000_000_000
            at(now)
            await replaceDevice('live')
            await restart()
            at(now + passed)

            expect(await replaceDevice('live')).toBe(isReplaced)

            expect(liveId()).toBe(isReplaced ? null : 'DEV-2')
            expect(state().registrationRequests).toBe(isReplaced ? 1 : 0)
        })

        it('keeps the id that was given up until another one is stored', async () => {
            await replaceDevice('live')
            const { at } = state().deviceReplacedAt.live!
            await restart(null)
            expect(state().deviceReplacedAt.live).toEqual({
                at,
                givenUpId: 'DEV-1',
            })

            await restart('DEV-2')
            state().setDeviceID('live', null)
            expect(state().deviceReplacedAt.live).toEqual({ at })
        })

        it('limits each deployment on its own', async () => {
            await replaceDevice('live')

            expect(await replaceDevice('developer')).toBe(true)
        })

        it('forgets the time with a wipe', async () => {
            await replaceDevice('live')
            state().resetState()

            expect(state().deviceReplacedAt).toEqual({})
            expect(disk.storage.get('device-store')).toContain(
                '"deviceReplacedAt":{}',
            )
        })
    })

    it('gives up on a key store that hangs, and forgets nothing later', async () => {
        vi.useFakeTimers()
        const { open, opened } = gate()
        disk.onRefresh = () => opened
        try {
            const replaced = replaceDevice('live')
            await vi.advanceTimersByTimeAsync(2000)
            await replaced
        } finally {
            vi.useRealTimers()
        }
        expect(liveId()).toBeNull()
        expect(state().registrationRequests).toBe(1)

        state().setDeviceID('live', 'DEV-2')
        open()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(disk.secrets.has(SECRET_ID)).toBe(true)
        expect(state().secretDeployments).toEqual(['live'])
    })

    it('lets the registration that follows through while the key store still hangs', async () => {
        vi.useFakeTimers()
        const { open, opened } = gate()
        disk.onRefresh = () => opened
        disk.keys = []
        const send = vi.fn(async () => ({ id: 'DEV-2' }) as never)
        try {
            void replaceDevice('live')
            const registered = runInRegistrationQueue('live', () =>
                sendRegistration('live', undefined, send),
            )
            await vi.advanceTimersByTimeAsync(10_000)
            await expect(registered).resolves.toEqual({ id: 'DEV-2' })

            const update = runInRegistrationQueue('live', () =>
                sendRegistration('live', 'DEV-2', send),
            ).catch((error: Error) => error.name)
            await vi.advanceTimersByTimeAsync(10_000)
            expect(await update).toBe('DeviceSecretUnavailableError')
        } finally {
            vi.useRealTimers()
            open()
        }
        expect(send).toHaveBeenCalledOnce()
        expect(state().secretDeployments).toEqual(['live'])
    })

    it('reports a migrated device that is replaced', async () => {
        state().setDeviceIdOrigin('live', 'migrated')

        await replaceDevice('live')

        expect(state().deviceIdOrigins['algorand/mainnet']).toBe('recreated')
        expect(disk.events).toEqual([
            {
                name: 'migrated_device_id_replaced',
                payload: { network: 'mainnet', reason: 'device_secret' },
            },
        ])
    })
})
