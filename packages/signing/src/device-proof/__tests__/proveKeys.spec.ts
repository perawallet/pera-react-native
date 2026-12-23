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
import {
    ensureDeviceSecret,
    forgetDeviceSecret,
    readDeviceSecretHash,
    readDeviceSecretHeader,
    useDeviceStore,
    withRegistrationsPaused,
} from '@perawallet/wallet-core-device'
import { logger } from '@perawallet/wallet-core-shared'
import { proveKeys } from '../proveKeys'
import { keystore, lockedError } from './fakeProvider'
import {
    answer,
    DEVICE,
    HARDWARE_KEY,
    holdRequest,
    holds,
    keysSent,
    makeKeys,
    OTHER_HASH,
    refusal,
    registrationState,
    resetRig,
    routesSent,
    server,
    setHardwareProof,
} from './proofRig'

vi.mock('@perawallet/wallet-extension-provider', async () =>
    (await import('./fakeProvider')).createProviderMock(),
)

const breakKey = (address: string) =>
    keystore.signers.set(`key-${address}`, async () => {
        throw new Error('damaged')
    })

const device = () => {
    const stored = server.devices.get(DEVICE)
    if (!stored) throw new Error('no device')
    return stored
}

const bindHere = async (...addresses: string[]) =>
    server.devices.set(DEVICE, {
        hash: await readDeviceSecretHash('live'),
        held: holds(...addresses),
    })

const bindElsewhere = (...addresses: string[]) =>
    server.devices.set(DEVICE, { hash: OTHER_HASH, held: holds(...addresses) })

