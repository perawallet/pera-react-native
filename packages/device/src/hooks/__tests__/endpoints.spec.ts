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

import { describe, expect, it, vi, beforeEach } from 'vitest'
import { queryClient } from '@perawallet/wallet-core-shared'
import {
    deleteDevice,
    deviceMuteChannelOf,
    isSentInDeviceRegistration,
    registerDevice,
    requestKeyProofChallenge,
    submitKeyProofs,
} from '../endpoints'
import {
    deviceChainAdapters,
    type DeviceChainMuteChannel,
} from '../../registrations/chain-adapter'
import type { DeviceRegistration } from '../../models'

const mocks = vi.hoisted(() => ({
    isV4: true,
    refusedScopes: new Set<string>(),
}))

vi.mock('@perawallet/wallet-core-config', async importOriginal => ({
    ...(await importOriginal<object>()),
    isPeraScopeRefused: ({
        chainId,
        networkId,
    }: {
        chainId: string
        networkId: string
    }) => mocks.refusedScopes.has(`${chainId}/${networkId}`),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
    queryClient: vi.fn(),
}))

vi.mock('../registrationApi', () => ({
    isDeviceRegistrationV4Enabled: () => mocks.isV4,
}))

const mockedQueryClient = vi.mocked(queryClient)

const registration: DeviceRegistration = {
    pushToken: 'fcm-token',
    platform: 'ios',
    locale: 'en-US',
    appVersion: '7.0.1',
    accounts: [
        {
            chainId: 'algorand',
            address: 'ADDR_A',
            accountType: 'signing-kind',
            rank: 2,
            receiveNotifications: true,
        },
    ],
    mutedChainIds: [],
}

