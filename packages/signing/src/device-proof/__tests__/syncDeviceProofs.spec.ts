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
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    ensureDeviceSecret,
    readDeviceSecretHash,
    registerDevice,
    runInRegistrationQueue,
    useDeviceStore,
    withRegistrationsPaused,
} from '@perawallet/wallet-core-device'
import { logger } from '@perawallet/wallet-core-shared'
import { ledgerAccount } from '../../__tests__/accounts'
import { syncDeviceProofs } from '../syncDeviceProofs'
import { addKey, keystore, lockedError } from './fakeProvider'
import {
    answer,
    DEVICE,
    gate,
    HARDWARE_KEY,
    holdRequest,
    holds,
    keysSent,
    makeKeys,
    OTHER_HASH,
    registrationState,
    resetRig,
    routesSent,
    server,
    setHardwareProof,
} from './proofRig'

vi.mock('@perawallet/wallet-extension-provider', async () =>
    (await import('./fakeProvider')).createProviderMock(),
)

const SECRET_ID = 'device-secret/live'
const SKIPPED = { outcome: 'skipped', provenCount: 0, mustReplaceDevice: false }
const INCOMPLETE = { ...SKIPPED, outcome: 'incomplete' }
const COMPLETE = { ...SKIPPED, outcome: 'complete' }

const holdAccounts = (count: number) =>
    useAccountsStore.setState({
        accounts: [...makeKeys(count).accounts, ledgerAccount('LEDGER')],
    })

const loseSecret = () => {
    keystore.secrets.delete(SECRET_ID)
    keystore.keys = keystore.keys.filter(({ id }) => id !== SECRET_ID)
}

const refuseRegistration = () => {
    server.devices.set(DEVICE, { hash: OTHER_HASH, held: holds('ADDR0') })
    useDeviceStore.getState().markDeviceSecretRefused('live', DEVICE)
}

