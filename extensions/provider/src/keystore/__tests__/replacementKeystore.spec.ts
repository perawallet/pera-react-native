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

import { beforeEach, describe, expect, it, vi } from 'vitest'

// One phone: its MMKV files and Keychain outlive a restart, the modules don't.
const phone = vi.hoisted(() => {
    const files = new Map<string, Map<string, string>>()
    const keychain = new Map<string, string>()
    const state = { writesLeft: Infinity, unreadable: new Set<string>() }
    const file = (id: string) => {
        if (!files.has(id)) files.set(id, new Map())
        return files.get(id)!
    }
    return {
        files,
        file,
        keychain,
        state,
        createMMKV: ({ id }: { id: string }) => ({
            getString: (key: string) => file(id).get(key),
            set: (key: string, value: string) => {
                if (state.writesLeft <= 0) throw new Error('killed')
                state.writesLeft -= 1
                file(id).set(key, value)
            },
            remove: (key: string) => file(id).delete(key),
            getAllKeys: () => [...file(id).keys()],
            clearAll: () => file(id).clear(),
            trim: () => undefined,
        }),
        keychainApi: {
            ACCESSIBLE: {},
            ACCESS_CONTROL: {},
            SECURITY_LEVEL: {},
            STORAGE_TYPE: {},
            getGenericPassword: async ({ service }: { service: string }) => {
                if (state.unreadable.has(service)) {
                    throw Object.assign(new Error('x'), {
                        code: 'E_CRYPTO_FAILED',
                    })
                }
                const password = keychain.get(service)
                return password === undefined ? false : { password }
            },
            setGenericPassword: async (
                _user: string,
                password: string,
                { service }: { service: string },
            ) => {
                state.unreadable.delete(service)
                keychain.set(service, password)
                return true
            },
            resetGenericPassword: async ({ service }: { service: string }) => {
                state.unreadable.delete(service)
                keychain.delete(service)
                return true
            },
        },
    }
})

// The package's `react-native-mmkv` and `react-native-keychain` imports resolve
// to one stub file, so each mock answers for both.
vi.mock('react-native-keychain', () => ({
    ...phone.keychainApi,
    createMMKV: phone.createMMKV,
}))
vi.mock('react-native-mmkv', () => ({
    ...phone.keychainApi,
    createMMKV: phone.createMMKV,
}))
vi.mock('react-native-quick-crypto', () => ({
    subtle: globalThis.crypto.subtle,
    randomBytes: (size: number) =>
        globalThis.crypto.getRandomValues(new Uint8Array(size)),
}))

const launch = async () => {
    vi.resetModules()
    phone.state.writesLeft = Infinity
    const keystore = await import('@algorandfoundation/react-native-keystore')
    const maintenance = await import('../maintenance')
    const seal = async (id: string, secret: string) => {
        const key =
            keystore.storage.getAllKeys().length === 0
                ? await keystore.createMasterKey()
                : await keystore.readMasterKey()
        keystore.storage.set(
            `m/${id}`,
            await keystore.sealData(
                globalThis.crypto.subtle,
                key,
                Buffer.from(secret).toString('base64'),
            ),
        )
        keystore.storage.set(`k/${id}`, JSON.stringify({ id }))
    }
    const open = async (id: string) => {
        const opened = await keystore.openData(
            globalThis.crypto.subtle,
            await keystore.readMasterKey(),
            keystore.storage.getString(`m/${id}`)!,
        )
        return Buffer.from(opened, 'base64').toString()
    }
    return { keystore, maintenance, seal, open }
}

const contentsOf = (id: string) => Object.fromEntries(phone.file(id))