describe('device endpoints', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isV4 = true
        mocks.refusedScopes.clear()
        mockedQueryClient.mockResolvedValue({
            data: { id: 'new-id' },
            status: 200,
            statusText: 'OK',
        })
    })

    it('registers via POST to api/v4/devices/ with the serialized body', async () => {
        await registerDevice('live', registration)

        expect(mockedQueryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                backend: 'pera',
                deployment: 'live',
                method: 'POST',
                url: 'api/v4/devices/',
                data: {
                    push_token: 'fcm-token',
                    platform: 'ios',
                    locale: 'en-US',
                    app_version: '7.0.1',
                    accounts: [
                        {
                            address: 'ADDR_A',
                            chain: 'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k',
                            account_type: 'signing-kind',
                            receive_notifications: true,
                        },
                    ],
                    muted_chains: [],
                },
            }),
        )
    })

    it.each([
        [true, 'api/v4/devices/'],
        [false, 'api/v3/devices'],
    ])(
        'requires a readable secret for a known device only (v4: %s)',
        async (isV4, url) => {
            mocks.isV4 = isV4

            await registerDevice('live', { ...registration, id: 'DEV-1' })
            await registerDevice('live', registration)

            expect(mockedQueryClient).toHaveBeenNthCalledWith(
                1,
                expect.objectContaining({ url, deviceSecret: 'required' }),
            )
            expect(mockedQueryClient).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({ url, deviceSecret: 'ifReadable' }),
            )
        },
    )

    it('names each chain by the network of the deployment the request goes to', async () => {
        await registerDevice('developer', {
            ...registration,
            accounts: [
                ...registration.accounts,
                {
                    chainId: 'ethereum',
                    address: '0xabc',
                    accountType: 'hdWallet',
                    rank: 0,
                    receiveNotifications: true,
                },
            ],
        })

        const [{ data }] = mockedQueryClient.mock.calls[0] as [
            { data: { accounts: { chain: string }[] } },
        ]
        expect(data.accounts.map(account => account.chain)).toEqual([
            'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe',
            'eip155:11155111',
        ])
    })

    describe('muted chains', () => {
        const withEthereum: DeviceRegistration = {
            ...registration,
            accounts: [
                ...registration.accounts,
                {
                    chainId: 'ethereum',
                    address: '0xabc',
                    accountType: 'hdWallet',
                    rank: 0,
                    receiveNotifications: true,
                },
            ],
            mutedChainIds: ['ethereum'],
        }
        const sentData = () =>
            (
                mockedQueryClient.mock.calls[0] as [
                    {
                        data: {
                            accounts: { chain: string }[]
                            muted_chains: string[]
                        }
                    },
                ]
            )[0].data

        const registerEthereum = (muteChannel?: DeviceChainMuteChannel) => {
            deviceChainAdapters.reset()
            deviceChainAdapters.register({
                chainId: 'ethereum',
                accountTypeOf: () => 'hdWallet',
                rankOf: () => 0,
                ...(muteChannel === undefined ? {} : { muteChannel }),
            })
        }

        it('sends a mute for a chain that can mute', async () => {
            registerEthereum('mutedChains')

            await registerDevice('live', withEthereum)

            expect(sentData().muted_chains).toEqual(['eip155:1'])
        })

        it('drops a mute for a chain whose adapter does not say it can mute, keeping every account', async () => {
            registerEthereum()

            await registerDevice('live', withEthereum)

            expect(sentData().muted_chains).toEqual([])
            expect(sentData().accounts.map(account => account.chain)).toEqual([
                'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k',
                'eip155:1',
            ])
        })

        it('leaves out the accounts and mute of a chain whose network the deployment refuses', async () => {
            registerEthereum('mutedChains')
            mocks.refusedScopes.add('ethereum/testnet')

            await registerDevice('developer', withEthereum)

            expect(sentData().accounts.map(account => account.chain)).toEqual([
                'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe',
            ])
            expect(sentData().muted_chains).toEqual([])
        })

        it('switches off the account items of a muted chain on the account-items channel, without muted_chains', async () => {
            registerEthereum('accountItems')

            await registerDevice('live', withEthereum)

            expect(sentData().muted_chains).toEqual([])
            const [{ data }] = mockedQueryClient.mock.calls[0] as [
                { data: { accounts: { receive_notifications: boolean }[] } },
            ]
            expect(
                data.accounts.map(account => account.receive_notifications),
            ).toEqual([true, false])
        })

        it('drops a mute for a chain without a device adapter', async () => {
            deviceChainAdapters.reset()

            await registerDevice('live', withEthereum)

            expect(sentData().muted_chains).toEqual([])
        })
    })

    it('returns the response payload', async () => {
        const result = await registerDevice('live', registration)

        expect(result).toEqual({ id: 'new-id' })
    })

    describe('while v4 registration is off', () => {
        beforeEach(() => {
            mocks.isV4 = false
            deviceChainAdapters.reset()
            deviceChainAdapters.register({
                chainId: 'algorand',
                accountTypeOf: () => 'signing-kind',
                rankOf: () => 2,
                isOnV3DevicesApi: true,
            })
            deviceChainAdapters.register({
                chainId: 'ethereum',
                accountTypeOf: () => 'hdWallet',
                rankOf: () => 0,
            })
        })

        it('registers on api/v3/devices with only the chains v3 takes, and no chain field', async () => {
            await registerDevice('live', {
                ...registration,
                accounts: [
                    ...registration.accounts,
                    {
                        chainId: 'ethereum',
                        address: '0xabc',
                        accountType: 'hdWallet',
                        rank: 0,
                        receiveNotifications: true,
                    },
                ],
            })

            expect(mockedQueryClient).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'POST',
                    url: 'api/v3/devices',
                    data: expect.objectContaining({
                        accounts: [
                            {
                                address: 'ADDR_A',
                                account_type: 'signing-kind',
                                receive_notifications: true,
                            },
                        ],
                    }),
                }),
            )
        })

        it('never sends muted chains', async () => {
            await registerDevice('live', {
                ...registration,
                mutedChainIds: ['algorand'],
            })

            const [{ data }] = mockedQueryClient.mock.calls[0] as [
                { data: object },
            ]
            expect('muted_chains' in data).toBe(false)
        })

        it('switches off the items of a muted chain that mutes through its account items', async () => {
            deviceChainAdapters.reset()
            deviceChainAdapters.register({
                chainId: 'algorand',
                accountTypeOf: () => 'signing-kind',
                rankOf: () => 2,
                isOnV3DevicesApi: true,
                muteChannel: 'accountItems',
            })

            await registerDevice('live', {
                ...registration,
                mutedChainIds: ['algorand'],
            })

            const [{ data }] = mockedQueryClient.mock.calls[0] as [
                { data: { accounts: { receive_notifications: boolean }[] } },
            ]
            expect(
                data.accounts.map(account => account.receive_notifications),
            ).toEqual([false])
        })
    })

    it('deletes via DELETE to api/v3/devices with a text response', async () => {
        await deleteDevice('live', { id: 'DEV-1' }, null)

        expect(mockedQueryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                backend: 'pera',
                deployment: 'live',
                method: 'DELETE',
                url: 'api/v3/devices',
                data: { id: 'DEV-1' },
                responseType: 'text',
            }),
        )
        expect(mockedQueryClient.mock.calls[0][0]).not.toHaveProperty(
            'deviceSecret',
        )
    })

    it('deletes with the secret it is given, retried as every other request is', async () => {
        await deleteDevice('live', { id: 'DEV-1' }, 'a1')

        expect(mockedQueryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                deviceSecret: { text: 'a1' },
            }),
        )
        expect(mockedQueryClient.mock.calls[0][0]).not.toHaveProperty('retry')
    })
})

