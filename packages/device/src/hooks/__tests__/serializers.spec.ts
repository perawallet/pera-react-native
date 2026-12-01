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

import { describe, expect, it } from 'vitest'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { DeviceChainMuteChannel } from '../../registrations/chain-adapter'
import {
    toDeviceRegistrationRequest,
    toV3DeviceRegistrationRequest,
} from '../serializers'
import type { DeviceRegistration } from '../../models'

const FIRST_CHAIN = 'algorand' as ChainId
const SECOND_CHAIN = 'ethereum' as ChainId
const UNNAMED_CHAIN = 'base' as ChainId

const FIRST_CAIP2 = 'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k'
const SECOND_CAIP2 = 'eip155:1'

const chainOf = (chainId: ChainId): string | null =>
    ({ [FIRST_CHAIN]: FIRST_CAIP2, [SECOND_CHAIN]: SECOND_CAIP2 })[
        chainId as string
    ] ?? null

const MUTE_CHANNELS: Record<string, DeviceChainMuteChannel> = {
    [FIRST_CHAIN]: 'accountItems',
    [SECOND_CHAIN]: 'mutedChains',
    [UNNAMED_CHAIN]: 'mutedChains',
}

const muteChannelOf = (chainId: ChainId) => MUTE_CHANNELS[chainId] ?? null

const serialize = (registration: DeviceRegistration) =>
    toDeviceRegistrationRequest(registration, chainOf, muteChannelOf)

// The chain names the kinds and ranks them; serialization only compares ranks.
const SIGNING = {
    chainId: FIRST_CHAIN,
    accountType: 'signing-kind',
    rank: 2,
} as const
const WATCH = {
    chainId: FIRST_CHAIN,
    accountType: 'watch-kind',
    rank: 1,
} as const

const baseRegistration: DeviceRegistration = {
    pushToken: 'fcm-token',
    platform: 'ios',
    locale: 'en-US',
    appVersion: '7.0.1',
    accounts: [],
    mutedChainIds: [],
}

