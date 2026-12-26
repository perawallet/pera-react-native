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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The real engine, migrations and maintenance run here; only the Keychain and
// the MMKV file underneath them are faked.
const native = vi.hoisted(() => {
    const files = new Map<string, Map<string, string>>()
    const fileOf = (id: string) => {
        const file = files.get(id) ?? new Map<string, string>()
        files.set(id, file)
        return file
    }
    const keychain = new Map<string, string>()
    const removeRecord = vi.fn()
    const listing = { isEmpty: false }
    return {
        records: fileOf('keystore'),
        listing,
        fileOf,
        keychain,
        faults: new Map<string, string>(),
        onRead: { run: () => {} },
        removeRecord,
        createMMKV: ({ id }: { id: string }) => {
            const file = fileOf(id)
            return {
                getString: (key: string) => file.get(key),
                set: (key: string, value: string) => {
                    file.set(key, value)
                },
                remove: (key: string) => {
                    if (id === 'keystore') removeRecord(key)
                    return file.delete(key)
                },
                getAllKeys: () =>
                    id === 'keystore' && listing.isEmpty
                        ? []
                        : [...file.keys()],
                clearAll: () => file.clear(),
                trim: () => {},
            }
        },
        setGenericPassword: vi.fn(
            async (
                _user: string,
                password: string,
                { service }: { service: string },
            ) => {
                keychain.set(service, password)
                return true
            },
        ),
    }
})

// `react-native-mmkv` and `react-native-keychain` resolve to one stub file, so
// this mock answers for both.
vi.mock('react-native-keychain', () => ({
    ACCESS_CONTROL: {},
    ACCESSIBLE: {},
    createMMKV: native.createMMKV,
    getGenericPassword: async ({ service }: { service: string }) => {
        native.onRead.run()
        const code = native.faults.get(service)
        if (code) throw Object.assign(new Error('raw message'), { code })
        const password = native.keychain.get(service)
        return password ? { password } : false
    },
    setGenericPassword: native.setGenericPassword,
    resetGenericPassword: async ({ service }: { service: string }) => {
        native.keychain.delete(service)
        native.faults.delete(service)
        return true
    },
}))
vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) => Buffer.alloc(size, 3),
}))