describe('isSentInDeviceRegistration', () => {
    const onAlgorand = { chains: { algorand: { address: 'ADDR_A' } } }
    const onEthereum = { chains: { ethereum: { address: '0xabc' } } }

    beforeEach(() => {
        mocks.isV4 = true
        deviceChainAdapters.reset()
        deviceChainAdapters.register({
            chainId: 'algorand',
            accountTypeOf: () => 'signing-kind',
            rankOf: () => 2,
            isOnV3DevicesApi: true,
        })
        deviceChainAdapters.register({
            chainId: 'ethereum',
            accountTypeOf: () => 'hdWallet',
            rankOf: () => 0,
        })
    })

    it('is true for an address on any chain with a device adapter on v4', () => {
        expect(isSentInDeviceRegistration(onAlgorand, 'algorand', 'live')).toBe(
            true,
        )
        expect(
            isSentInDeviceRegistration(onEthereum, 'ethereum', 'developer'),
        ).toBe(true)
    })

    it('is true only for the chains v3 takes while v4 is off', () => {
        mocks.isV4 = false

        expect(isSentInDeviceRegistration(onAlgorand, 'algorand', 'live')).toBe(
            true,
        )
        expect(isSentInDeviceRegistration(onEthereum, 'ethereum', 'live')).toBe(
            false,
        )
    })

    it('follows the API version it is given over the current flag', () => {
        mocks.isV4 = true

        expect(
            isSentInDeviceRegistration(onEthereum, 'ethereum', 'live', false),
        ).toBe(false)
    })

    it('is false for an account its chain declines to register', () => {
        deviceChainAdapters.reset()
        deviceChainAdapters.register({
            chainId: 'algorand',
            accountTypeOf: () => null,
            rankOf: () => 0,
            isOnV3DevicesApi: true,
        })

        expect(isSentInDeviceRegistration(onAlgorand, 'algorand', 'live')).toBe(
            false,
        )
    })

    it('is false on a chain the account holds no address on', () => {
        expect(isSentInDeviceRegistration(onAlgorand, 'ethereum', 'live')).toBe(
            false,
        )
    })

    it('is false on a chain without a device adapter', () => {
        deviceChainAdapters.reset()

        expect(isSentInDeviceRegistration(onAlgorand, 'algorand', 'live')).toBe(
            false,
        )
    })
})

