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

type Fault =
    | 'throws'
    | 'locked'
    | 'lockedCause'
    | 'keychain'
    | 'empty'
    | 'missing'

/** What every window of one install shares: sealed bytes and stored state. */
const disk = {
    secrets: new Map<string, Uint8Array>(),
    metadata: new Map<string, unknown>(),
    storage: new Map<string, string>(),
    puts: [] as string[],
    fault: null as Fault | null,
    putFails: false,
    putGate: Promise.resolve() as Promise<void>,
    onPut: () => undefined as void,
    removeFails: false,
    refreshFails: false,
    refreshGate: Promise.resolve() as Promise<void>,
    refreshes: 0,
    readGate: Promise.resolve() as Promise<void>,
    isPhone: false,
    ready: Promise.resolve() as Promise<void>,
    remoteFlag: undefined as boolean | undefined,
}

// Each window hydrates its own key list and learns of others' keys only by
// reading again.
const createWindowProvider = () => {
    let keys = [...disk.secrets.keys()].map(id => ({ id }))
    const missing = () =>
        Object.assign(new Error('no material'), { name: 'KeyNotFoundError' })
    const readFault = (): Error => {
        if (disk.fault === 'missing') return missing()
        if (disk.fault === 'keychain') return new Error('keychain')
        const locked = Object.assign(new Error('locked'), {
            name: 'VaultLockedError',
        })
        if (disk.fault === 'locked') return locked
        if (disk.fault === 'lockedCause') {
            return new Error('wrapped', { cause: locked })
        }
        return new Error('damaged record')
    }
    const refreshSharedKeys = async () => {
        disk.refreshes++
        await disk.refreshGate
        if (disk.refreshFails) throw new Error('storage closed')
        keys = [...disk.secrets.keys()].map(id => ({ id }))
    }
    return {
        DEVICE_SECRET_PREFIX: 'device-secret/',
        getKeystore: () => ({ ready: disk.ready }),
        getKeystoreStore: () => ({
            get state() {
                return { keys, status: 'idle' }
            },
            setState: (
                update: (state: { keys: { id: string }[] }) => {
                    keys: { id: string }[]
                },
            ) => {
                keys = update({ keys }).keys
            },
        }),
        nameInKeystore: (name: string) => name,
        isMasterKeyReadError: (error: Error) => error.message === 'keychain',
        keystoreSubtle: globalThis.crypto.subtle,
        refreshSharedKeys,
        refreshKeysFromOtherWindows: async () => {
            if (!disk.isPhone) await refreshSharedKeys()
        },
        getProvider: () => ({
            keyValueStorage: {
                getItem: (key: string) => disk.storage.get(key) ?? null,
                setItem: (key: string, value: string) =>
                    disk.storage.set(key, value),
                removeItem: (key: string) => disk.storage.delete(key),
            },
            deviceInfo: { getDevicePlatform: () => 'ios' },
            remoteConfig: {
                getBooleanValue: (_key: string, fallback?: boolean) =>
                    disk.remoteFlag ?? fallback,
            },
            key: {
                store: {
                    remove: async (id: string) => {
                        if (disk.removeFails) throw new Error('cannot remove')
                        disk.secrets.delete(id)
                        keys = keys.filter(key => key.id !== id)
                    },
                    secrets: {
                        put: async (
                            bytes: Uint8Array,
                            options: { id: string; metadata?: unknown },
                        ) => {
                            disk.onPut()
                            await disk.putGate
                            if (disk.putFails) throw new Error('disk full')
                            disk.puts.push(options.id)
                            disk.secrets.set(options.id, Uint8Array.from(bytes))
                            disk.metadata.set(options.id, options.metadata)
                            keys = [...keys, { id: options.id }]
                        },
                        get: async (id: string) => {
                            if (disk.fault === 'empty') return undefined
                            if (disk.fault) throw readFault()
                            const bytes = disk.secrets.get(id)
                            if (!bytes) throw missing()
                            const opened = Uint8Array.from(bytes)
                            await disk.readGate
                            return opened
                        },
                    },
                },
            },
        }),
    }
}