/** A wallet whose key was lost, on its second store. Returns the lost key. */
const continueWithoutKey = async () => {
    const first = await launch()
    await first.seal('seed-1', 'old seed')
    first.keystore.storage.set('k/child-1', '{"id":"child-1"}')
    await first.seal('pera.pinCode', 'old pin')
    const lostKey = phone.keychain.get('app-secret')!
    phone.keychain.delete('app-secret')

    const broken = await launch()
    expect(broken.maintenance.openReplacementKeystore()).toBe(true)
    return lostKey
}

beforeEach(() => {
    phone.files.clear()
    phone.keychain.clear()
    phone.state.unreadable.clear()
    phone.state.writesLeft = Infinity
})

describe('second keystore', () => {
    it('uses the names of every released version until one is opened', async () => {
        const { seal, maintenance } = await launch()
        await seal('seed-1', 'seed')

        expect(maintenance.isReplacementKeystore()).toBe(false)
        expect([...phone.keychain.keys()]).toEqual(['app-secret'])
        expect(Object.keys(contentsOf('keystore'))).toEqual([
            'm/seed-1',
            'k/seed-1',
        ])
    })

    it('changes nothing in the store it replaces', async () => {
        await continueWithoutKey()
        const before = contentsOf('keystore')

        const { seal, open, maintenance } = await launch()
        await seal('pera.pinCode', 'new pin')
        await seal('seed-2', 'new seed')

        expect(maintenance.isReplacementKeystore()).toBe(true)
        expect(await open('seed-2')).toBe('new seed')
        expect(contentsOf('keystore')).toEqual(before)
        expect(phone.keychain.has('app-secret')).toBe(false)
        expect(phone.keychain.has('app-secret-2')).toBe(true)
    })

    it('keeps the first store when the switch away from it stops at any write', async () => {
        for (const writes of [0, 1, 2, 3, 4]) {
            phone.files.clear()
            const { maintenance } = await launch()
            phone.state.writesLeft = writes

            expect(() => maintenance.openReplacementKeystore()).toThrow()

            expect((await launch()).keystore.KEYSTORE_GENERATION).toBe(1)
        }
    })

    it('opens the same second store when asked twice', async () => {
        await continueWithoutKey()
        const files = [...phone.files.keys()].filter(id =>
            id.startsWith('keystore-generation'),
        )
        files.forEach(id => phone.files.delete(id))

        const { maintenance } = await launch()
        maintenance.openReplacementKeystore()
        maintenance.openReplacementKeystore()

        const { keystore } = await launch()
        expect(keystore.KEYSTORE_GENERATION).toBe(2)
    })

    it('stays on the second store when one copy of the choice is lost', async () => {
        await continueWithoutKey()
        phone.files.delete('keystore-generation')

        const { maintenance } = await launch()

        expect(maintenance.isReplacementKeystore()).toBe(true)
    })

    it('discards only its own unreadable key, never an earlier one', async () => {
        const lostKey = await continueWithoutKey()
        phone.keychain.set('app-secret', lostKey)
        phone.keychain.set('app-secret-2', 'aa'.repeat(32))
        phone.state.unreadable.add('app-secret-2')

        const { maintenance } = await launch()

        expect(await maintenance.discardUnreadableMasterKey()).toBe(true)
        expect(phone.keychain.get('app-secret')).toBe(lostKey)
        expect(phone.keychain.has('app-secret-2')).toBe(false)
    })
})

describe('a damaged PIN record', () => {
    it.each([
        ['preserved', 'opens', false],
        ['preserved', 'does not open', true],
        ['intact', 'does not open', false],
    ])(
        'in a %s keystore whose record %s is damaged: %s',
        async (status, state, expected) => {
            const { seal } = await launch()
            await seal('pera.pinCode', 'pin')
            if (state !== 'opens') {
                const file = phone.file('keystore')
                const { iv, content } = JSON.parse(file.get('m/pera.pinCode')!)
                const first = content[0] === 'A' ? 'B' : 'A'
                file.set(
                    'm/pera.pinCode',
                    JSON.stringify({ iv, content: first + content.slice(1) }),
                )
            }
            vi.stubGlobal('expo', {
                modules: {
                    PeraKeyValueIntegrity: {
                        preserveIfDamaged: (id: string) => ({
                            status: id === 'keystore' ? status : 'intact',
                        }),
                    },
                },
            })

            const { maintenance } = await launch()
            const { peraMigrationNoteStore } =
                await import('../migrationsLedger')
            peraMigrationNoteStore()

            expect(await maintenance.isKeyMaterialDamaged('pera.pinCode')).toBe(
                expected,
            )
            vi.unstubAllGlobals()
        },
    )
})

