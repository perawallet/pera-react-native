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

import { DEFAULT_LEDGER_KEY } from '@algorandfoundation/provider-migrations'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPAIRS_MODULE_ID } from '../migrations/moduleIds'

const phone = vi.hoisted(() => {
    const files = new Map<string, Map<string, string>>()
    const calls: string[] = []
    const file = (id: string) => {
        if (!files.has(id)) files.set(id, new Map())
        return files.get(id)!
    }
    return {
        files,
        calls,
        createMMKV: (config: { id: string; recoveryStrategy?: string }) => {
            const { id, recoveryStrategy } = config
            calls.push(`open:${id}:${recoveryStrategy}`)
            return {
                getString: (key: string) => file(id).get(key),
                set: (key: string, value: string) => file(id).set(key, value),
                remove: (key: string) => file(id).delete(key),
                getAllKeys: () => [...file(id).keys()],
                clearAll: () => file(id).clear(),
                trim: () => undefined,
            }
        },
        keychain: {
            ACCESSIBLE: {},
            ACCESS_CONTROL: {},
            SECURITY_LEVEL: {},
            STORAGE_TYPE: {},
            getGenericPassword: async () => false,
            resetGenericPassword: async () => true,
        },
    }
})

// The package's `react-native-mmkv` and `react-native-keychain` imports resolve
// to one stub file, so each mock answers for both.
vi.mock('react-native-keychain', () => ({
    ...phone.keychain,
    createMMKV: phone.createMMKV,
}))
vi.mock('react-native-mmkv', () => ({
    ...phone.keychain,
    createMMKV: phone.createMMKV,
}))
vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) =>
        globalThis.crypto.getRandomValues(new Uint8Array(size)),
}))

const native = {
    preserveIfDamaged: vi.fn(),
    discardPreserved: vi.fn(),
    forgetDamage: vi.fn(),
}

const installNative = (statusOf: (id: string) => string) => {
    native.preserveIfDamaged.mockImplementation((id: string) => {
        phone.calls.push(`check:${id}`)
        return { status: statusOf(id) }
    })
    vi.stubGlobal('expo', { modules: { PeraKeyValueIntegrity: native } })
}

const launch = async () => {
    vi.resetModules()
    const shared = await import('@perawallet/wallet-core-shared')
    const sink = vi.fn()
    shared.setMigrationOutcomeSink(sink)
    const maintenance = await import('../maintenance')
    const { peraMigrationNoteStore } = await import('../migrationsLedger')
    peraMigrationNoteStore()
    return { maintenance, sink }
}

const LEDGER = JSON.stringify({ preflight: 2, [REPAIRS_MODULE_ID]: 9 })

const FILES = [
    'keystore-generation',
    'keystore-generation-copy',
    'keystore',
    'pera-provider-migrations',
]