// Node 22 has no Web Locks, and each window loads its own copy of the fallback.
const lockQueues = new Map<string, Promise<unknown>>()
vi.stubGlobal('navigator', {
    locks: {
        request: (name: string, fn: () => Promise<unknown>) => {
            const turn = (lockQueues.get(name) ?? Promise.resolve()).then(fn)
            lockQueues.set(
                name,
                turn.catch(() => undefined),
            )
            return turn
        },
    },
})

const LIVE_ID = 'device-secret/live'

const gate = () => {
    let open: () => void = () => undefined
    const opened = new Promise<void>(resolve => {
        open = resolve
    })
    return { open, opened }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 5))

const holdCommit = () => {
    const start = gate()
    const end = gate()
    disk.onPut = start.open
    disk.putGate = end.opened
    return { started: start.opened, finish: end.open }
}

const storedMarkers = () => {
    const { state } = JSON.parse(disk.storage.get('device-store') ?? '{}')
    return {
        secretDeployments: state?.secretDeployments ?? [],
        secretRegistration: state?.secretRegistration ?? {},
    }
}
const NO_MARKERS = { secretDeployments: [], secretRegistration: {} }

/** One extension window, or one launch of the phone app. */
const openWindow = async () => {
    vi.resetModules()
    vi.doMock('@perawallet/wallet-extension-provider', createWindowProvider)
    const secret = await import('../deviceSecret')
    const { isDeviceProofsActive } = await import('../isDeviceProofsActive')
    const { useDeviceStore } = await import('../../store')
    const { withRegistrationsPaused } =
        await import('../../registrations/registrationQueue')
    const { logger } = await import('@perawallet/wallet-core-shared')
    const { getKeystoreStore } =
        await import('@perawallet/wallet-extension-provider')
    return {
        ...secret,
        isDeviceProofsActive,
        useDeviceStore,
        withRegistrationsPaused,
        keyIds: () => getKeystoreStore().state.keys.map(({ id }) => id),
        warn: vi.spyOn(logger, 'warn').mockImplementation(() => {}),
        failSyncRun: async () => {
            await secret.readDeviceSecretStatus('live')
            secret.noteUnreadableSecret('live')
        },
    }
}

beforeEach(() => {
    vi.restoreAllMocks()
    disk.secrets.clear()
    disk.metadata.clear()
    disk.storage.clear()
    disk.puts.length = 0
    disk.fault = null
    disk.putFails = false
    disk.putGate = Promise.resolve()
    disk.onPut = () => undefined
    disk.removeFails = false
    disk.refreshFails = false
    disk.refreshGate = Promise.resolve()
    disk.refreshes = 0
    disk.isPhone = false
    disk.ready = Promise.resolve()
    disk.readGate = Promise.resolve()
    disk.remoteFlag = undefined
})