describe('return to the earlier keystore', () => {
    const addNewWallet = async () => {
        const { seal } = await launch()
        await seal('pera.pinCode', 'new pin')
        await seal('seed-2', 'new seed')
    }

    it('is not offered while the earlier key is still missing', async () => {
        await continueWithoutKey()
        await addNewWallet()

        const { maintenance } = await launch()

        expect(await maintenance.isEarlierKeystoreReadable()).toBe(false)
        expect(await maintenance.returnToEarlierKeystore()).toBe(false)
    })

    it('still knows after the return that damage took the earlier PIN', async () => {
        const lostKey = await continueWithoutKey()
        phone.keychain.set('app-secret', lostKey)
        phone.file('keystore').delete('k/pera.pinCode')
        phone.file('keystore').delete('m/pera.pinCode')
        vi.stubGlobal('expo', {
            modules: {
                PeraKeyValueIntegrity: {
                    preserveIfDamaged: (id: string) => ({
                        status: id === 'keystore' ? 'preserved' : 'intact',
                    }),
                },
            },
        })
        const second = await launch()
        await second.seal('pera.pinCode', 'new pin')
        expect(second.maintenance.mayHaveLostKeyMaterial('pera.pinCode')).toBe(
            false,
        )
        expect(await second.maintenance.returnToEarlierKeystore()).toBe(true)
        vi.unstubAllGlobals()

        const { keystore, maintenance } = await launch()

        expect(keystore.KEYSTORE_GENERATION).toBe(1)
        expect(maintenance.mayHaveLostKeyMaterial('pera.pinCode')).toBe(true)
    })

    it('is not offered for a key that opens none of the earlier records', async () => {
        await continueWithoutKey()
        phone.keychain.set('app-secret', 'cc'.repeat(32))

        const { maintenance } = await launch()

        expect(await maintenance.isEarlierKeystoreReadable()).toBe(false)
    })

    it('brings the new wallets along and keeps the earlier PIN', async () => {
        const lostKey = await continueWithoutKey()
        const before = contentsOf('keystore')
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)

        const second = await launch()
        expect(await second.maintenance.isEarlierKeystoreReadable()).toBe(true)
        expect(await second.maintenance.returnToEarlierKeystore()).toBe(true)

        const { open, maintenance } = await launch()
        expect(maintenance.isReplacementKeystore()).toBe(false)
        expect(await open('seed-1')).toBe('old seed')
        expect(await open('seed-2')).toBe('new seed')
        expect(await open('pera.pinCode')).toBe('old pin')
        expect(contentsOf('keystore')).toMatchObject(before)
    })

    it('works before anything was stored in the second store', async () => {
        const lostKey = await continueWithoutKey()
        phone.keychain.set('app-secret', lostKey)

        const second = await launch()
        expect(await second.maintenance.returnToEarlierKeystore()).toBe(true)

        expect(await (await launch()).open('seed-1')).toBe('old seed')
    })

    it('loses nothing when the app is killed at any write', async () => {
        for (let writes = 0; writes < 10; writes += 1) {
            phone.files.clear()
            phone.keychain.clear()
            const lostKey = await continueWithoutKey()
            const before = contentsOf('keystore')
            await addNewWallet()
            phone.keychain.set('app-secret', lostKey)

            const killed = await launch()
            phone.state.writesLeft = writes
            await killed.maintenance
                .returnToEarlierKeystore()
                .catch(() => undefined)

            const next = await launch()
            if (next.maintenance.isReplacementKeystore()) {
                expect(await next.open('seed-2')).toBe('new seed')
                expect(await next.maintenance.returnToEarlierKeystore()).toBe(
                    true,
                )
            }
            const { open } = await launch()
            expect(await open('seed-1')).toBe('old seed')
            expect(await open('seed-2')).toBe('new seed')
            expect(await open('pera.pinCode')).toBe('old pin')
            expect(contentsOf('keystore')).toMatchObject(before)
        }
    }, 30_000)

    it('goes back without a damaged record, which stays in its store', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)
        const damaged = '{"iv":"AA==","content":"AA=="}'
        phone.file('keystore-2').set('m/seed-3', damaged)
        phone.file('keystore-2').set('k/seed-3', '{"id":"seed-3"}')

        const second = await launch()
        expect(await second.maintenance.returnToEarlierKeystore()).toBe(true)

        const { open, keystore } = await launch()
        expect(await open('seed-1')).toBe('old seed')
        expect(await open('seed-2')).toBe('new seed')
        expect(keystore.storage.getString('k/seed-3')).toBeUndefined()
        expect(phone.file('keystore-2').get('m/seed-3')).toBe(damaged)
    })

    it('stays when its own key opens none of the new wallets', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)
        phone.keychain.set('app-secret-2', 'cc'.repeat(32))

        const { maintenance } = await launch()
        await expect(maintenance.returnToEarlierKeystore()).rejects.toThrow()

        expect((await launch()).maintenance.isReplacementKeystore()).toBe(true)
    })

    it('stays on the second store when the switch fails part-way', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)

        // The first try stops after the wallet's two records, and the second between
        // the two files that store the choice.
        for (const writes of [2, 1]) {
            const { maintenance } = await launch()
            phone.state.writesLeft = writes
            await maintenance.returnToEarlierKeystore().catch(() => undefined)
            expect((await launch()).keystore.KEYSTORE_GENERATION).toBe(2)
        }
    })

    it('leaves the cloud backup and card secrets of the closed store behind', async () => {
        const lostKey = await continueWithoutKey()
        const { seal } = await launch()
        await seal('cloud-backup/k-enc', 'new backup')
        await seal('baanx-access-token', 'new session')
        await seal('seed-2', 'new seed')
        phone.keychain.set('app-secret', lostKey)

        const second = await launch()
        expect(await second.maintenance.returnToEarlierKeystore()).toBe(true)

        const { keystore } = await launch()
        const keys = keystore.storage.getAllKeys()
        expect(keys).toContain('m/seed-2')
        expect(keys).not.toContain('m/cloud-backup/k-enc')
        expect(keys).not.toContain('m/baanx-access-token')
    })

    it('takes along a wallet added while it copies', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)

        const second = await launch()
        const returning = second.maintenance.returnToEarlierKeystore()
        await second.seal('seed-3', 'late seed')
        expect(await returning).toBe(true)

        expect(await (await launch()).open('seed-3')).toBe('late seed')
    })

    it('brings the wallets of every store when all keys read again', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        const secondKey = phone.keychain.get('app-secret-2')!
        phone.keychain.delete('app-secret-2')
        ;(await launch()).maintenance.openReplacementKeystore()
        await (await launch()).seal('seed-3', 'third seed')
        phone.keychain.set('app-secret', lostKey)
        phone.keychain.set('app-secret-2', secondKey)

        for (const generation of [2, 1]) {
            const { maintenance } = await launch()
            expect(await maintenance.isEarlierKeystoreReadable()).toBe(true)
            expect(await maintenance.returnToEarlierKeystore()).toBe(true)
            expect((await launch()).keystore.KEYSTORE_GENERATION).toBe(
                generation,
            )
        }

        const { open } = await launch()
        expect(await open('seed-1')).toBe('old seed')
        expect(await open('seed-2')).toBe('new seed')
        expect(await open('seed-3')).toBe('third seed')
        expect(await open('pera.pinCode')).toBe('old pin')
    })

    it('goes back past a store whose key was lost too', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.delete('app-secret-2')
        ;(await launch()).maintenance.openReplacementKeystore()
        phone.keychain.set('app-secret', lostKey)

        const third = await launch()
        expect(third.keystore.KEYSTORE_GENERATION).toBe(3)
        expect(await third.maintenance.returnToEarlierKeystore()).toBe(true)

        expect((await launch()).keystore.KEYSTORE_GENERATION).toBe(1)
    })

    it('adds the keys of a store it had to skip once they read again', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        const secondKey = phone.keychain.get('app-secret-2')!
        phone.keychain.delete('app-secret-2')
        ;(await launch()).maintenance.openReplacementKeystore()
        await (await launch()).seal('seed-3', 'third seed')
        phone.keychain.set('app-secret', lostKey)
        await (await launch()).maintenance.returnToEarlierKeystore()

        const waiting = await launch()
        expect(waiting.keystore.KEYSTORE_GENERATION).toBe(1)
        expect(await waiting.maintenance.isEarlierKeystoreReadable()).toBe(
            false,
        )

        phone.keychain.set('app-secret-2', secondKey)
        const { maintenance } = await launch()
        expect(await maintenance.isEarlierKeystoreReadable()).toBe(true)
        expect(await maintenance.returnToEarlierKeystore()).toBe(true)

        const { keystore, open, ...last } = await launch()
        expect(keystore.KEYSTORE_GENERATION).toBe(1)
        expect(await open('seed-1')).toBe('old seed')
        expect(await open('seed-2')).toBe('new seed')
        expect(await open('seed-3')).toBe('third seed')
        expect(await open('pera.pinCode')).toBe('old pin')

        // A wallet removed from here on must not be offered back.
        keystore.storage.remove('m/seed-2')
        keystore.storage.remove('k/seed-2')
        expect(await last.maintenance.isEarlierKeystoreReadable()).toBe(false)
    })

    it('keeps the choice when one file is lost after a switch stopped between them', async () => {
        const lostKey = await continueWithoutKey()
        await addNewWallet()
        phone.keychain.set('app-secret', lostKey)
        const { keystore } = await launch()
        phone.state.writesLeft = 1
        expect(() => keystore.selectKeystoreGeneration(1)).toThrow()
        expect(phone.file('keystore-generation-copy').get('current')).toBe('1')

        await launch()
        phone.files.delete('keystore-generation')

        expect((await launch()).keystore.KEYSTORE_GENERATION).toBe(2)
        expect(contentsOf('keystore-generation')).toEqual(
            contentsOf('keystore-generation-copy'),
        )
    })
})

