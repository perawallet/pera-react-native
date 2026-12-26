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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    clearRegistrationQueuesForTests,
    ensureDeviceSecret,
    forgetDeviceSecret,
    readDeviceSecretHash,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import { logger } from '@perawallet/wallet-core-shared'
import { ledgerAccount, watchAccount } from '../../__tests__/accounts'
import { seedAuthority } from '../../__tests__/registerAlgorandAccounts'
import { DeviceProofError } from '../../pipeline/errors'
import { ensureKeyProven } from '../ensureKeyProven'
import { proveKeys } from '../proveKeys'
import { syncDeviceProofs } from '../syncDeviceProofs'
import { keystore } from './fakeProvider'
import {
    answer,
    DEVICE,
    gate,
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
} from './proofRig'

vi.mock('@perawallet/wallet-extension-provider', async () =>
    (await import('./fakeProvider')).createProviderMock(),
)

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const LIMIT_MS = 15_000
const DAY_MS = 24 * 60 * 60 * 1000

const holdAccounts = (...accounts: WalletAccount[]) =>
    useAccountsStore.setState({ accounts })

const breakKey = (address: string) =>
    keystore.signers.set(`key-${address}`, async () => {
        throw new Error('damaged')
    })

const setHardwareProof = (provenAt: number, deviceId = DEVICE) =>
    useDeviceStore.setState({
        hardwareProofs: {
            'algorand/mainnet': {
                deviceId,
                provenAt: { 'algorand:LEDGER': provenAt },
            },
        },
    })

/** The reason of the refusal, or null when the check passed. */
const reasonOf = async (check: Promise<void>) => {
    try {
        await check
        return null
    } catch (error) {
        if (error instanceof DeviceProofError) return error.reason
        throw error
    }
}

/** Lets everything that needs no timer run, also hashing, which has its own threads. */
const flush = async () => {
    for (let i = 0; i < 20; i++) {
        await crypto.subtle.digest('SHA-256', new Uint8Array(1))
        await new Promise<void>(resolve => setImmediate(resolve))
    }
}