describe('readDeviceSecretStatus', () => {
    it('is none before a secret was ever made', async () => {
        const app = await openWindow()

        expect(await app.readDeviceSecretStatus('live')).toBe('none')
        expect(await app.readDeviceSecretHeader('live')).toBeNull()
        expect(await app.readDeviceSecretHash('live')).toBeNull()
    })

    it('is lost when the deployment had a secret that is no longer listed', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.secrets.clear()

        const relaunched = await openWindow()

        expect(await relaunched.readDeviceSecretStatus('live')).toBe('lost')
        expect(await relaunched.readDeviceSecretStatus('developer')).toBe(
            'none',
        )
        expect(await relaunched.readDeviceSecretHeader('live')).toBeNull()
    })

    it.each<Fault>([
        'throws',
        'empty',
        'missing',
        'locked',
        'lockedCause',
        'keychain',
    ])(
        'is unreadable, and the header and hash reject, on a listed secret when the read fails: %s',
        async fault => {
            const app = await openWindow()
            await app.ensureDeviceSecret('live')
            disk.fault = fault

            expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
            await expect(app.readDeviceSecretHeader('live')).rejects.toThrow(
                app.DeviceSecretUnreadableError,
            )
            await expect(app.readDeviceSecretHash('live')).rejects.toThrow(
                app.DeviceSecretUnreadableError,
            )
        },
    )

    it('repairs the marker when the app stopped between keeping the secret and marking it', async () => {
        disk.secrets.set(LIVE_ID, new Uint8Array(32).fill(3))
        const app = await openWindow()

        expect(await app.readDeviceSecretStatus('live')).toBe('ok')

        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: ['live'],
            secretRegistration: { live: 'awaitingProof' },
        })
        expect(app.isDeviceProofsActive('live')).toBe(true)
    })

    it('stays unreadable on a phone when the listed secret has no bytes', async () => {
        disk.isPhone = true
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.secrets.clear()

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
    })

    it.each([
        { marker: 'cleared', expected: 'none' },
        { marker: 'still set', expected: 'lost' },
    ])(
        'is $expected after another window forgot the secret, with the marker $marker here',
        async ({ marker, expected }) => {
            const first = await openWindow()
            await first.ensureDeviceSecret('live')
            const second = await openWindow()
            await first.forgetDeviceSecret('live')
            if (marker === 'cleared') {
                await second.useDeviceStore.persist.rehydrate()
            }
            expect(second.keyIds()).toEqual([LIVE_ID])

            expect(await second.readDeviceSecretHeader('live')).toBeNull()

            expect(await second.readDeviceSecretStatus('live')).toBe(expected)
            expect(second.warn).not.toHaveBeenCalled()
        },
    )

    it('is unreadable when the keys cannot be read again after missing bytes', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'missing'
        disk.refreshFails = true

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
    })

    it('answers only once the key store is ready', async () => {
        let open = () => {}
        disk.ready = new Promise(resolve => {
            open = resolve
        })
        const app = await openWindow()
        const settled = vi.fn()
        const status = app.readDeviceSecretStatus('live')
        void status.then(settled)

        await new Promise(resolve => setTimeout(resolve, 5))
        expect(settled).not.toHaveBeenCalled()

        open()
        expect(await status).toBe('none')
    })

    it('is unreadable, not lost, when the key store cannot open or be read again', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.secrets.clear()
        const relaunched = await openWindow()

        disk.refreshFails = true
        expect(await relaunched.readDeviceSecretStatus('live')).toBe(
            'unreadable',
        )

        disk.refreshFails = false
        disk.ready = Promise.reject(new Error('hydration'))
        expect(await relaunched.readDeviceSecretStatus('live')).toBe(
            'unreadable',
        )
    })

    it('leaves the key list alone on a phone', async () => {
        disk.secrets.set('wallet-key', new Uint8Array(32))
        disk.isPhone = true
        const app = await openWindow()
        disk.secrets.clear()

        expect(await app.readDeviceSecretStatus('live')).toBe('none')
        expect(app.keyIds()).toEqual(['wallet-key'])
    })
})

describe('noteUnreadableSecret', () => {
    it('gives the secret up after three failed sync runs in a row, and a new one can be made', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'throws'

        await app.failSyncRun()
        await app.failSyncRun()
        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
        await app.failSyncRun()
        expect(await app.readDeviceSecretStatus('live')).toBe('lost')

        const replaced = disk.secrets.get(LIVE_ID)
        await app.ensureDeviceSecret('live')
        expect(disk.puts).toEqual([LIVE_ID, LIVE_ID])
        expect(disk.secrets.get(LIVE_ID)).not.toEqual(replaced)
        expect(app.keyIds()).toEqual([LIVE_ID])
        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
        disk.fault = null
        expect(await app.readDeviceSecretStatus('live')).toBe('ok')
    })

    it('starts over after a good read', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'throws'
        await app.failSyncRun()
        await app.failSyncRun()

        disk.fault = null
        await app.readDeviceSecretHeader('live')
        disk.fault = 'throws'
        await app.failSyncRun()

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
    })

    it.each<Fault>(['locked', 'lockedCause', 'keychain'])(
        'never counts a locked key store: %s',
        async fault => {
            const app = await openWindow()
            await app.ensureDeviceSecret('live')
            disk.fault = fault

            for (let run = 0; run < 5; run++) await app.failSyncRun()
            expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')

            disk.fault = 'throws'
            expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
        },
    )

    it('stays unreadable while locked, even after three failed runs', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'throws'
        for (let run = 0; run < 3; run++) await app.failSyncRun()

        disk.fault = 'locked'

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
    })

    it('is not moved by reads for a header, a hash or a registration', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'throws'

        for (let read = 0; read < 10; read++) {
            await expect(app.readDeviceSecretHeader('live')).rejects.toThrow()
            await expect(app.readDeviceSecretHash('live')).rejects.toThrow()
        }

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
    })
})