describe('wipe with a second keystore', () => {
    it.each([1, 2])('leaves no store or key behind from store %i', async at => {
        const lostKey = await continueWithoutKey()
        const second = await launch()
        await second.seal('seed-2', 'new seed')
        phone.keychain.set('app-secret', lostKey)
        phone.file('pera-provider-migrations').set('snapshot', 'sealed')
        phone.file('pera-provider-migrations-2').set('snapshot', 'sealed')
        if (at === 1) await second.maintenance.returnToEarlierKeystore()

        const { keystore, maintenance } = await launch()
        expect(keystore.KEYSTORE_GENERATION).toBe(at)
        await maintenance.wipeKeystoreStorage()

        expect(contentsOf('keystore')).toEqual({})
        expect(contentsOf('keystore-2')).toEqual({})
        expect(phone.keychain.size).toBe(0)
        // The active store's own notes go through `clearKeystoreSnapshots`.
        expect(
            contentsOf(
                at === 1
                    ? 'pera-provider-migrations-2'
                    : 'pera-provider-migrations',
            ),
        ).toEqual({})
    })
})

describe('recoverMasterKeyFromSpare', () => {
    const loseKey = async () => {
        const { seal } = await launch()
        await seal('seed-1', 'seed one')
        await seal('seed-2', 'seed two')
        const key = phone.keychain.get('app-secret')!
        phone.keychain.delete('app-secret')
        return Uint8Array.from(Buffer.from(key, 'hex'))
    }

    it('puts back a spare that opens every record, for this launch and the next', async () => {
        const spare = await loseKey()
        const { keystore, maintenance, open } = await launch()
        await keystore.readMasterKey().catch(() => undefined)

        expect(
            await maintenance.recoverMasterKeyFromSpare(
                async () => spare,
                ['missing'],
            ),
        ).toBe('restored')

        expect(await open('seed-1')).toBe('seed one')
        expect(await (await launch()).open('seed-2')).toBe('seed two')
        expect(spare.every(byte => byte === 0)).toBe(true)
    })

    it.each([
        ['missing', 'restored-some'],
        ['undecryptable', 'opens-some'],
    ] as const)(
        'with a damaged record and a %s key answers %s',
        async (fault, outcome) => {
            const spare = await loseKey()
            phone
                .file('keystore')
                .set('m/bad', '{"iv":"AA==","content":"AA=="}')
            const { maintenance } = await launch()

            expect(
                await maintenance.recoverMasterKeyFromSpare(
                    async () => spare,
                    [fault],
                ),
            ).toBe(outcome)
            expect(phone.keychain.has('app-secret-tee')).toBe(
                outcome === 'restored-some',
            )
        },
    )

    it('stores nothing for a spare that opens nothing', async () => {
        await loseKey()
        const { maintenance } = await launch()

        expect(
            await maintenance.recoverMasterKeyFromSpare(
                async () => new Uint8Array(32).fill(7),
                ['missing'],
            ),
        ).toBe('opens-none')
        expect(phone.keychain.size).toBe(0)
    })

    it('tells an absent spare from one that could not be read', async () => {
        await loseKey()
        const { maintenance } = await launch()

        expect(
            await maintenance.recoverMasterKeyFromSpare(
                async () => null,
                ['missing'],
            ),
        ).toBe('absent')
        expect(
            await maintenance.recoverMasterKeyFromSpare(async () => {
                throw new Error('locked')
            }, ['missing']),
        ).toBe('unreadable')
    })
})