describe('keystore files', () => {
    beforeEach(() => {
        phone.files.clear()
        phone.calls.length = 0
        vi.clearAllMocks()
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('checks each file before MMKV opens it, with recovery on', async () => {
        installNative(() => 'intact')

        const { sink } = await launch()

        expect(phone.calls).toEqual(
            FILES.flatMap(id => [`check:${id}`, `open:${id}:recover-on-error`]),
        )
        expect(sink).not.toHaveBeenCalled()
    })

    it('checks and recovers the file of a replacement keystore too', async () => {
        installNative(() => 'intact')
        phone.files.set(
            'keystore-generation',
            new Map([
                ['current', '2'],
                ['latest', '2'],
            ]),
        )

        await launch()

        expect(phone.calls).toContain('check:keystore-2')
        expect(phone.calls).toContain('open:keystore-2:recover-on-error')
        expect(phone.calls.indexOf('check:keystore-2')).toBeLessThan(
            phone.calls.indexOf('open:keystore-2:recover-on-error'),
        )
    })

    it('trusts the intact pointer over a recovered one', async () => {
        installNative(id =>
            id === 'keystore-generation' ? 'preserved' : 'intact',
        )
        phone.files.set('keystore-generation', new Map([['current', '1']]))
        phone.files.set('keystore-generation-copy', new Map([['current', '2']]))

        await launch()

        expect(phone.calls).toContain('open:keystore-2:recover-on-error')
        expect(phone.files.get('keystore-generation')?.get('current')).toBe('2')
    })

    it.each([
        ['preserved', ['m/other'], true],
        ['preserved', ['m/other', 'k/pin', 'm/pin'], false],
        ['preserved', ['m/other', 'm/pin'], true],
        ['preserved', ['m/other', 'k/pin'], true],
        ['preserved', [], true],
        ['intact', ['m/other'], false],
    ] as const)(
        'says whether a %s keystore holding %j may have lost a key',
        async (status, records, expected) => {
            installNative(id => (id === 'keystore' ? status : 'intact'))
            phone.files.set(
                'keystore',
                new Map(
                    records.map(key => [
                        key,
                        JSON.stringify({ id: key.slice('k/'.length) }),
                    ]),
                ),
            )

            const { maintenance } = await launch()

            expect(maintenance.mayHaveLostKeyMaterial('pin')).toBe(expected)
        },
    )

    it('never opens a damaged keystore that has no copy, and stops the migrations', async () => {
        installNative(() => 'intact')
        native.preserveIfDamaged.mockImplementation((id: string) => {
            if (id === 'keystore') throw new Error('disk full')
            return { status: 'intact' }
        })

        await launch()
        const { createPeraMigrationLedger } =
            await import('../migrationsLedger')
        const { storage } =
            await import('@algorandfoundation/react-native-keystore')

        expect(phone.calls).not.toContain('open:keystore:recover-on-error')
        expect(storage.getString('k/seed')).toBeUndefined()
        for (const use of [
            () => storage.getAllKeys(),
            () => storage.set('k/seed', '{}'),
            () => storage.remove('k/seed'),
            () => storage.clearAll(),
        ]) {
            expect(use).toThrow('not opened')
        }
        expect(phone.calls).toContain(
            'open:pera-provider-migrations:recover-on-error',
        )
        await expect(createPeraMigrationLedger().read()).rejects.toThrow(
            'not copied aside',
        )
    })

    it('reports a damaged keystore that was copied aside, once', async () => {
        installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))

        const { maintenance, sink } = await launch()
        await maintenance.isEarlierKeystoreReadable()

        expect(sink).toHaveBeenCalledExactlyOnceWith({
            mechanism: 'persisted-store',
            migrationId: 'key-value-file/keystore',
            operation: 'run',
            outcome: 'deferred',
            reason: 'corrupt',
        })
    })

    it('reports a keystore whose copy failed', async () => {
        installNative(id => {
            if (id === 'keystore') throw new Error('copy failed')
            return 'intact'
        })

        const { sink } = await launch()

        expect(sink).toHaveBeenCalledExactlyOnceWith({
            mechanism: 'persisted-store',
            migrationId: 'key-value-file/keystore',
            operation: 'run',
            outcome: 'failed',
            reason: 'write-failed',
        })
    })

    it('opens with recovery when the native module is missing', async () => {
        const { sink } = await launch()

        expect(phone.calls).toEqual(
            FILES.map(id => `open:${id}:recover-on-error`),
        )
        expect(sink).not.toHaveBeenCalled()
    })

    it('removes the copies of every generation in a wipe', async () => {
        installNative(() => 'intact')
        phone.files.set(
            'keystore-generation',
            new Map([
                ['current', '2'],
                ['latest', '2'],
            ]),
        )
        const { maintenance } = await launch()

        await maintenance.wipeKeystoreStorage()

        expect(native.discardPreserved.mock.calls.flat()).toEqual([
            'keystore',
            'keystore-2',
            'pera-provider-migrations',
            'pera-provider-migrations-2',
            'keystore-generation',
            'keystore-generation-copy',
        ])
    })

    it.each([
        [['flat'], undefined],
        [['k/seed', 'flat'], '{"preflight":2}'],
        [['k/seed'], LEDGER],
        [[], LEDGER],
    ])(
        'runs again only the migrations that recovery undid (%j)',
        async (records, expected) => {
            installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))
            phone.files.set(
                'keystore',
                new Map(records.map(key => [key, '{}'])),
            )
            phone.files.set(
                'pera-provider-migrations',
                new Map([[DEFAULT_LEDGER_KEY, LEDGER]]),
            )

            await launch()

            expect(
                phone.files
                    .get('pera-provider-migrations')
                    ?.get(DEFAULT_LEDGER_KEY),
            ).toBe(expected)
        },
    )

    it('counts a key as lost when its metadata names another one', async () => {
        installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))
        phone.files.set(
            'keystore',
            new Map([
                ['k/pin', '{"id":"pon"}'],
                ['m/pin', '{}'],
            ]),
        )

        const { maintenance } = await launch()

        expect(maintenance.mayHaveLostKeyMaterial('pin')).toBe(true)
    })

    it('remembers the damage until told to forget it', async () => {
        installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))
        phone.files.set('keystore', new Map([['m/other', '{}']]))
        await launch()
        installNative(() => 'intact')

        const { maintenance } = await launch()

        expect(maintenance.mayHaveLostKeyMaterial('pin')).toBe(true)
        maintenance.forgetKeystoreDamage()
        expect(maintenance.mayHaveLostKeyMaterial('pin')).toBe(false)
    })

    it('has the native side remember a damaged keystore until told to forget it', async () => {
        installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))

        const { maintenance } = await launch()

        expect(native.preserveIfDamaged).toHaveBeenCalledWith('keystore', true)
        expect(native.preserveIfDamaged).toHaveBeenCalledWith(
            'keystore-generation',
            false,
        )
        expect(native.forgetDamage).not.toHaveBeenCalled()
        maintenance.forgetKeystoreDamage()
        expect(native.forgetDamage).toHaveBeenCalledExactlyOnceWith('keystore')
    })

    it('drops only the key details that do not parse from a damaged keystore', async () => {
        const records = new Map([
            ['k/whole', '{"id":"whole"}'],
            ['k/broken', '{"id":"bro'],
            ['k/badBytes', '{"id":"badBytes","publicKey":{"$u8":"A@=="}}'],
            ['m/broken', 'sealed'],
        ])
        phone.files.set('keystore', new Map(records))
        installNative(() => 'intact')
        await launch()
        expect(phone.files.get('keystore')?.size).toBe(4)

        installNative(id => (id === 'keystore' ? 'preserved' : 'intact'))
        await launch()

        expect([...phone.files.get('keystore')!.keys()]).toEqual([
            'k/whole',
            'm/broken',
        ])
    })

    it('wipes another damaged keystore that has no copy', async () => {
        installNative(id => {
            if (id === 'keystore') throw new Error('disk full')
            return 'intact'
        })
        phone.files.set(
            'keystore-generation',
            new Map([
                ['current', '2'],
                ['latest', '2'],
            ]),
        )
        phone.files.set('keystore', new Map([['m/other', '{}']]))
        const { maintenance } = await launch()

        await maintenance.wipeKeystoreStorage()

        expect(phone.files.get('keystore')?.size).toBe(0)
    })

    it('finishes the wipe when a copy cannot be removed', async () => {
        installNative(() => 'intact')
        native.discardPreserved.mockImplementation(() => {
            throw new Error('busy')
        })
        const { maintenance } = await launch()

        await expect(maintenance.wipeKeystoreStorage()).resolves.toBeUndefined()
        expect(native.discardPreserved).toHaveBeenCalledTimes(4)
    })
})