describe('ensureDeviceSecret', () => {
    it('keeps 32 random bytes without metadata, and marks the deployment', async () => {
        const app = await openWindow()

        await app.ensureDeviceSecret('live')

        expect([...disk.secrets.keys()]).toEqual([LIVE_ID])
        expect(disk.secrets.get(LIVE_ID)).toHaveLength(32)
        expect(disk.secrets.get(LIVE_ID)?.some(byte => byte !== 0)).toBe(true)
        expect(disk.metadata.get(LIVE_ID)).toBeUndefined()
        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: ['live'],
            secretRegistration: { live: 'awaitingProof' },
        })
        expect(await app.readDeviceSecretStatus('live')).toBe('ok')
    })

    it('never puts the secret in the stored state', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        const header = await app.readDeviceSecretHeader('live')

        expect(header).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify([...disk.storage])).not.toContain(header)
    })

    it('makes a different secret for each deployment', async () => {
        const app = await openWindow()

        await app.ensureDeviceSecret('live')
        await app.ensureDeviceSecret('developer')

        expect(await app.readDeviceSecretHeader('live')).not.toBe(
            await app.readDeviceSecretHeader('developer'),
        )
        expect(app.useDeviceStore.getState().secretDeployments).toEqual([
            'live',
            'developer',
        ])
    })

    it.each([false, true])(
        'zeroes the buffer it filled (commit fails: %s)',
        async putFails => {
            const app = await openWindow()
            const fill = vi.spyOn(globalThis.crypto, 'getRandomValues')
            disk.putFails = putFails

            await app.ensureDeviceSecret('live').catch(() => {})

            const buffer = fill.mock.calls
                .map(([bytes]) => bytes)
                .find(bytes => bytes?.byteLength === 32)
            expect(buffer).toEqual(new Uint8Array(32))
        },
    )

    it('leaves no marker when the commit fails', async () => {
        const app = await openWindow()
        disk.putFails = true

        await expect(app.ensureDeviceSecret('live')).rejects.toThrow()

        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
            secretRegistration: {},
        })
    })

    it('leaves the stored state alone when a lost secret cannot be replaced', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        app.useDeviceStore.setState({ secretRegistration: {} })
        disk.secrets.clear()
        disk.putFails = true
        const relaunched = await openWindow()
        const stored = disk.storage.get('device-store')

        await expect(relaunched.ensureDeviceSecret('live')).rejects.toThrow()

        expect(disk.storage.get('device-store')).toBe(stored)
        expect(relaunched.useDeviceStore.getState().secretRegistration).toEqual(
            {},
        )
        expect(await relaunched.readDeviceSecretStatus('live')).toBe('lost')

        disk.putFails = false
        await relaunched.ensureDeviceSecret('live')
        expect(relaunched.useDeviceStore.getState().secretRegistration).toEqual(
            { live: 'awaitingProof' },
        )
    })

    it('makes nothing while the secret is unreadable', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.fault = 'throws'

        await app.ensureDeviceSecret('live')

        expect(disk.puts).toEqual([LIVE_ID])
    })

    it('makes one secret for two callers at the same time', async () => {
        const app = await openWindow()

        const [first, second] = await Promise.all(
            [1, 2].map(async () => {
                await app.ensureDeviceSecret('live')
                return app.readDeviceSecretHash('live')
            }),
        )

        expect(disk.puts).toEqual([LIVE_ID])
        expect(first).toBe(second)
    })

    it('makes one secret for two windows at the same time', async () => {
        const first = await openWindow()
        const second = await openWindow()

        await Promise.all([
            first.ensureDeviceSecret('live'),
            second.ensureDeviceSecret('live'),
        ])

        expect(disk.puts).toEqual([LIVE_ID])
        expect(await second.readDeviceSecretHash('live')).toBe(
            await first.readDeviceSecretHash('live'),
        )
    })

    it('finds the secret another window made after this one opened', async () => {
        const first = await openWindow()
        const second = await openWindow()
        await first.ensureDeviceSecret('live')
        expect(second.useDeviceStore.getState().secretDeployments).toEqual([])

        expect(await second.readDeviceSecretStatus('live')).toBe('ok')
        await second.ensureDeviceSecret('live')
        expect(disk.puts).toEqual([LIVE_ID])
    })

    it.each([
        ['be read again', () => (disk.refreshFails = true)],
        ['open', () => (disk.ready = Promise.reject(new Error('hydration')))],
    ])(
        'makes nothing when no secret is known and the key store cannot %s',
        async (_name, breakKeyStore) => {
            const app = await openWindow()
            breakKeyStore()

            await app.ensureDeviceSecret('live')

            expect(disk.puts).toEqual([])
            expect(app.useDeviceStore.getState().secretDeployments).toEqual([])
        },
    )

    it('makes nothing while registrations are paused', async () => {
        const app = await openWindow()

        await app.withRegistrationsPaused(async () => {
            await expect(app.ensureDeviceSecret('live')).rejects.toMatchObject({
                name: 'RegistrationsPausedError',
            })
        })

        expect(disk.puts).toEqual([])
    })

    it.each(['none', 'lost'])(
        'makes nothing when the pause starts before the commit (%s)',
        async status => {
            const app = await openWindow()
            if (status === 'lost') {
                app.useDeviceStore.setState({ secretDeployments: ['live'] })
            }
            let open: () => void = () => undefined
            disk.ready = new Promise(resolve => {
                open = resolve
            })
            const made = app.ensureDeviceSecret('live')

            await app.withRegistrationsPaused(async () => undefined)
            open()

            await expect(made).rejects.toMatchObject({
                name: 'RegistrationsPausedError',
            })
            expect(disk.puts).toEqual([])
            expect(app.useDeviceStore.getState().secretRegistration).toEqual({})
        },
    )
})