describe('readMasterKeyStatus', () => {
    it('sees a restored key that was missing a moment ago', async () => {
        const { seal } = await launch()
        await seal('seed-1', 'seed one')
        phone.keychain.delete('app-secret')
        const { maintenance } = await launch()
        expect((await maintenance.readMasterKeyStatus()).result.status).toBe(
            'absent',
        )

        phone.keychain.set('app-secret-tee', 'aa'.repeat(32))

        expect((await maintenance.readMasterKeyStatus()).result.status).toBe(
            'read',
        )
    })
})

describe('nameInKeystore', () => {
    it('keeps the released name for the first store and lists every one', async () => {
        expect((await launch()).maintenance.nameInKeystore('backup')).toBe(
            'backup',
        )
        await continueWithoutKey()

        const { maintenance } = await launch()

        expect(maintenance.nameInKeystore('backup')).toBe('backup-2')
        expect(maintenance.namesInEveryKeystore('backup')).toEqual([
            'backup',
            'backup-2',
        ])
    })
})

describe('createMasterKey', () => {
    it('gives two first writes the same key', async () => {
        const { keystore } = await launch()

        const [first, second] = await Promise.all([
            keystore.createMasterKey(),
            keystore.createMasterKey(),
        ])

        expect(first.equals(second)).toBe(true)
        expect(phone.keychain.get('app-secret')).toBe(first.toString('hex'))
    })
})