describe('proveKeys', () => {
    beforeEach(async () => {
        resetRig()
        vi.stubGlobal('fetch', vi.fn(answer))
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
            vi.spyOn(logger, level).mockImplementation(() => undefined)
        }
        await ensureDeviceSecret('live')
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('asks once and signs nothing when nothing is missing', async () => {
        const { keys } = makeKeys(3)
        await bindHere('ADDR0', 'ADDR1', 'ADDR2')

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 0,
        })
        expect(routesSent()).toEqual(['challenge'])
        expect(keystore.signed).toBe(0)
        expect(registrationState()).toBe('due')
    })

    it('sends nothing without a key', async () => {
        expect(await proveKeys('live', [])).toEqual({
            outcome: 'complete',
            provenCount: 0,
        })
        expect(server.sent).toEqual([])
    })

    it('proves 45 keys in groups of 20, 20 and 5, each with its own nonce', async () => {
        const { keys } = makeKeys(45)

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 45,
        })
        expect(keysSent('proofs').map(({ length }) => length)).toEqual([
            20, 20, 5,
        ])
        const nonces = server.sent.flatMap(({ nonce }) => nonce ?? [])
        expect(nonces).toEqual(server.nonces)
        expect(new Set(nonces).size).toBe(3)
        expect(device().held.size).toBe(45)
        expect(registrationState()).toBe('due')
    })

    it('proves the other 19 when one key cannot sign', async () => {
        const { keys } = makeKeys(20)
        breakKey('ADDR7')

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'incomplete',
            provenCount: 19,
        })
        expect(keysSent('proofs')[0]).not.toContain('ADDR7')
    })

    it('drops a key whose signature has the wrong length, not its group', async () => {
        const { keys } = makeKeys(3)
        keystore.signers.set('key-ADDR1', async () => new Uint8Array(1280))

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'incomplete',
            provenCount: 2,
        })
        expect(keysSent('proofs')).toEqual([['ADDR0', 'ADDR2']])
    })

    it('is incomplete when the server refuses one signature', async () => {
        const { keys } = makeKeys(3)
        keystore.signers.set('key-ADDR1', async () => new Uint8Array(64))

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'incomplete',
            provenCount: 2,
        })
    })

    it('tries a refused group again once another one was accepted', async () => {
        const { keys } = makeKeys(40)
        bindElsewhere('ADDR25')

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 40,
        })
        expect(device().held.size).toBe(40)
        expect(keysSent('proofs')).toHaveLength(3)
    })

    it('goes on until a key on the account list replaces the secret', async () => {
        const { keys } = makeKeys(40)
        bindElsewhere('ADDR0', 'ADDR1', 'ADDR25')
        device().listed = ['ADDR25']

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 40,
        })
        expect(keysSent('proofs').map(([first]) => first)).toEqual([
            'ADDR0',
            'ADDR20',
            'ADDR0',
        ])
    })

    it('tries a refused group again once the server holds the secret through another caller', async () => {
        const { keys } = makeKeys(40)
        bindElsewhere('SOMEWHERE')
        server.after = async (route, count) => {
            if (route === 'proofs' && count === 1) await bindHere('ADDR30')
        }

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 39,
        })
        expect(registrationState()).toBe('due')
    })

    it('ends when every group is refused', async () => {
        const { keys } = makeKeys(45)
        bindElsewhere('SOMEWHERE')

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'secretRefused',
            provenCount: 0,
        })
        expect(routesSent()).toHaveLength(6)
        expect(registrationState()).toBe('awaitingProof')
    })

    it('does not call the secret refused when the wallet locks after a refused group', async () => {
        const { keys } = makeKeys(40)
        bindElsewhere('SOMEWHERE')
        keystore.signers.set('key-ADDR20', async () => {
            throw lockedError()
        })

        for (let run = 0; run < 4; run++) {
            expect(await proveKeys('live', keys)).toEqual({
                outcome: 'incomplete',
                provenCount: 0,
            })
        }
    })

    it('calls the secret refused on the third run when only a broken key is in the way', async () => {
        const { keys } = makeKeys(2)
        bindElsewhere('SOMEWHERE')
        breakKey('ADDR0')
        const outcomes = []
        for (let run = 0; run < 3; run++) {
            outcomes.push((await proveKeys('live', keys)).outcome)
        }

        expect(outcomes).toEqual(['incomplete', 'incomplete', 'secretRefused'])

        useDeviceStore.getState().setDeviceID('live', '990002')
        server.devices.set('990002', { hash: OTHER_HASH, held: new Map() })
        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
    })

    describe('while the registration is refused', () => {
        const refuse = () => {
            bindElsewhere('SOMEWHERE')
            useDeviceStore.getState().markDeviceSecretRefused('live', DEVICE)
        }
        const runs = async (
            count: number,
            keys: Parameters<typeof proveKeys>[1],
        ) => {
            const outcomes = []
            for (let run = 0; run < count; run++) {
                outcomes.push((await proveKeys('live', keys)).outcome)
            }
            return outcomes
        }

        it('calls the secret refused on the third run in which no key can sign', async () => {
            const { keys } = makeKeys(2)
            refuse()
            breakKey('ADDR0')
            breakKey('ADDR1')

            expect(await runs(3, keys)).toEqual([
                'incomplete',
                'incomplete',
                'secretRefused',
            ])
            expect(keysSent('proofs')).toEqual([])
        })

        it('never does so while the registration is not refused', async () => {
            const { keys } = makeKeys(1)
            breakKey('ADDR0')

            expect(await runs(4, keys)).not.toContain('secretRefused')
        })

        it.each([
            ['closed', () => new Error('storage closed')],
            ['locked', lockedError],
        ])('never does so for a key store that is %s', async (_, faultOf) => {
            const { keys } = makeKeys(1)
            refuse()
            server.before = async route => {
                if (route === 'challenge') keystore.storeFault = faultOf()
            }
            for (let run = 0; run < 4; run++) {
                keystore.storeFault = null
                expect(await runs(1, keys)).toEqual(['incomplete'])
            }
        })
    })

    it('does not count a key store that fails after a refused group', async () => {
        const { keys } = makeKeys(40)
        bindElsewhere('SOMEWHERE')
        for (let run = 1; run <= 4; run++) {
            keystore.storeFault = null
            server.after = async (route, count) => {
                if (route === 'proofs' && count === run) {
                    keystore.storeFault = new Error('storage closed')
                }
            }
            expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        }
    })

    it('does not count keys whose signature the server rejects', async () => {
        const { keys } = makeKeys(21)
        bindElsewhere('SOMEWHERE')
        useDeviceStore.getState().markDeviceSecretRefused('live', DEVICE)
        for (const { keyPairId } of keys) {
            keystore.signers.set(keyPairId, async () => new Uint8Array(64))
        }
        for (let run = 0; run < 4; run++) {
            expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        }
    })

    it.each([
        ['a wipe', () => withRegistrationsPaused(async () => undefined)],
        [
            'a new device',
            async () => useDeviceStore.getState().setDeviceID('live', '990002'),
        ],
    ])(
        'does not count a run whose last key fails because of %s',
        async (_, interrupt) => {
            const { keys } = makeKeys(21)
            bindElsewhere('SOMEWHERE')
            for (let run = 0; run < 3; run++) {
                keystore.signers.set('key-ADDR20', async () => {
                    await interrupt()
                    throw new Error('gone')
                })
                expect((await proveKeys('live', keys)).outcome).toBe(
                    'incomplete',
                )
                useDeviceStore.getState().setDeviceID('live', DEVICE)
            }
            breakKey('ADDR20')
            expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        },
    )

    it('signs no further key once a wipe has started', async () => {
        const { keys } = makeKeys(3)
        keystore.signers.set('key-ADDR0', async () => {
            await withRegistrationsPaused(async () => undefined)
            throw new Error('gone')
        })

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(keystore.signed).toBe(1)
    })

    it('takes a full device as a sign that the server holds the secret', async () => {
        const { keys } = makeKeys(1)
        await bindHere(...Array.from({ length: 500 }, (_, i) => `OLD${i}`))

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 0,
        })
        expect(registrationState()).toBe('due')
    })

    it('believes no result for a key it did not send', async () => {
        const { keys } = makeKeys(1)
        server.after = async route =>
            route === 'proofs'
                ? Response.json({
                      results: [
                          {
                              chain: 'algorand',
                              address: 'OTHER',
                              result: 'proven',
                          },
                      ],
                  })
                : undefined

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'incomplete',
            provenCount: 0,
        })
        expect(registrationState()).toBe('awaitingProof')
    })

    it('calls the secret refused only once every key beyond the first 500 was tried', async () => {
        const { keys } = makeKeys(501)
        bindElsewhere('SOMEWHERE')

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        server.sent = []
        expect((await proveKeys('live', keys)).outcome).toBe('secretRefused')
        expect(keysSent('proofs')[0][0]).toBe('ADDR500')
    })

    it('replaces the secret with the 501st key on the second run', async () => {
        const { keys } = makeKeys(501)
        bindElsewhere('ADDR500')

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 500,
        })
    })

    it('counts those runs from zero after one in which the server held the secret', async () => {
        const { keys } = makeKeys(2)
        breakKey('ADDR0')
        const run = async () => (await proveKeys('live', keys)).outcome
        bindElsewhere('SOMEWHERE')
        await run()
        await run()
        await bindHere('ADDR1')
        await run()
        bindElsewhere('SOMEWHERE')

        expect(await run()).toBe('incomplete')
    })

    it('sends 500 of 501 keys, those on the account list first', async () => {
        const { keys } = makeKeys(501)
        await bindHere(...keys.map(({ address }) => address))
        useDeviceStore.getState().setRegisteredAccounts('live', [
            {
                chainId: 'algorand',
                address: 'ADDR500',
                accountType: 'any',
                rank: 0,
                receiveNotifications: true,
            },
        ])

        expect((await proveKeys('live', keys, [HARDWARE_KEY])).outcome).toBe(
            'complete',
        )
        const [asked] = keysSent('challenge')
        expect(asked).toHaveLength(500)
        expect(asked[0]).toBe('ADDR500')
        expect(asked).not.toContain('ADDR499')
        expect(asked).not.toContain('LEDGER')
    })

    it('tries a key the server has no room for once per device and secret', async () => {
        const { keys } = makeKeys(2)
        const stored = Array.from({ length: 499 }, (_, index) => `OLD${index}`)
        await bindHere(...stored)

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 1,
        })
        server.sent = []
        expect((await proveKeys('live', keys)).outcome).toBe('complete')
        expect(keysSent('challenge')).toEqual([['ADDR0']])

        useDeviceStore.getState().setDeviceID('live', '990002')
        server.devices.set('990002', { hash: null, held: new Map() })
        expect((await proveKeys('live', keys)).provenCount).toBe(2)

        useDeviceStore.getState().setDeviceID('live', DEVICE)
        await forgetDeviceSecret('live')
        await ensureDeviceSecret('live')
        server.devices.set(DEVICE, { hash: null, held: new Map() })
        expect((await proveKeys('live', keys)).provenCount).toBe(2)
    })

    it('still asks for a registration when the answer to an accepted proof was lost', async () => {
        const { keys } = makeKeys(2)
        server.after = async route =>
            route === 'proofs' ? new Response(null, { status: 504 }) : undefined

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(registrationState()).toBe('awaitingProof')

        expect(await proveKeys('live', keys)).toEqual({
            outcome: 'complete',
            provenCount: 0,
        })
        expect(registrationState()).toBe('due')
    })

    it('submits nothing while the key store is locked', async () => {
        const { keys } = makeKeys(3)
        for (const { keyPairId } of keys) {
            keystore.signers.set(keyPairId, async () => {
                throw lockedError()
            })
        }

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(routesSent()).toEqual(['challenge'])
        expect(keystore.signed).toBe(1)
    })

    it('sends nothing while the secret cannot be read', async () => {
        const { keys } = makeKeys(1)
        keystore.readFault = lockedError()

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(server.sent).toEqual([])
    })

    it.each([
        ['a 500', () => new Response(null, { status: 500 })],
        ['a 429', () => new Response(null, { status: 429 })],
        ['a used nonce', () => refusal('invalid_nonce')],
        ['an unknown device', () => refusal('unknown_device')],
        ['another 422', () => refusal('else')],
    ])(
        'stops at %s and asks for a new nonce the next time',
        async (_, respond) => {
            const { keys } = makeKeys(25)
            server.before = async (route, count) =>
                route === 'proofs' && count === 1 ? respond() : undefined

            expect(await proveKeys('live', keys)).toEqual({
                outcome: 'incomplete',
                provenCount: 0,
            })
            expect(routesSent()).toEqual(['challenge', 'proofs'])

            expect((await proveKeys('live', keys)).outcome).toBe('complete')
            const [first, ...later] = server.sent.flatMap(
                ({ nonce }) => nonce ?? [],
            )
            expect(later).not.toContain(first)
        },
    )

    it('counts a malformed nonce as one failed run, not as broken keys', async () => {
        const { keys } = makeKeys(40)
        server.before = async route =>
            route === 'challenge'
                ? Response.json({ nonce: 'abc', missing: keys })
                : undefined

        expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
        expect(routesSent()).toEqual(['challenge'])
        expect(keystore.signed).toBe(0)
    })

    it('asks about hardware keys once, and forgets the date of a missing one', async () => {
        const { keys } = makeKeys(25)
        setHardwareProof()

        expect(await proveKeys('live', keys, [HARDWARE_KEY])).toEqual({
            outcome: 'complete',
            provenCount: 25,
        })
        expect(
            keysSent('challenge').map(sent => sent.includes('LEDGER')),
        ).toEqual([true, false])
        expect(keysSent('proofs').flat()).not.toContain('LEDGER')
        expect(
            useDeviceStore.getState().hardwareProofs['algorand/mainnet'],
        ).toEqual({ deviceId: DEVICE, provenAt: {} })
    })

    it('keeps the date of a hardware key that is still proven', async () => {
        await bindHere('LEDGER')
        setHardwareProof()
        const before = useDeviceStore.getState().hardwareProofs

        expect(await proveKeys('live', [], [HARDWARE_KEY])).toEqual({
            outcome: 'complete',
            provenCount: 0,
        })
        expect(routesSent()).toEqual(['challenge'])
        expect(useDeviceStore.getState().hardwareProofs).toBe(before)
        expect(registrationState()).toBe('due')
    })

    describe('a wipe', () => {
        const snapshot = () => {
            const { hardwareProofs, secretRegistration } =
                useDeviceStore.getState()
            return { hardwareProofs, secretRegistration }
        }

        it.each(['before', 'after'] as const)(
            'that comes and goes while a challenge is in flight ends the run (%s it is handled)',
            async when => {
                const { keys } = makeKeys(25)
                await bindHere('ADDR0')
                setHardwareProof()
                const before = snapshot()
                const { arrived, finish } = holdRequest('challenge', when)
                const run = proveKeys('live', keys, [HARDWARE_KEY])
                await arrived
                await withRegistrationsPaused(async () => undefined)
                finish()

                expect(await run).toEqual({
                    outcome: 'incomplete',
                    provenCount: 0,
                })
                expect(routesSent()).toEqual(['challenge'])
                expect(keystore.signed).toBe(0)
                expect(snapshot()).toEqual(before)
            },
        )

        it('during the signatures sends no proof', async () => {
            const { keys } = makeKeys(2)
            const sign = keystore.signers.get('key-ADDR1')
            keystore.signers.set('key-ADDR1', async data => {
                await withRegistrationsPaused(async () => undefined)
                return sign?.(data) ?? data
            })

            expect((await proveKeys('live', keys)).outcome).toBe('incomplete')
            expect(routesSent()).toEqual(['challenge'])
        })

        it('while a proof is in flight stores nothing of its answer', async () => {
            const { keys } = makeKeys(25)
            const { arrived, finish } = holdRequest('proofs', 'after')
            const run = proveKeys('live', keys)
            await arrived
            await withRegistrationsPaused(async () => {
                useDeviceStore.getState().resetState()
            })
            finish()

            expect(await run).toEqual({ outcome: 'incomplete', provenCount: 0 })
            expect(routesSent()).toEqual(['challenge', 'proofs'])
            expect(snapshot()).toEqual({
                hardwareProofs: {},
                secretRegistration: {},
            })
        })

        it('that is under way lets nothing start', async () => {
            const { keys } = makeKeys(1)
            await withRegistrationsPaused(async () => {
                expect((await proveKeys('live', keys)).outcome).toBe(
                    'incomplete',
                )
            })
            expect(server.sent).toEqual([])
        })
    })

    it('stops when the device was replaced meanwhile', async () => {
        const { keys } = makeKeys(25)
        const { arrived, finish } = holdRequest('proofs', 'after')
        const run = proveKeys('live', keys)
        await arrived
        useDeviceStore.getState().setDeviceID('live', '990002')
        finish()

        expect((await run).outcome).toBe('incomplete')
        expect(routesSent()).toEqual(['challenge', 'proofs'])
        expect(registrationState()).toBe('awaitingProof')
    })

    it('does not call the secret of a replaced device refused', async () => {
        const { keys } = makeKeys(1)
        bindElsewhere('SOMEWHERE')
        const { arrived, finish } = holdRequest('proofs', 'after')
        const run = proveKeys('live', keys)
        await arrived
        useDeviceStore.getState().setDeviceID('live', '990002')
        finish()

        expect((await run).outcome).toBe('incomplete')
    })

    it('logs counts and reasons, never an address, id, nonce or secret', async () => {
        const { keys } = makeKeys(25)
        breakKey('ADDR3')
        await proveKeys('live', keys)
        server.before = async route =>
            route === 'proofs' ? refusal('unknown_device') : undefined
        await proveKeys('live', keys)
        server.before = async () => new Response(null, { status: 500 })
        await proveKeys('live', keys)

        const own = (['info', 'warn', 'error'] as const)
            .flatMap(level => vi.mocked(logger[level]).mock.calls)
            .filter(([message]) => String(message).startsWith('Device key'))
        expect(own).toHaveLength(3)
        const text = JSON.stringify(own)
        for (const hidden of [
            'ADDR',
            DEVICE,
            ...server.nonces,
            await readDeviceSecretHash('live'),
            await readDeviceSecretHeader('live'),
        ]) {
            expect(text).not.toContain(hidden)
        }
    })
})