import { readMasterKey } from '@algorandfoundation/react-native-keystore'
import {
    SNAPSHOT_MIN_AGE_MS,
    SNAPSHOT_MIN_LAUNCHES,
    resetSnapshotLaunchNotes,
    setMigrationOutcomeSink,
    snapshotLaunchesKeyFor,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { PERA_MIGRATIONS_MMKV_ID } from '../keystore/migrationsLedger'
import { KEYSTORE_SNAPSHOT_KEY } from '../keystore/migrations/keystoreSnapshot'
import {
    KeystoreMasterKeyError,
    clearKeystore,
    getKeystoreStore,
    getProvider,
    runKeystoreMaintenance,
} from '../singleton'

const LIVE = 'device-secret/live'
const DEVELOPER = 'device-secret/developer'
const BROKEN = 'E_CRYPTO_FAILED'
const UNAVAILABLE = 'E_KEYSTORE_ACCESS_ERROR'

const start = () =>
    runKeystoreMaintenance({ deriveKeygenSeed: entropy => entropy })

const secrets = () => getProvider().key.store.secrets!

const seal = (id: string) => secrets().put(new Uint8Array(32).fill(7), { id })

const sealWalletKey = (id: string) =>
    getProvider().key.store.generate({
        type: 'ed25519',
        algorithm: 'Ed25519',
        extractable: false,
        keyUsages: ['sign', 'verify'],
        params: { id },
    })

const storedKeys = () => [...native.records.keys()].sort()

const listedIds = () => getKeystoreStore().state.keys.map(({ id }) => id)

const pass = (name: string) => ({
    mechanism: 'keystore',
    migrationId: `keystore-maintenance/${name}`,
})

describe('start with a device secret in the key store', () => {
    const events: MigrationOutcomeEvent[] = []

    beforeEach(async () => {
        native.onRead.run = () => {}
        native.listing.isEmpty = false
        native.faults.clear()
        native.removeRecord.mockReset()
        await clearKeystore()
        native.removeRecord.mockClear()
        native.setGenericPassword.mockClear()
        // The singleton's own launch buffers revision events before any sink binds.
        setMigrationOutcomeSink(() => {})
        events.length = 0
        setMigrationOutcomeSink(event => events.push(event))
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    it('keeps the device secret when the master key reads', async () => {
        await seal(LIVE)

        await expect(start()).resolves.toBeDefined()

        expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        expect(events).toEqual([])
    })

    it.each([
        ['undecryptable', BROKEN],
        ['corrupt', '-26275'],
    ])(
        'removes the device secrets and the key when the key is %s',
        async (_fault, code) => {
            await seal(LIVE)
            await seal(DEVELOPER)
            native.faults.set('app-secret', code)

            await expect(start()).resolves.toBeDefined()

            expect(storedKeys()).toEqual([])
            expect(listedIds()).toEqual([])
            expect(native.keychain.size).toBe(0)
            expect(events).toEqual([
                {
                    ...pass('device-secret'),
                    operation: 'delete',
                    outcome: 'applied',
                },
                {
                    ...pass('master-key'),
                    operation: 'delete',
                    outcome: 'applied',
                },
            ])
        },
    )

    it('removes the device secret when every copy of the key is missing', async () => {
        await seal(LIVE)
        native.keychain.clear()

        await expect(start()).resolves.toBeDefined()

        expect(storedKeys()).toEqual([])
        expect(listedIds()).toEqual([])
        expect(events).toEqual([
            {
                ...pass('device-secret'),
                operation: 'delete',
                outcome: 'applied',
            },
        ])
    })

    it('keeps the device secret when the spare key brings the master key back', async () => {
        await seal(LIVE)
        const spare = await readMasterKey()
        native.keychain.clear()
        vi.spyOn(
            getProvider().passkeyAutofill,
            'readMasterKey',
        ).mockResolvedValueOnce(spare)

        await expect(start()).resolves.toBeDefined()

        expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        await expect(secrets().get(LIVE)).resolves.toEqual(
            new Uint8Array(32).fill(7),
        )
        expect(events).toEqual([
            {
                ...pass('master-key'),
                operation: 'restore',
                outcome: 'applied',
            },
        ])
    })

    it.each([
        ['ios', true],
        ['android', false],
    ] as const)(
        'when the spare key does not read on %s, keeps the device secret: %s',
        async (platform, isKept) => {
            await seal(LIVE)
            native.keychain.clear()
            vi.spyOn(
                getProvider().deviceInfo,
                'getDevicePlatform',
            ).mockReturnValue(platform)
            vi.spyOn(
                getProvider().passkeyAutofill,
                'readMasterKey',
            ).mockRejectedValueOnce(new Error('locked'))

            await expect(start()).resolves.toBeDefined()

            expect(storedKeys()).toEqual(
                isKept ? [`k/${LIVE}`, `m/${LIVE}`] : [],
            )
        },
    )

    it('keeps the device secret when the spare key opens it but cannot be stored', async () => {
        await seal(LIVE)
        const spare = await readMasterKey()
        native.keychain.clear()
        vi.spyOn(
            getProvider().passkeyAutofill,
            'readMasterKey',
        ).mockResolvedValueOnce(spare)
        native.setGenericPassword.mockRejectedValueOnce(new Error('full'))

        await expect(start()).resolves.toBeDefined()

        expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        expect(events).toEqual([
            {
                ...pass('master-key'),
                operation: 'run',
                outcome: 'deferred',
                reason: 'undecryptable',
            },
        ])
    })

    describe('when a start waits for the spare key', () => {
        const spareKeyRead = () =>
            vi.spyOn(getProvider().passkeyAutofill, 'readMasterKey')

        const startWithUnreadableSpare = async () => {
            await seal(LIVE)
            const spare = await readMasterKey()
            native.keychain.clear()
            vi.spyOn(
                getProvider().deviceInfo,
                'getDevicePlatform',
            ).mockReturnValue('ios')
            spareKeyRead().mockRejectedValue(new Error('locked'))
            await start()
            expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
            return spare
        }

        const startWithUnstorableSpare = async () => {
            await seal(LIVE)
            const spare = await readMasterKey()
            native.keychain.clear()
            spareKeyRead().mockImplementation(async () => Buffer.from(spare))
            native.setGenericPassword.mockRejectedValueOnce(new Error('full'))
            await start()
            expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        }

        afterEach(() => {
            vi.restoreAllMocks()
        })

        it('gives the device secret up for a wallet key while the spare key is unreadable', async () => {
            await startWithUnreadableSpare()
            native.setGenericPassword.mockClear()

            await sealWalletKey('wallet-key')

            expect(storedKeys()).toEqual(['k/wallet-key', 'm/wallet-key'])
            expect(listedIds()).toEqual(['wallet-key'])
            expect(native.setGenericPassword).toHaveBeenCalledTimes(1)
            expect(events.at(-1)).toEqual({
                ...pass('device-secret'),
                operation: 'delete',
                outcome: 'applied',
            })
            await expect(start()).resolves.toBeDefined()
        })

        it('keeps both when the spare key can be stored by then', async () => {
            await startWithUnstorableSpare()

            await sealWalletKey('wallet-key')

            expect(storedKeys()).toEqual([
                `k/${LIVE}`,
                'k/wallet-key',
                `m/${LIVE}`,
                'm/wallet-key',
            ])
            await expect(secrets().get(LIVE)).resolves.toEqual(
                new Uint8Array(32).fill(7),
            )
        })

        it('keeps both when the spare key reads by then', async () => {
            const spare = await startWithUnreadableSpare()
            spareKeyRead().mockImplementation(async () => Buffer.from(spare))

            await sealWalletKey('wallet-key')

            expect(storedKeys()).toHaveLength(4)
        })

        it('mints one key for wallet keys that are made at once', async () => {
            await startWithUnreadableSpare()
            native.setGenericPassword.mockClear()

            await Promise.all([
                getProvider().key.store.importSeed!(
                    new Uint8Array(32).fill(1),
                    { id: 'seed' },
                ),
                secrets().put(new Uint8Array(4), { id: 'pera.pinCode' }),
            ])

            expect(storedKeys()).toEqual([
                'k/pera.pinCode',
                'k/seed',
                'm/pera.pinCode',
                'm/seed',
            ])
        })

        it('does not give it up for another device secret', async () => {
            await startWithUnreadableSpare()

            await expect(seal(DEVELOPER)).rejects.toThrow()

            expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        })
    })

    it('seals a wallet key over a device secret that a wipe left behind', async () => {
        await seal(LIVE)
        native.keychain.clear()

        await sealWalletKey('wallet-key')

        expect(storedKeys()).toEqual(['k/wallet-key', 'm/wallet-key'])
    })

    it.each([
        ['broken', () => native.faults.set('app-secret', BROKEN)],
        ['missing', () => native.keychain.clear()],
    ])('can seal a new secret after a %s key', async (_state, lose) => {
        await seal(LIVE)
        lose()
        await start()
        native.setGenericPassword.mockClear()

        await seal(LIVE)

        expect(native.setGenericPassword).toHaveBeenCalledTimes(1)
        await expect(secrets().get(LIVE)).resolves.toEqual(
            new Uint8Array(32).fill(7),
        )
    })

    it.each([
        ['locked', '-25308'],
        ['unavailable', UNAVAILABLE],
        ['unknown', 'SOMETHING_ELSE'],
    ])(
        'starts without deleting or minting anything while the key is %s',
        async (reason, code) => {
            await seal(LIVE)
            const before = new Map(native.records)
            native.setGenericPassword.mockClear()
            native.faults.set('app-secret', code)

            await expect(start()).resolves.toBeDefined()
            await expect(seal(DEVELOPER)).rejects.toThrow()
            await expect(sealWalletKey('wallet-key')).rejects.toThrow()

            expect(native.records).toEqual(before)
            expect(native.keychain.size).toBe(1)
            expect(native.setGenericPassword).not.toHaveBeenCalled()
            expect(events).toEqual([
                {
                    ...pass('master-key'),
                    operation: 'run',
                    outcome: 'deferred',
                    reason,
                },
            ])

            native.faults.clear()
            await expect(secrets().get(LIVE)).resolves.toBeDefined()
        },
    )

    it('starts without deleting anything when one copy is broken and one may come back', async () => {
        await seal(LIVE)
        native.faults.set('app-secret-tee', BROKEN)
        native.faults.set('app-secret', UNAVAILABLE)

        await expect(start()).resolves.toBeDefined()

        expect(storedKeys()).toEqual([`k/${LIVE}`, `m/${LIVE}`])
        expect(native.keychain.size).toBe(1)
    })

    it.each([
        ['broken', () => native.faults.set('app-secret', BROKEN)],
        ['missing', () => native.keychain.clear()],
        ['locked', () => native.faults.set('app-secret', '-25308')],
    ])(
        'fails and deletes nothing when a wallet key sits next to the secret under a %s key',
        async (_state, lose) => {
            await seal(LIVE)
            await sealWalletKey('wallet-key')
            const before = new Map(native.records)
            lose()

            await expect(start()).rejects.toBeInstanceOf(KeystoreMasterKeyError)

            expect(before.size).toBe(4)
            expect(native.records).toEqual(before)
            expect(native.removeRecord).not.toHaveBeenCalled()
        },
    )

    it.each([
        ['device-secret'],
        ['device-secrets/x'],
        ['x/device-secret/live'],
    ])('fails and deletes nothing for the similar id %s', async id => {
        await seal(id)
        native.faults.set('app-secret', BROKEN)

        await expect(start()).rejects.toBeInstanceOf(KeystoreMasterKeyError)

        expect(storedKeys()).toEqual([`k/${id}`, `m/${id}`])
    })

    it('fails and deletes nothing when a flat sealed record is left', async () => {
        await seal(LIVE)
        native.records.set('flat-key', 'sealed')
        native.faults.set('app-secret', BROKEN)

        await expect(start()).rejects.toBeInstanceOf(KeystoreMasterKeyError)

        expect(storedKeys()).toEqual(['flat-key', `k/${LIVE}`, `m/${LIVE}`])
    })

    it('fails and deletes nothing when a wallet key is sealed during the key read', async () => {
        await seal(LIVE)
        native.faults.set('app-secret', BROKEN)
        native.onRead.run = () => {
            native.records.set('m/late-wallet-key', 'sealed')
        }

        await expect(start()).rejects.toBeInstanceOf(KeystoreMasterKeyError)

        expect(storedKeys()).toEqual([
            `k/${LIVE}`,
            `m/${LIVE}`,
            'm/late-wallet-key',
        ])
    })

    it('fails and keeps the master key when the storage reads empty after the check', async () => {
        await sealWalletKey('wallet-key')
        native.faults.set('app-secret', BROKEN)
        native.onRead.run = () => {
            native.listing.isEmpty = true
        }

        await expect(start()).rejects.toBeInstanceOf(KeystoreMasterKeyError)

        expect(storedKeys()).toEqual(['k/wallet-key', 'm/wallet-key'])
        expect(native.keychain.size).toBe(1)
    })

    describe('with a key store snapshot that is due', () => {
        const LAUNCHES_KEY = snapshotLaunchesKeyFor(KEYSTORE_SNAPSHOT_KEY)
        const notes = native.fileOf(PERA_MIGRATIONS_MMKV_ID)
        const countedBefore = String(SNAPSHOT_MIN_LAUNCHES - 1)

        beforeEach(async () => {
            resetSnapshotLaunchNotes()
            await seal(LIVE)
            notes.set(
                KEYSTORE_SNAPSHOT_KEY,
                JSON.stringify({
                    takenAt: Date.now() - 2 * SNAPSHOT_MIN_AGE_MS,
                    entries: { 'm/wallet-key': 'sealed' },
                }),
            )
            notes.set(LAUNCHES_KEY, countedBefore)
        })

        it('releases it on a start whose master key reads', async () => {
            await start()

            expect(notes.has(KEYSTORE_SNAPSHOT_KEY)).toBe(false)
        })

        it.each([
            ['locked', () => native.faults.set('app-secret', '-25308')],
            ['unavailable', () => native.faults.set('app-secret', UNAVAILABLE)],
            [
                'unknown',
                () => native.faults.set('app-secret', 'SOMETHING_ELSE'),
            ],
            ['broken', () => native.faults.set('app-secret', BROKEN)],
            ['missing', () => native.keychain.clear()],
        ])(
            'keeps it and does not count the launch under a %s key',
            async (_state, lose) => {
                lose()

                await expect(start()).resolves.toBeDefined()

                expect(notes.has(KEYSTORE_SNAPSHOT_KEY)).toBe(true)
                expect(notes.get(LAUNCHES_KEY)).toBe(countedBefore)
            },
        )
    })

    it('reports a failed delete and still starts', async () => {
        await seal(LIVE)
        native.faults.set('app-secret', BROKEN)
        native.removeRecord.mockImplementation(() => {
            throw new Error('disk full')
        })

        await expect(start()).resolves.toBeDefined()

        expect(native.keychain.size).toBe(1)
        expect(events).toEqual([
            {
                ...pass('device-secret'),
                operation: 'delete',
                outcome: 'failed',
                reason: 'threw',
            },
        ])
    })
})