describe('ensureDeviceSecret when a pause starts during the commit', () => {
    it('takes the new secret back and sets no marker', async () => {
        const app = await openWindow()
        const commit = holdCommit()
        const made = app.ensureDeviceSecret('live')
        await commit.started

        await app.withRegistrationsPaused(async () => undefined)
        commit.finish()

        await expect(made).rejects.toMatchObject({
            name: 'RegistrationsPausedError',
        })
        expect(disk.puts).toEqual([LIVE_ID])
        expect(disk.secrets.size).toBe(0)
        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
            secretRegistration: {},
        })
    })
})

describe('readDeviceSecretHeader and readDeviceSecretHash', () => {
    it('gives the bytes as hex, and the hash of the bytes as the backend computes it', async () => {
        disk.secrets.set(LIVE_ID, new Uint8Array(32).fill(3))
        const app = await openWindow()

        expect(await app.readDeviceSecretHeader('live')).toBe('03'.repeat(32))
        expect(await app.readDeviceSecretHash('live')).toBe(
            '648aa5c579fb30f38af744d97d6ec840c7a91277a499a0d780f3e7314eca090b',
        )
    })

    it('does not read the keys again for a deployment that never had a secret', async () => {
        const app = await openWindow()

        const headers = await Promise.all(
            Array.from({ length: 10 }, () =>
                app.readDeviceSecretHeader('live'),
            ),
        )

        expect(headers).toEqual(Array(10).fill(null))
        expect(await app.readDeviceSecretHash('live')).toBeNull()
        expect(disk.refreshes).toBe(0)
    })

    it('gives no header for a deployment that never had a secret while the key store cannot open', async () => {
        const app = await openWindow()
        disk.ready = Promise.reject(new Error('hydration'))

        expect(await app.readDeviceSecretStatus('live')).toBe('unreadable')
        expect(await app.readDeviceSecretHeader('live')).toBeNull()

        app.useDeviceStore.setState({ secretDeployments: ['live'] })
        await expect(app.readDeviceSecretHeader('live')).rejects.toMatchObject({
            name: 'DeviceSecretUnreadableError',
        })
    })

    it('reads the keys again when the marker says there is a secret', async () => {
        const first = await openWindow()
        const second = await openWindow()
        await first.ensureDeviceSecret('live')
        await second.useDeviceStore.persist.rehydrate()
        expect(second.keyIds()).toEqual([])

        expect(await second.readDeviceSecretHeader('live')).toBe(
            await first.readDeviceSecretHeader('live'),
        )
    })

    it('reads a listed secret without a marker, and repairs the marker', async () => {
        disk.secrets.set(LIVE_ID, new Uint8Array(32).fill(3))
        const app = await openWindow()

        expect(await app.readDeviceSecretHeader('live')).toBe('03'.repeat(32))

        expect(disk.refreshes).toBe(0)
        expect(app.useDeviceStore.getState().secretDeployments).toEqual([
            'live',
        ])
    })

    it('logs the reason once per change, without the value', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        const header = await app.readDeviceSecretHeader('live')
        const poll = () => app.readDeviceSecretHeader('live').catch(() => null)

        disk.fault = 'throws'
        await poll()
        await poll()
        expect(app.warn).toHaveBeenCalledTimes(1)

        disk.fault = 'locked'
        await poll()
        await poll()
        expect(app.warn).toHaveBeenCalledTimes(2)

        disk.fault = null
        await poll()
        disk.fault = 'locked'
        await poll()
        expect(app.warn).toHaveBeenCalledTimes(3)
        expect(JSON.stringify(app.warn.mock.calls)).not.toContain(header)
    })
})