describe('toDeviceRegistrationRequest', () => {
    it('maps the domain payload onto the wire shape', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request).toEqual({
            push_token: 'fcm-token',
            platform: 'ios',
            locale: 'en-US',
            app_version: '7.0.1',
            accounts: [
                {
                    address: 'ADDR_A',
                    chain: FIRST_CAIP2,
                    account_type: 'signing-kind',
                    receive_notifications: true,
                },
            ],
            muted_chains: [],
        })
    })

    it('sends the display currency the user picked', () => {
        const request = serialize({
            ...baseRegistration,
            currency: 'TRY',
        })

        expect(request.currency).toBe('TRY')
    })

    it('omits currency when the registration carries none', () => {
        const request = serialize(baseRegistration)

        expect('currency' in request).toBe(false)
    })

    it('omits an over-long currency rather than truncating it', () => {
        const request = serialize({
            ...baseRegistration,
            currency: 'TOOLONGCURRENCY',
        })

        expect('currency' in request).toBe(false)
    })

    it('omits id when the registration has none', () => {
        const request = serialize(baseRegistration)

        expect('id' in request).toBe(false)
    })

    it('includes id when the registration carries one', () => {
        const request = serialize({
            ...baseRegistration,
            id: '3502762836822418987',
        })

        expect(request.id).toBe('3502762836822418987')
    })

    it('never emits the v1-only model, application or is_watch_account fields', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...WATCH,
                    receiveNotifications: false,
                },
            ],
        })

        expect(Object.keys(request).sort()).toEqual([
            'accounts',
            'app_version',
            'locale',
            'muted_chains',
            'platform',
            'push_token',
        ])
        // `rank` decides deduplication locally and never reaches the wire.
        expect(Object.keys(request.accounts[0]).sort()).toEqual([
            'account_type',
            'address',
            'chain',
            'receive_notifications',
        ])
    })

    it('deduplicates repeated addresses, the higher-ranked registration winning', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: true,
                },
                {
                    address: 'ADDR_A',
                    ...WATCH,
                    receiveNotifications: false,
                },
            ],
        })

        expect(request.accounts).toEqual([
            {
                address: 'ADDR_A',
                chain: FIRST_CAIP2,
                account_type: 'signing-kind',
                receive_notifications: true,
            },
        ])
    })

    it('registers a duplicated address under the higher rank when the watch entry comes first', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...WATCH,
                    receiveNotifications: true,
                },
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request.accounts).toEqual([
            {
                address: 'ADDR_A',
                chain: FIRST_CAIP2,
                account_type: 'signing-kind',
                receive_notifications: true,
            },
        ])
    })

    it('registers a duplicated address under the higher rank when the watch entry comes last', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: true,
                },
                {
                    address: 'ADDR_A',
                    ...WATCH,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request.accounts).toEqual([
            {
                address: 'ADDR_A',
                chain: FIRST_CAIP2,
                account_type: 'signing-kind',
                receive_notifications: true,
            },
        ])
    })

    it('keeps the last entry when two duplicates rank equally', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: true,
                },
                {
                    address: 'ADDR_A',
                    ...SIGNING,
                    receiveNotifications: false,
                },
            ],
        })

        expect(request.accounts).toEqual([
            {
                address: 'ADDR_A',
                chain: FIRST_CAIP2,
                account_type: 'signing-kind',
                receive_notifications: false,
            },
        ])
    })

    it('emits an empty accounts array rather than omitting the field', () => {
        const request = serialize(baseRegistration)

        expect(request.accounts).toEqual([])
    })

    it('names each account by the chain the deployment serves it on', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                { address: 'ADDR_A', ...SIGNING, receiveNotifications: true },
                {
                    address: '0xabc',
                    ...SIGNING,
                    chainId: SECOND_CHAIN,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request.accounts.map(account => account.chain)).toEqual([
            FIRST_CAIP2,
            SECOND_CAIP2,
        ])
    })

    it('keeps one address registered on two chains as two items', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                { address: 'SHARED', ...SIGNING, receiveNotifications: true },
                {
                    address: 'SHARED',
                    ...WATCH,
                    chainId: SECOND_CHAIN,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request.accounts).toEqual([
            {
                address: 'SHARED',
                chain: FIRST_CAIP2,
                account_type: 'signing-kind',
                receive_notifications: true,
            },
            {
                address: 'SHARED',
                chain: SECOND_CAIP2,
                account_type: 'watch-kind',
                receive_notifications: true,
            },
        ])
    })

    it('leaves out an account on a chain the deployment cannot name', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [
                { address: 'ADDR_A', ...SIGNING, receiveNotifications: true },
                {
                    address: '0xdef',
                    ...SIGNING,
                    chainId: UNNAMED_CHAIN,
                    receiveNotifications: true,
                },
            ],
        })

        expect(request.accounts.map(account => account.address)).toEqual([
            'ADDR_A',
        ])
    })
})