describe('key proof endpoints', () => {
    const refusals = [
        'unknown_device',
        'invalid_nonce',
        'device_secret_mismatch',
    ]
    const key = { chain: 'some-chain', address: 'ADDR_A' }

    beforeEach(() => {
        mockedQueryClient.mockReset()
    })

    it('asks for a challenge with the hash, not the secret', async () => {
        const answer = { nonce: 'ab', missing: [key] }
        mockedQueryClient.mockResolvedValue({
            data: answer,
            status: 200,
            statusText: 'OK',
        })

        expect(
            await requestKeyProofChallenge('live', '12', {
                secretHash: 'cd',
                keys: [key],
            }),
        ).toEqual(answer)
        expect(mockedQueryClient.mock.calls).toEqual([
            [
                {
                    backend: 'pera',
                    deployment: 'live',
                    method: 'POST',
                    url: 'api/v4/devices/12/key-proofs/challenge/',
                    data: { secret_hash: 'cd', keys: [key] },
                    expectedErrorCodes: refusals,
                },
            ],
        ])
    })

    it('submits proofs only with a readable secret', async () => {
        const results = [{ ...key, result: 'proven' }]
        const body = {
            nonce: 'ab',
            proofs: [{ ...key, format: 'normal' as const, signature: 'sig' }],
        }
        mockedQueryClient.mockResolvedValue({
            data: { results },
            status: 200,
            statusText: 'OK',
        })

        expect(await submitKeyProofs('developer', '12', body)).toEqual(results)
        expect(mockedQueryClient.mock.calls).toEqual([
            [
                {
                    backend: 'pera',
                    deployment: 'developer',
                    method: 'POST',
                    url: 'api/v4/devices/12/key-proofs/',
                    deviceSecret: 'required',
                    data: body,
                    expectedErrorCodes: refusals,
                },
            ],
        ])
    })
})

describe('deviceMuteChannelOf', () => {
    const adapter = (
        chainId: string,
        muteChannel?: DeviceChainMuteChannel,
        isOnV3DevicesApi?: boolean,
    ) => ({
        chainId,
        accountTypeOf: () => 'hdWallet',
        rankOf: () => 0,
        ...(muteChannel === undefined ? {} : { muteChannel }),
        ...(isOnV3DevicesApi === undefined ? {} : { isOnV3DevicesApi }),
    })

    beforeEach(() => {
        mocks.isV4 = true
        deviceChainAdapters.reset()
        deviceChainAdapters.register(adapter('ethereum', 'mutedChains'))
        deviceChainAdapters.register(adapter('algorand', 'accountItems', true))
    })

    it('gives the adapter channel on v4 for a chain that names a network', () => {
        expect(deviceMuteChannelOf('ethereum', 'live')).toBe('mutedChains')
        expect(deviceMuteChannelOf('algorand', 'live')).toBe('accountItems')
    })

    it('is null for muted_chains while v4 registration is off', () => {
        mocks.isV4 = false

        expect(deviceMuteChannelOf('ethereum', 'live')).toBeNull()
    })

    it('keeps the account-items channel on v3 for a chain v3 takes', () => {
        mocks.isV4 = false

        expect(deviceMuteChannelOf('algorand', 'live')).toBe('accountItems')
    })

    it('is null on v3 for an account-items chain v3 does not take', () => {
        mocks.isV4 = false
        deviceChainAdapters.register(adapter('base', 'accountItems'))

        expect(deviceMuteChannelOf('base', 'live')).toBeNull()
    })

    it('follows the API version it is given over the current flag', () => {
        expect(deviceMuteChannelOf('ethereum', 'live', false)).toBeNull()
    })

    it('is null for an adapter with no channel', () => {
        deviceChainAdapters.reset()
        deviceChainAdapters.register(adapter('ethereum'))

        expect(deviceMuteChannelOf('ethereum', 'live')).toBeNull()
    })

    it('is null for a chain without a device adapter', () => {
        deviceChainAdapters.reset()

        expect(deviceMuteChannelOf('ethereum', 'live')).toBeNull()
    })

    it('is null on v4 for a chain with no registration network', () => {
        deviceChainAdapters.register(adapter('base', 'mutedChains'))

        expect(deviceMuteChannelOf('base', 'live')).toBeNull()
    })
})