describe('forgetDeviceSecret', () => {
    it('removes the secret and the marker of that deployment only', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        await app.ensureDeviceSecret('developer')

        await app.forgetDeviceSecret('live')

        expect(await app.readDeviceSecretStatus('live')).toBe('none')
        expect(await app.readDeviceSecretStatus('developer')).toBe('ok')
        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: ['developer'],
            secretRegistration: { developer: 'awaitingProof' },
        })
        expect(
            app.useDeviceStore.getState().secretRegistration,
        ).not.toHaveProperty('live')
    })

    it('leaves nothing behind when it waits for a secret being made', async () => {
        const app = await openWindow()

        await Promise.all([
            app.ensureDeviceSecret('live'),
            app.forgetDeviceSecret('live'),
        ])

        expect(disk.secrets.size).toBe(0)
        expect(app.useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
        })
        expect(app.useDeviceStore.getState().secretRegistration).toEqual({})
    })

    it('stays forgotten when a read was still running', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        let finishRead = () => {}
        disk.readGate = new Promise(resolve => {
            finishRead = resolve
        })
        const read = app.readDeviceSecretHeader('live')
        await new Promise(resolve => setTimeout(resolve, 5))

        await app.forgetDeviceSecret('live')
        finishRead()
        await read

        expect(app.useDeviceStore.getState().secretDeployments).toEqual([])
        expect(await app.readDeviceSecretStatus('live')).toBe('none')
    })

    it('removes a secret another window made', async () => {
        const first = await openWindow()
        const second = await openWindow()
        await first.ensureDeviceSecret('live')

        await second.forgetDeviceSecret('live')

        expect(disk.secrets.size).toBe(0)
    })

    it('keeps the marker and rejects when the secret could not be removed', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        disk.removeFails = true

        await expect(app.forgetDeviceSecret('live')).rejects.toThrow()

        expect(app.useDeviceStore.getState().secretDeployments).toEqual([
            'live',
        ])
    })
})

describe('a secret that a wipe left behind', () => {
    it('is replaced after a few syncs, also while the flag is off', async () => {
        const wiped = await openWindow()
        await wiped.ensureDeviceSecret('live')
        wiped.useDeviceStore.getState().resetState()
        const left = disk.secrets.get(LIVE_ID)
        disk.fault = 'throws'
        disk.remoteFlag = false
        const next = await openWindow()
        await next.readDeviceSecretStatus('live')
        expect(next.isDeviceProofsActive('live')).toBe(true)

        for (let run = 0; run < 3; run++) await next.failSyncRun()
        await next.ensureDeviceSecret('live')

        disk.fault = null
        expect(disk.secrets.get(LIVE_ID)).not.toEqual(left)
        expect(await next.readDeviceSecretStatus('live')).toBe('ok')
    })
})