describe('syncDeviceProofs', () => {
    beforeEach(async () => {
        resetRig()
        await useAccountsStore.persist.rehydrate()
        vi.stubGlobal('fetch', vi.fn(answer))
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
            vi.spyOn(logger, level).mockImplementation(() => undefined)
        }
        holdAccounts(1)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('makes a secret and proves the key with it', async () => {
        expect(await syncDeviceProofs('live')).toEqual({
            ...COMPLETE,
            provenCount: 1,
        })
        expect(server.devices.get(DEVICE)?.hash).toBe(
            await readDeviceSecretHash('live'),
        )
        expect(registrationState()).toBe('due')
    })

    it.each([
        ['the flag is off', () => (keystore.remoteFlag = false)],
        [
            'there is no device id',
            () => useDeviceStore.getState().setDeviceID('live', null),
        ],
    ])('is skipped when %s', async (_, arrange) => {
        arrange()

        expect(await syncDeviceProofs('live')).toEqual(SKIPPED)
        expect(server.sent).toEqual([])
        expect(keystore.secrets.size).toBe(0)
    })

    it('runs with the flag off once the deployment has a secret', async () => {
        await ensureDeviceSecret('live')
        keystore.remoteFlag = false

        expect((await syncDeviceProofs('live')).provenCount).toBe(1)
    })

    it('makes no secret without a normal key or a refusal', async () => {
        holdAccounts(0)

        expect(await syncDeviceProofs('live')).toEqual(COMPLETE)
        expect(server.sent).toEqual([])
        expect(keystore.secrets.size).toBe(0)
    })

    it.each([
        ['locked', lockedError()],
        ['damaged', new Error('damaged')],
    ])('sends nothing while the secret is %s', async (_, fault) => {
        await ensureDeviceSecret('live')
        keystore.readFault = fault

        expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        expect(server.sent).toEqual([])
    })

    it('replaces a secret that stays damaged for three runs, never a locked one', async () => {
        await ensureDeviceSecret('live')
        const secret = () => keystore.secrets.get(SECRET_ID)
        const first = secret()
        keystore.readFault = lockedError()
        for (let run = 0; run < 5; run++) await syncDeviceProofs('live')
        expect(secret()).toBe(first)

        keystore.readFault = new Error('damaged')
        for (let run = 0; run < 3; run++) {
            expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        }
        expect(secret()).toBe(first)

        await syncDeviceProofs('live')
        expect(secret()).not.toEqual(first)
    })

    it('is incomplete when the key store cannot open', async () => {
        keystore.ready = Promise.reject(new Error('not hydrated'))

        expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        expect(server.sent).toEqual([])
    })

    it('lists the keys only once the key store is open', async () => {
        const { open, opened } = gate()
        const { keys } = keystore
        keystore.keys = []
        keystore.ready = opened.then(() => {
            keystore.keys = keys
        })
        const run = syncDeviceProofs('live')
        open()

        expect((await run).provenCount).toBe(1)
    })

    it('proves with a new secret when the old one is lost', async () => {
        await ensureDeviceSecret('live')
        const lost = await readDeviceSecretHash('live')
        server.devices.set(DEVICE, { hash: lost, held: holds('ADDR0') })
        loseSecret()

        expect(await syncDeviceProofs('live')).toEqual({
            ...COMPLETE,
            provenCount: 1,
        })
        expect(await readDeviceSecretHash('live')).not.toBe(lost)
        expect(registrationState()).toBe('due')
    })

    it('proves with the secret it holds after the server refused it', async () => {
        await ensureDeviceSecret('live')
        const held = await readDeviceSecretHash('live')
        refuseRegistration()

        expect(await syncDeviceProofs('live')).toEqual({
            ...COMPLETE,
            provenCount: 1,
        })
        expect(await readDeviceSecretHash('live')).toBe(held)
        expect(server.devices.get(DEVICE)?.hash).toBe(held)
        expect(registrationState()).toBe('due')
    })

    describe('the device must be replaced', () => {
        const REFUSED = {
            outcome: 'secretRefused',
            provenCount: 0,
            mustReplaceDevice: true,
        }

        it('when the server refused every normal key', async () => {
            await ensureDeviceSecret('live')
            server.devices.set(DEVICE, { hash: OTHER_HASH, held: new Map() })

            expect(await syncDeviceProofs('live')).toEqual(REFUSED)
        })

        it('when it refused the secret and there is no normal key', async () => {
            holdAccounts(0)
            await ensureDeviceSecret('live')
            refuseRegistration()

            expect(await syncDeviceProofs('live')).toEqual(REFUSED)
            expect(server.sent).toEqual([])
        })

        it('when the secret is lost and there is no normal key', async () => {
            holdAccounts(0)
            await ensureDeviceSecret('live')
            loseSecret()

            expect(await syncDeviceProofs('live')).toEqual(REFUSED)
            expect(server.sent).toEqual([])
        })

        // The seed record stays, for the key a test adds afterwards.
        const loseEveryKey = () => {
            keystore.keys = keystore.keys.filter(({ id }) => id === 'seed')
            keystore.secrets.clear()
            keystore.signers.clear()
        }

        it('when the secret and every key stayed in an earlier store', async () => {
            await ensureDeviceSecret('live')
            keystore.isReplacement = true
            loseEveryKey()

            expect(await syncDeviceProofs('live')).toEqual(REFUSED)
            expect(server.sent).toEqual([])
            expect(keystore.signed).toBe(0)
            expect(keystore.secrets.size).toBe(0)
        })

        it('when only a key the server does not know was added since', async () => {
            await ensureDeviceSecret('live')
            server.devices.set(DEVICE, { hash: OTHER_HASH, held: new Map() })
            holdAccounts(2)
            const added = keystore.signers.get('key-ADDR1')!
            keystore.isReplacement = true
            loseEveryKey()
            addKey('key-ADDR1', added)

            expect(await syncDeviceProofs('live')).toEqual(REFUSED)
            expect(keysSent('proofs')).toEqual([['ADDR1']])
        })

        it.each([false, true])(
            'but not at once when the store that made it lists no key, replacement: %s',
            async isReplacement => {
                keystore.isReplacement = isReplacement
                await ensureDeviceSecret('live')
                loseEveryKey()

                expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
            },
        )

        it('but not once the server has shown that it holds the secret', async () => {
            holdAccounts(0)
            await ensureDeviceSecret('live')
            refuseRegistration()
            useDeviceStore.getState().markDeviceSecretHeld('live', DEVICE)

            expect((await syncDeviceProofs('live')).mustReplaceDevice).toBe(
                false,
            )
        })
    })

    describe.each([
        ['refused', refuseRegistration],
        ['lost', loseSecret],
    ])('with a %s secret', (_, arrange) => {
        it('replaces nothing while the accounts are not loaded', async () => {
            holdAccounts(0)
            await ensureDeviceSecret('live')
            arrange()
            vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(
                false,
            )

            expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        })

        it('replaces nothing when the accounts could not be read', async () => {
            holdAccounts(0)
            await ensureDeviceSecret('live')
            arrange()
            keystore.storageFault = new Error('storage closed')
            await useAccountsStore.persist.rehydrate()

            expect(useAccountsStore.persist.hasHydrated()).toBe(true)
            expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        })
    })

    it('replaces nothing once another window settled the refused registration', async () => {
        holdAccounts(0)
        await ensureDeviceSecret('live')
        refuseRegistration()
        useDeviceStore.setState({ secretRegistration: {} })

        expect((await syncDeviceProofs('live')).mustReplaceDevice).toBe(false)
    })

    describe('once it may not run any more', () => {
        let isOpen = true
        const mayRun = () => isOpen
        const lockDuring = async (
            route: 'challenge' | 'proofs',
        ): Promise<unknown> => {
            isOpen = true
            const { arrived, finish } = holdRequest(route, 'after')
            const run = syncDeviceProofs('live', mayRun)
            await arrived
            isOpen = false
            finish()
            return run
        }

        it('signs and sends no proof after a lock during the challenge', async () => {
            expect(await lockDuring('challenge')).toEqual(INCOMPLETE)

            expect(routesSent()).toEqual(['challenge'])
            expect(keystore.signed).toBe(0)
        })

        it('keeps what the server accepted, and sends no second group', async () => {
            holdAccounts(21)

            expect(await lockDuring('proofs')).toEqual({
                ...INCOMPLETE,
                provenCount: 20,
            })
            expect(routesSent()).toEqual(['challenge', 'proofs'])
            expect(registrationState()).toBe('due')
        })

        it('signs with no further key', async () => {
            holdAccounts(3)
            isOpen = true
            const sign = keystore.signers.get('key-ADDR0')!
            keystore.signers.set('key-ADDR0', data => {
                isOpen = false
                return sign(data)
            })

            await syncDeviceProofs('live', mayRun)

            expect(keystore.signed).toBe(1)
            expect(routesSent()).toEqual(['challenge'])
        })

        it('signs no test message and counts no run', async () => {
            await syncDeviceProofs('live')
            loseSecret()
            server.sent = []
            const before = keystore.signed
            keystore.beforePut = async () => {
                isOpen = false
                throw new Error('disk full')
            }

            for (let run = 0; run < 4; run++) {
                isOpen = true
                expect(await syncDeviceProofs('live', mayRun)).toEqual(
                    INCOMPLETE,
                )
            }
            expect(keystore.signed).toBe(before)
        })
    })

    describe('a lost secret that no new one can replace', () => {
        // A run that succeeds also ends the count of the spec before it.
        const startHealthy = async () => {
            expect((await syncDeviceProofs('live')).outcome).toBe('complete')
            server.sent = []
        }
        const lose = async () => {
            await startHealthy()
            loseSecret()
        }
        const failPuts = (faultOf: () => Error, beforeFault = () => {}) => {
            keystore.beforePut = async () => {
                beforeFault()
                throw faultOf()
            }
        }
        const diskFull = () => new Error('disk full')
        const sync = async (count: number) => {
            const results = []
            for (let run = 0; run < count; run++) {
                results.push(await syncDeviceProofs('live'))
            }
            return results
        }

        it('asks for a new device on the third run', async () => {
            await lose()
            failPuts(diskFull)

            expect(await sync(3)).toEqual([
                INCOMPLETE,
                INCOMPLETE,
                {
                    outcome: 'secretRefused',
                    provenCount: 0,
                    mustReplaceDevice: true,
                },
            ])
            expect(server.sent).toEqual([])
        })

        it('starts from zero for another device, and after a new secret', async () => {
            await lose()
            failPuts(diskFull)
            await sync(2)
            useDeviceStore.getState().setDeviceID('live', '990002')
            expect(await sync(2)).toEqual([INCOMPLETE, INCOMPLETE])

            server.devices.set('990002', { hash: null, held: new Map() })
            keystore.beforePut = async () => undefined
            await sync(1)
            loseSecret()
            failPuts(diskFull)
            expect(await sync(2)).toEqual([INCOMPLETE, INCOMPLETE])
        })

        it('never counts a first secret that cannot be kept', async () => {
            failPuts(diskFull)

            expect(await sync(4)).toEqual(Array(4).fill(INCOMPLETE))
        })

        it('never counts a locked key store', async () => {
            await lose()
            failPuts(lockedError)

            expect(await sync(4)).toEqual(Array(4).fill(INCOMPLETE))
        })

        it.each([
            ['phone', true],
            ['web', false],
        ])(
            'never counts a key store that closed, on %s',
            async (_, isPhone) => {
                keystore.isPhone = isPhone
                await lose()
                failPuts(diskFull, () => {
                    keystore.storeFault = new Error('storage closed')
                })
                for (let run = 0; run < 4; run++) {
                    keystore.storeFault = null
                    expect(await sync(1)).toEqual([INCOMPLETE])
                }
            },
        )

        it('uses the old secret again after a fault that outlasts the runs', async () => {
            await startHealthy()
            const hash = await readDeviceSecretHash('live')
            keystore.storeFault = new Error('storage closed')

            expect(await sync(8)).toEqual(Array(8).fill(INCOMPLETE))
            keystore.storeFault = null

            expect(await sync(1)).toEqual([COMPLETE])
            expect(await readDeviceSecretHash('live')).toBe(hash)
        })

        it('asks for a new device when a listed secret stays damaged', async () => {
            await startHealthy()
            keystore.readFault = new Error('damaged')
            failPuts(diskFull)
            const results = await sync(6)

            expect(results.slice(0, 5)).toEqual(Array(5).fill(INCOMPLETE))
            expect(results[5].mustReplaceDevice).toBe(true)
        })

        it('counts when only one of the other keys still works', async () => {
            holdAccounts(2)
            await lose()
            failPuts(diskFull)
            keystore.signers.set('key-ADDR0', async () => {
                throw new Error('damaged')
            })

            const results = await sync(3)

            expect(results.map(each => each.mustReplaceDevice)).toEqual([
                false,
                false,
                true,
            ])
        })

        it('does not count a run against the device that came during it', async () => {
            await lose()
            failPuts(diskFull, () =>
                useDeviceStore.getState().setDeviceID('live', '990002'),
            )

            expect(await sync(3)).toEqual(Array(3).fill(INCOMPLETE))
        })

        it('asks for nothing when the device was replaced during the third run', async () => {
            await lose()
            failPuts(diskFull)
            await sync(2)
            failPuts(diskFull, () =>
                useDeviceStore.getState().setDeviceID('live', '990002'),
            )

            expect(await sync(1)).toEqual([INCOMPLETE])
        })

        // A second status read may take long; the lost one comes after the put.
        const duringStatusRead = (happen: () => Promise<void> | void) => {
            let hasFailed = false
            const refresh = keystore.beforeRefresh
            failPuts(diskFull, () => {
                hasFailed = true
            })
            keystore.beforeRefresh = async () => {
                await refresh()
                if (hasFailed) await happen()
            }
        }

        it.each([
            ['a wipe', () => withRegistrationsPaused(async () => undefined)],
            [
                'another device',
                () => useDeviceStore.getState().setDeviceID('live', '990002'),
            ],
        ])('signs no test message after %s', async (_, happen) => {
            await lose()
            const before = keystore.signed
            duringStatusRead(happen)

            expect(await sync(1)).toEqual([INCOMPLETE])
            expect(keystore.signed).toBe(before)
        })

        it('tries no other key once a wipe has started', async () => {
            holdAccounts(2)
            await lose()
            failPuts(diskFull)
            const tried: string[] = []
            for (const address of ['ADDR0', 'ADDR1']) {
                keystore.signers.set(`key-${address}`, async () => {
                    tried.push(address)
                    await withRegistrationsPaused(async () => undefined)
                    throw new Error('damaged')
                })
            }

            expect(await sync(1)).toEqual([INCOMPLETE])
            expect(tried).toHaveLength(1)
        })

        it('never counts a run that a wipe overlapped', async () => {
            await lose()
            keystore.beforePut = async () => {
                await withRegistrationsPaused(async () => undefined)
                throw diskFull()
            }

            expect(await sync(4)).toEqual(Array(4).fill(INCOMPLETE))
        })
    })

    it('asks for a new device on the third run in which the refused secret has no key that signs', async () => {
        await ensureDeviceSecret('live')
        refuseRegistration()
        keystore.signers.set('key-ADDR0', async () => {
            throw new Error('damaged')
        })
        const replace = []
        for (let run = 0; run < 3; run++) {
            replace.push((await syncDeviceProofs('live')).mustReplaceDevice)
        }

        expect(replace).toEqual([false, false, true])
    })

    it('is incomplete for a device the server does not know', async () => {
        server.devices.clear()

        expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        expect(routesSent()).toEqual(['challenge'])
    })

    it('asks about a verified Ledger key, and proves only the normal one', async () => {
        setHardwareProof()

        expect(await syncDeviceProofs('live')).toEqual({
            ...COMPLETE,
            provenCount: 1,
        })
        expect(keysSent('challenge')).toEqual([['ADDR0', 'LEDGER']])
        expect(keysSent('proofs')).toEqual([['ADDR0']])
        expect(
            useDeviceStore.getState().hardwareProofs['algorand/mainnet'],
        ).toEqual({ deviceId: DEVICE, provenAt: {} })
    })

    it('asks about Ledger keys alone, but not about those of an older device', async () => {
        holdAccounts(0)
        await ensureDeviceSecret('live')
        setHardwareProof('990000')
        expect(await syncDeviceProofs('live')).toEqual(COMPLETE)
        expect(server.sent).toEqual([])

        setHardwareProof()
        expect(await syncDeviceProofs('live')).toEqual(COMPLETE)
        expect(keysSent('challenge')).toEqual([[HARDWARE_KEY.address]])
    })

    it('leaves the work to the window that already does it', async () => {
        const { arrived, finish } = holdRequest('challenge', 'before')
        const first = syncDeviceProofs('live')
        await arrived

        expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
        expect(routesSent()).toEqual(['challenge'])

        finish()
        expect((await first).outcome).toBe('complete')
    })

    it('does not hold up a registration', async () => {
        const { arrived, finish } = holdRequest('proofs', 'before')
        const run = syncDeviceProofs('live')
        await arrived

        await runInRegistrationQueue('live', () =>
            registerDevice('live', {
                id: DEVICE,
                pushToken: '',
                platform: 'ios',
                locale: 'en',
                appVersion: '1',
                accounts: [],
                mutedChainIds: [],
            }),
        )
        expect(routesSent()).toEqual(['challenge', 'proofs', 'other'])

        finish()
        expect((await run).outcome).toBe('complete')
    })

    describe('a wipe', () => {
        it('that is under way skips the run', async () => {
            await withRegistrationsPaused(async () => {
                expect(await syncDeviceProofs('live')).toEqual(SKIPPED)
            })
            expect(server.sent).toEqual([])
            expect(keystore.secrets.size).toBe(0)
        })

        it('while the secret is made leaves none and sends nothing', async () => {
            const started = gate()
            const released = gate()
            keystore.beforePut = async () => {
                started.open()
                await released.opened
            }
            const run = syncDeviceProofs('live')
            await started.opened
            await withRegistrationsPaused(async () => released.open())

            expect(await run).toEqual(INCOMPLETE)
            expect(server.sent).toEqual([])
            expect(keystore.secrets.size).toBe(0)
        })

        it.each([1, 2, 3])(
            'that comes and goes during read %i of the secret sends nothing',
            async read => {
                await ensureDeviceSecret('live')
                let reads = 0
                keystore.beforeGet = async () => {
                    reads++
                    if (reads !== read) return
                    await withRegistrationsPaused(async () => undefined)
                }

                expect(await syncDeviceProofs('live')).toEqual(INCOMPLETE)
                expect(reads).toBe(read)
                expect(server.sent).toEqual([])
            },
        )

        it('during a proof run stops it for good', async () => {
            holdAccounts(25)
            const { arrived, finish } = holdRequest('proofs', 'after')
            const run = syncDeviceProofs('live')
            await arrived
            await withRegistrationsPaused(async () => {
                useDeviceStore.getState().resetState()
            })
            finish()

            expect(await run).toEqual(INCOMPLETE)
            expect(routesSent()).toEqual(['challenge', 'proofs'])
            expect(useDeviceStore.getState()).toMatchObject({
                secretDeployments: [],
                secretRegistration: {},
                hardwareProofs: {},
            })
        })
    })
})