describe('ensureKeyProven', () => {
    const unhandled = vi.fn()

    beforeEach(async () => {
        resetRig()
        await useAccountsStore.persist.rehydrate()
        clearRegistrationQueuesForTests()
        vi.stubGlobal('fetch', vi.fn(answer))
        for (const level of ['debug', 'info', 'warn', 'error'] as const) {
            vi.spyOn(logger, level).mockImplementation(() => undefined)
        }
        holdAccounts(...makeKeys(3).accounts)
        unhandled.mockReset()
        process.on('unhandledRejection', unhandled)
    })

    afterEach(async () => {
        vi.useRealTimers()
        await flush()
        process.off('unhandledRejection', unhandled)
        expect(unhandled).not.toHaveBeenCalled()
        // Another run must not take what this one has proven for its own.
        await forgetDeviceSecret('live')
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    describe('while proofs are not active', () => {
        beforeEach(() => {
            keystore.remoteFlag = false
        })

        it('sends nothing, reads no key and makes no secret', async () => {
            const beforeGet = vi.spyOn(keystore, 'beforeGet')
            const beforePut = vi.spyOn(keystore, 'beforePut')
            const beforeRefresh = vi.spyOn(keystore, 'beforeRefresh')

            await ensureKeyProven(SCOPE, 'ADDR0')
            holdAccounts(ledgerAccount('LEDGER'))
            await ensureKeyProven(SCOPE, 'LEDGER')

            expect(server.sent).toEqual([])
            expect(keystore.signed).toBe(0)
            expect(beforeGet).not.toHaveBeenCalled()
            expect(beforePut).not.toHaveBeenCalled()
            expect(beforeRefresh).not.toHaveBeenCalled()
        })

        it('still proves for a device that has had a secret', async () => {
            keystore.remoteFlag = true
            await ensureDeviceSecret('live')
            keystore.remoteFlag = false

            await ensureKeyProven(SCOPE, 'ADDR0')

            expect(keysSent('proofs')).toEqual([['ADDR0']])
        })
    })

    it('leaves a deployment without a device id to the request itself', async () => {
        useDeviceStore.getState().setDeviceID('live', null)

        await ensureKeyProven(SCOPE, 'ADDR0')

        expect(server.sent).toEqual([])
        expect(keystore.secrets.size).toBe(0)
    })

    it('makes the secret and proves that one key on the spot, with no background sync', async () => {
        await ensureKeyProven(SCOPE, 'ADDR1')

        expect(routesSent()).toEqual(['challenge', 'proofs'])
        expect(keysSent('proofs')).toEqual([['ADDR1']])
        expect(server.devices.get(DEVICE)?.hash).toBe(
            await readDeviceSecretHash('live'),
        )
        // The registration follows from the store; this path sends none.
        expect(registrationState()).toBe('due')
    })

    it('proves an address that is delegated elsewhere with its own key', async () => {
        seedAuthority('ADDR0', 'ADDR1')

        await ensureKeyProven(SCOPE, 'ADDR0')

        expect(keysSent('proofs')).toEqual([['ADDR0']])
    })

    it('asks nothing for a key that the server already holds, beyond one question', async () => {
        await ensureDeviceSecret('live')
        server.devices.set(DEVICE, {
            hash: await readDeviceSecretHash('live'),
            held: holds('ADDR0'),
        })

        await ensureKeyProven(SCOPE, 'ADDR0')

        expect(routesSent()).toEqual(['challenge'])
        expect(keystore.signed).toBe(0)
    })

    describe('its memory', () => {
        beforeEach(async () => {
            await ensureKeyProven(SCOPE, 'ADDR0')
            server.sent = []
        })

        it('sends nothing for a key proven earlier, and asks for another one', async () => {
            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(server.sent).toEqual([])

            await ensureKeyProven(SCOPE, 'ADDR1')
            expect(keysSent('proofs')).toEqual([['ADDR1']])
        })

        it('asks again after the device was replaced', async () => {
            server.devices.set('990002', { hash: null, held: new Map() })
            useDeviceStore.getState().setDeviceID('live', '990002')

            await ensureKeyProven(SCOPE, 'ADDR0')

            expect(keysSent('proofs')).toEqual([['ADDR0']])
        })

        it('asks again after a new secret', async () => {
            await forgetDeviceSecret('live')
            server.devices.set(DEVICE, { hash: null, held: new Map() })

            await ensureKeyProven(SCOPE, 'ADDR0')

            expect(keysSent('proofs')).toEqual([['ADDR0']])
        })

        it('asks again on another deployment', async () => {
            const testnet = {
                chainId: 'algorand',
                networkId: 'testnet',
            } as const
            useDeviceStore.getState().setDeviceID('developer', DEVICE)

            await reasonOf(ensureKeyProven(testnet, 'ADDR0'))

            expect(routesSent()).toContain('challenge')
            await forgetDeviceSecret('developer')
        })
    })

    describe('an address without a key in the key store', () => {
        beforeEach(() => holdAccounts(ledgerAccount('LEDGER')))

        it.each([
            ['89 days old', () => setHardwareProof(Date.now() - 89 * DAY_MS)],
            ['new', () => setHardwareProof(Date.now())],
        ])('passes a Ledger with a proof that is %s', async (_, arrange) => {
            arrange()
            expect(await reasonOf(ensureKeyProven(SCOPE, 'LEDGER'))).toBeNull()
            expect(server.sent).toEqual([])
        })

        it.each([
            ['no proof', () => undefined],
            [
                'a proof of 90 days ago',
                () => setHardwareProof(Date.now() - 90 * DAY_MS),
            ],
            [
                "another device's proof",
                () => setHardwareProof(Date.now(), '990002'),
            ],
        ])('stops a Ledger with %s', async (_, arrange) => {
            arrange()
            const check = ensureKeyProven(SCOPE, 'LEDGER')
            expect(await reasonOf(check)).toBe('hardwareUnverified')
            expect(server.sent).toEqual([])
        })

        it('uses the key when the address is held both ways', async () => {
            holdAccounts(
                ledgerAccount('ADDR0', 0, {}, { id: 'ledger' }),
                ...makeKeys(1).accounts,
            )
            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(keysSent('proofs')).toEqual([['ADDR0']])
        })

        it('refuses a watched address', async () => {
            holdAccounts(watchAccount('WATCHED'))
            const check = ensureKeyProven(SCOPE, 'WATCHED')
            expect(await reasonOf(check)).toBe('refused')
            expect(server.sent).toEqual([])
        })
    })

    describe('when the server says no', () => {
        const answerWith = (result: string) => {
            server.before = async route =>
                route === 'proofs'
                    ? Response.json({
                          results: [
                              { chain: 'algorand', address: 'ADDR0', result },
                          ],
                      })
                    : undefined
        }

        it.each(['invalid_signature', 'key_held_in_app', 'too_many_keys'])(
            'refuses for good after %s',
            async result => {
                answerWith(result)
                const check = ensureKeyProven(SCOPE, 'ADDR0')
                expect(await reasonOf(check)).toBe('refused')
                // The same again, also where the answer is remembered.
                const again = ensureKeyProven(SCOPE, 'ADDR0')
                expect(await reasonOf(again)).toBe('refused')
            },
        )

        it('takes a result that it does not know for unclear', async () => {
            answerWith('try_later')
            const check = ensureKeyProven(SCOPE, 'ADDR0')
            expect(await reasonOf(check)).toBe('unavailable')
        })

        it('takes an answer without the key for unclear', async () => {
            server.after = async route =>
                route === 'proofs' ? Response.json({ results: [] }) : undefined
            const check = ensureKeyProven(SCOPE, 'ADDR0')
            expect(await reasonOf(check)).toBe('unavailable')
        })
    })

    describe('when the answer is unclear', () => {
        const outcome = () => reasonOf(ensureKeyProven(SCOPE, 'ADDR0'))

        it.each([
            ['offline', async () => Promise.reject(new TypeError('offline'))],
            ['a server error', async () => new Response('', { status: 503 })],
            ['an unknown device', async () => refusal('unknown_device')],
        ])('is unavailable for %s, and a retry proves', async (_, fault) => {
            server.before = fault
            expect(await outcome()).toBe('unavailable')

            server.before = async () => undefined
            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(server.devices.get(DEVICE)?.held.size).toBe(1)
        })

        it('is unavailable when no secret can be made, and a retry proves', async () => {
            keystore.storeFault = new Error('closed')
            expect(await outcome()).toBe('unavailable')

            keystore.storeFault = null
            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(keysSent('proofs')).toEqual([['ADDR0']])
        })

        it('is unavailable when the key does not sign', async () => {
            breakKey('ADDR0')
            expect(await outcome()).toBe('unavailable')
        })
    })

    describe('when the server holds another secret', () => {
        beforeEach(() => {
            server.devices.set(DEVICE, {
                hash: OTHER_HASH,
                held: holds('ADDR1'),
                listed: ['ADDR1'],
            })
        })

        it('lets one sync replace the secret with another key, then proves', async () => {
            await ensureKeyProven(SCOPE, 'ADDR0')

            expect(keysSent('proofs')[0]).toEqual(['ADDR0'])
            expect(server.devices.get(DEVICE)?.held.has('algorand:ADDR0')).toBe(
                true,
            )
        })

        it('is unavailable, never refused, when the sync does not help, and keeps the device', async () => {
            holdAccounts(...makeKeys(1).accounts)

            const check = ensureKeyProven(SCOPE, 'ADDR0')
            expect(await reasonOf(check)).toBe('unavailable')

            // The check, the one sync, the check again.
            expect(keysSent('proofs')).toEqual([
                ['ADDR0'],
                ['ADDR0'],
                ['ADDR0'],
            ])
            expect(routesSent()).not.toContain('other')
            expect(useDeviceStore.getState().deviceReplacedAt).toEqual({})
        })

        it('waits for a background sync that is running, which then repairs the secret', async () => {
            const held = holdRequest('challenge', 'before')
            const sync = syncDeviceProofs('live')
            await held.arrived

            const check = reasonOf(ensureKeyProven(SCOPE, 'ADDR0'))
            await flush()
            // Refused once, and nothing more while the sync runs.
            expect(keysSent('proofs')).toEqual([['ADDR0']])

            held.finish()
            expect(await check).toBeNull()
            expect((await sync).outcome).toBe('complete')
        })

        it.each([
            ['its own key', 'ADDR0'],
            ['another key', 'ADDR1'],
        ])(
            'does not bring a replacement nearer when %s does not sign',
            async (_, broken) => {
                const { keys, accounts } = makeKeys(2)
                holdAccounts(...accounts)
                server.devices.set(DEVICE, {
                    hash: OTHER_HASH,
                    held: new Map(),
                })
                breakKey(broken)
                await ensureDeviceSecret('live')
                useDeviceStore
                    .getState()
                    .markDeviceSecretRefused('live', DEVICE)

                for (let i = 0; i < 3; i++) {
                    const check = ensureKeyProven(SCOPE, 'ADDR0')
                    expect(await reasonOf(check)).toBe('unavailable')
                }

                const { outcome } = await proveKeys('live', keys)
                expect(outcome).toBe('incomplete')
            },
        )
    })

    it('neither waits for a running background sync nor fails because of it', async () => {
        const held = holdRequest('challenge', 'before')
        const sync = syncDeviceProofs('live')
        await held.arrived

        await ensureKeyProven(SCOPE, 'ADDR0')
        expect(keysSent('proofs')).toEqual([['ADDR0']])

        held.finish()
        expect((await sync).outcome).toBe('complete')
    })

    it('shares one check between two calls for one key', async () => {
        await Promise.all([
            ensureKeyProven(SCOPE, 'ADDR0'),
            ensureKeyProven(SCOPE, 'ADDR0'),
        ])
        expect(routesSent()).toEqual(['challenge', 'proofs'])
    })

    describe('its limit', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        })

        const isStoppedAtLimit = async (arrived: Promise<void>) => {
            const check = reasonOf(ensureKeyProven(SCOPE, 'ADDR0'))
            await arrived
            await flush()
            let isSettled = false
            void check.then(() => {
                isSettled = true
            })
            await vi.advanceTimersByTimeAsync(LIMIT_MS - 1)
            await flush()
            const wasSettled = isSettled
            await vi.advanceTimersByTimeAsync(1)
            expect(await check).toBe('unavailable')
            return wasSettled
        }

        // The request client gives up on one request sooner than the limit.
        it('gives up on a hung request, signs and sends nothing later, and a retry starts clean', async () => {
            const held = gate()
            const arrived = gate()
            server.after = async (route, count) => {
                if (route !== 'challenge' || count !== 1) return
                arrived.open()
                await held.opened
            }

            await isStoppedAtLimit(arrived.opened)
            held.open()
            await flush()
            expect(keystore.signed).toBe(0)
            expect(routesSent()).toEqual(['challenge'])

            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(routesSent()).toEqual(['challenge', 'challenge', 'proofs'])
        })

        it('gives up on a hung signature and does not send it later', async () => {
            const held = gate()
            const arrived = gate()
            const sign = keystore.signers.get('key-ADDR0')!
            keystore.signers.set('key-ADDR0', async data => {
                arrived.open()
                await held.opened
                return sign(data)
            })

            expect(await isStoppedAtLimit(arrived.opened)).toBe(false)
            held.open()
            await flush()
            expect(routesSent()).toEqual(['challenge'])
        })

        it('gives up on a hung key store and sends nothing later', async () => {
            const held = gate()
            const arrived = gate()
            keystore.beforePut = async () => {
                arrived.open()
                await held.opened
            }

            expect(await isStoppedAtLimit(arrived.opened)).toBe(false)
            held.open()
            await flush()
            expect(server.sent).toEqual([])
        })

        it('counts the sync in, and does not check the key again after it', async () => {
            server.devices.set(DEVICE, { hash: OTHER_HASH, held: new Map() })
            const held = gate()
            const arrived = gate()
            const sign = keystore.signers.get('key-ADDR1')!
            keystore.signers.set('key-ADDR1', async data => {
                arrived.open()
                await held.opened
                return sign(data)
            })

            expect(await isStoppedAtLimit(arrived.opened)).toBe(false)
            held.open()
            await flush()
            expect(routesSent()).toEqual(['challenge', 'proofs', 'challenge'])
        })

        it('stops waiting for a running sync, and sends nothing after it', async () => {
            server.devices.set(DEVICE, { hash: OTHER_HASH, held: new Map() })
            const held = gate()
            const arrived = gate()
            const sign = keystore.signers.get('key-ADDR1')!
            keystore.signers.set('key-ADDR1', async data => {
                arrived.open()
                await held.opened
                return sign(data)
            })
            const sync = syncDeviceProofs('live')

            expect(await isStoppedAtLimit(arrived.opened)).toBe(false)
            await vi.advanceTimersByTimeAsync(1000)
            await flush()
            // It no longer looks at the lock.
            expect(vi.getTimerCount()).toBe(0)
            const sent = server.sent.length
            held.open()
            await sync
            await vi.advanceTimersByTimeAsync(LIMIT_MS)
            await flush()
            // Only the sync's own group.
            expect(keysSent('proofs').at(-1)).toEqual([
                'ADDR0',
                'ADDR1',
                'ADDR2',
            ])
            expect(server.sent).toHaveLength(sent + 1)
        })

        it('forgets an answer that came too late', async () => {
            const held = gate()
            const arrived = gate()
            server.after = async route => {
                if (route !== 'proofs') return
                arrived.open()
                await held.opened
            }

            await isStoppedAtLimit(arrived.opened)
            held.open()
            await flush()
            server.after = async () => undefined
            server.sent = []

            await ensureKeyProven(SCOPE, 'ADDR0')
            expect(routesSent()).toEqual(['challenge'])
        })
    })
})

describe('DeviceProofError', () => {
    it.each([
        ['unavailable', true],
        ['refused', false],
        ['hardwareUnverified', false],
    ] as const)('%s is expected, and retryable: %s', (reason, retryable) => {
        const { metadata } = new DeviceProofError(reason)
        expect(metadata).toMatchObject({
            expected: true,
            retryable,
            titleKey: 'errors.device_proof.title',
            messageKey: retryable
                ? 'errors.device_proof.body'
                : 'errors.device_proof.final_body',
        })
    })
})