describe('holdDeviceSecrets', () => {
    it('leaves no secret and no marker when another window asks for one during a wipe', async () => {
        const wiping = await openWindow()
        await wiping.ensureDeviceSecret('live')
        const second = await openWindow()
        const release = await wiping.holdDeviceSecrets()

        disk.secrets.clear()
        const asked = ['live' as const, 'developer' as const].map(deployment =>
            second.ensureDeviceSecret(deployment).catch(() => 'refused'),
        )
        await settle()
        expect(disk.secrets.size).toBe(0)

        // The rest of the wipe: stores, which the other window has not read
        // again yet, then the vault, without which nothing can be sealed.
        wiping.useDeviceStore.getState().resetState()
        disk.putFails = true
        release()

        expect(await Promise.all(asked)).toEqual(['refused', 'refused'])
        expect(disk.secrets.size).toBe(0)
        expect(storedMarkers()).toEqual(NO_MARKERS)
    })

    it('waits for a secret that is being made, so that the wipe removes it', async () => {
        const app = await openWindow()
        const made = app.ensureDeviceSecret('live')

        const release = await app.holdDeviceSecrets()

        expect([...disk.secrets.keys()]).toEqual([LIVE_ID])
        release()
        await made
    })

    it('goes on after a second when another holder does not let go, and never blocks later', async () => {
        const app = await openWindow()
        let open: () => void = () => undefined
        disk.ready = new Promise(resolve => {
            open = resolve
        })
        const stuck = app.ensureDeviceSecret('live')
        const startedAt = Date.now()

        const release = await app.holdDeviceSecrets()

        expect(Date.now() - startedAt).toBeLessThan(2000)
        expect(app.warn).toHaveBeenCalledTimes(1)
        release()
        open()
        await stuck
        await app.ensureDeviceSecret('live')
        expect(await app.readDeviceSecretStatus('live')).toBe('ok')
    })
})

describe('removeLeftoverDeviceSecrets', () => {
    it('removes the secret and marker of another window whose key store opened too late', async () => {
        const wiping = await openWindow()
        const second = await openWindow()
        const keyStore = gate()
        disk.ready = keyStore.opened
        const asked = second.ensureDeviceSecret('live')
        await settle()
        disk.ready = Promise.resolve()
        const release = await wiping.holdDeviceSecrets()
        disk.secrets.clear()
        wiping.useDeviceStore.getState().resetState()
        keyStore.open()
        await asked
        expect([...disk.secrets.keys()]).toEqual([LIVE_ID])
        expect(storedMarkers().secretDeployments).toEqual(['live'])

        await wiping.removeLeftoverDeviceSecrets()
        release()

        expect(disk.secrets.size).toBe(0)
        expect(storedMarkers()).toEqual(NO_MARKERS)
    })

    it('leaves every other key alone', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        await app.ensureDeviceSecret('developer')
        disk.secrets.set('new-wallet-key', new Uint8Array(32))

        await app.removeLeftoverDeviceSecrets()

        expect([...disk.secrets.keys()]).toEqual(['new-wallet-key'])
    })

    it('succeeds when nothing is left, also while the key store cannot open', async () => {
        disk.isPhone = true
        disk.ready = Promise.reject(new Error('hydration'))
        disk.ready.catch(() => undefined)
        const app = await openWindow()

        await expect(app.removeLeftoverDeviceSecrets()).resolves.toBeUndefined()
    })

    it.each([
        ['a secret cannot be removed', () => (disk.removeFails = true)],
        ['the keys cannot be read again', () => (disk.refreshFails = true)],
    ])('rejects when %s', async (_name, breakKeyStore) => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')
        breakKeyStore()

        await expect(app.removeLeftoverDeviceSecrets()).rejects.toThrow()
    })

    it('gives up after a second', async () => {
        const app = await openWindow()
        disk.refreshGate = new Promise(() => undefined)
        const startedAt = Date.now()

        await expect(app.removeLeftoverDeviceSecrets()).rejects.toThrow()

        expect(Date.now() - startedAt).toBeLessThan(2000)
    })
})

describe('isDeviceProofsActive', () => {
    it('is off by default and follows the flag', async () => {
        const app = await openWindow()
        expect(app.isDeviceProofsActive('live')).toBe(false)

        disk.remoteFlag = true
        expect(app.isDeviceProofsActive('live')).toBe(true)
    })

    it('stays on with the flag off for a deployment that has had a secret', async () => {
        const app = await openWindow()
        await app.ensureDeviceSecret('live')

        expect(app.isDeviceProofsActive('live')).toBe(true)
        expect(app.isDeviceProofsActive('developer')).toBe(false)
    })
})