describe('muted chains', () => {
    const onBoth = [
        { address: 'ADDR_A', ...SIGNING, receiveNotifications: true },
        {
            address: '0xabc',
            ...SIGNING,
            chainId: SECOND_CHAIN,
            receiveNotifications: true,
        },
    ]

    it('sends a muted chain with an account on it as its CAIP-2 id', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [SECOND_CHAIN],
        })

        expect(request.muted_chains).toEqual([SECOND_CAIP2])
    })

    it('names the chain on the deployment the request goes to', () => {
        const request = toDeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: onBoth,
                mutedChainIds: [SECOND_CHAIN],
            },
            chainId => (chainId === SECOND_CHAIN ? 'eip155:11155111' : null),
            muteChannelOf,
        )

        expect(request.muted_chains).toEqual(['eip155:11155111'])
    })

    it('leaves out a muted chain no account is on', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: [onBoth[0]],
            mutedChainIds: [SECOND_CHAIN],
        })

        expect(request.muted_chains).toEqual([])
    })

    it('leaves out a muted chain the deployment cannot name', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [UNNAMED_CHAIN],
        })

        expect(request.muted_chains).toEqual([])
    })

    it('collapses a chain muted twice', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [SECOND_CHAIN, SECOND_CHAIN],
        })

        expect(request.muted_chains).toEqual([SECOND_CAIP2])
    })

    it('does not change what each account receives', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [SECOND_CHAIN],
        })

        expect(
            request.accounts.map(account => account.receive_notifications),
        ).toEqual([true, true])
    })

    it('is absent from the v3 request', () => {
        const request = toV3DeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: onBoth,
                mutedChainIds: [FIRST_CHAIN],
            },
            () => true,
            muteChannelOf,
        )

        expect('muted_chains' in request).toBe(false)
    })

    it('leaves out a muted chain whose mute channel is null', () => {
        const request = toDeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: onBoth,
                mutedChainIds: [SECOND_CHAIN],
            },
            chainOf,
            () => null,
        )

        expect(request.muted_chains).toEqual([])
        expect(
            request.accounts.map(account => account.receive_notifications),
        ).toEqual([true, true])
    })

    it('keeps a Base mute when an account is registered on Base', () => {
        const baseChainOf = (chainId: ChainId) =>
            chainId === 'base' ? 'eip155:8453' : chainOf(chainId)

        const request = toDeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: [
                    ...onBoth,
                    {
                        address: '0xabc',
                        ...SIGNING,
                        chainId: UNNAMED_CHAIN,
                        receiveNotifications: true,
                    },
                ],
                mutedChainIds: [UNNAMED_CHAIN],
            },
            baseChainOf,
            muteChannelOf,
        )

        expect(request.muted_chains).toEqual(['eip155:8453'])
        expect(
            request.accounts.map(account => account.receive_notifications),
        ).toEqual([true, true, true])
    })

    it('keeps a Base mute when Base is the only registered chain', () => {
        const request = toDeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: [
                    {
                        address: '0xabc',
                        ...SIGNING,
                        chainId: UNNAMED_CHAIN,
                        receiveNotifications: true,
                    },
                ],
                mutedChainIds: [UNNAMED_CHAIN],
            },
            chainId => (chainId === UNNAMED_CHAIN ? 'eip155:8453' : null),
            muteChannelOf,
        )

        expect(request.muted_chains).toEqual(['eip155:8453'])
    })
})

describe('muting a chain through its account items', () => {
    const onBoth = [
        { address: 'ADDR_A', ...SIGNING, receiveNotifications: true },
        {
            address: '0xabc',
            ...SIGNING,
            chainId: SECOND_CHAIN,
            receiveNotifications: true,
        },
    ]

    it('switches off every item on the muted chain and leaves other chains alone', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [FIRST_CHAIN],
        })

        expect(
            request.accounts.map(account => account.receive_notifications),
        ).toEqual([false, true])
    })

    it('never puts the chain in muted_chains', () => {
        const request = serialize({
            ...baseRegistration,
            accounts: onBoth,
            mutedChainIds: [FIRST_CHAIN],
        })

        expect(request.muted_chains).toEqual([])
    })

    it.each([
        { accountOn: true, muted: false, expected: true },
        { accountOn: true, muted: true, expected: false },
        { accountOn: false, muted: false, expected: false },
        { accountOn: false, muted: true, expected: false },
    ])(
        'sends $expected for an account that is on=$accountOn on a network muted=$muted',
        ({ accountOn, muted, expected }) => {
            const request = serialize({
                ...baseRegistration,
                accounts: [
                    {
                        address: 'ADDR_A',
                        ...SIGNING,
                        receiveNotifications: accountOn,
                    },
                ],
                mutedChainIds: muted ? [FIRST_CHAIN] : [],
            })

            expect(request.accounts[0].receive_notifications).toBe(expected)
        },
    )

    it('sends v3 items off for a muted chain and no muted_chains key', () => {
        const request = toV3DeviceRegistrationRequest(
            {
                ...baseRegistration,
                accounts: onBoth,
                mutedChainIds: [FIRST_CHAIN],
            },
            chainId => chainId === FIRST_CHAIN,
            muteChannelOf,
        )

        expect(request.accounts.map(a => a.receive_notifications)).toEqual([
            false,
        ])
        expect('muted_chains' in request).toBe(false)
    })
})
