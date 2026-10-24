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

import { describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    formatCurrency,
    truncateAlgorandAddress,
} from '@perawallet/wallet-core-shared'
import { watchStateSchema, type WatchRequestSummary } from '../protocol'
import { MAX_WIDGET_NFTS } from '@modules/widgets'
import { buildWatchState, qrKeyOf, type BuildWatchStateInput } from '../state'
import fixture from './fixtures/watch-state.json'

const MULTISIG_ADDRESS = 'M'.repeat(58)

const request = (
    overrides: Partial<WatchRequestSummary> = {},
): WatchRequestSummary => ({
    id: 'multisig:sr-1',
    source: 'multisig',
    createdAt: 1000,
    title: 'Payment',
    accountName: 'Team Treasury',
    dappName: 'Example Swap',
    sharedAccountAddress: MULTISIG_ADDRESS,
    amount: '12.5 USDC',
    approval: {
        digest: 'abc123',
        fromName: 'Team Treasury',
        fromAddress: 'MMMMM...MMMMM',
        toName: 'Alice',
        toAddress: 'AAAAA...AAAAA',
        fee: '0.001 ALGO',
    },
    ...overrides,
})

const baseInput = (): BuildWatchStateInput => ({
    locale: 'en',
    network: { isMainnet: true, label: 'MainNet' },
    isPrivacyMode: false,
    hasAccounts: true,
    strings: { requests: 'Requests' },
    now: 5000,
    currencyCode: 'USD',
    usdToPreferred: new Decimal(1),
    requests: [request()],
    portfolio: {
        total: new Decimal('1234.5'),
        totalAlgo: new Decimal('6500.12'),
        change: { absolute: new Decimal('58.79'), percent: new Decimal(5) },
        accounts: [
            { name: 'Main', value: new Decimal('1000') },
            { name: 'Savings', value: null },
        ],
    },
    receive: [
        {
            address: 'A'.repeat(58),
            name: 'Main',
            paymentUri: 'algorand://AAAA',
            chain: 'algorand:mainnet',
        },
    ],
    favorites: [
        {
            assetId: '31566704',
            name: 'USDC',
            unitName: 'USDC',
            usdPrice: new Decimal('1'),
            isPriceAlertEnabled: true,
            canToggleAlert: true,
        },
    ],
    nfts: [
        {
            assetId: '286018494',
            title: 'Cat #7',
            collectionName: 'Cats',
            imageUrl: 'https://example.test/cat.png',
        },
    ],
})

const build = (overrides: Partial<BuildWatchStateInput> = {}) => {
    const state = buildWatchState({ ...baseInput(), ...overrides })
    if (!state) throw new Error('expected a state')
    return state
}

describe('buildWatchState', () => {
    it('builds a state the schema accepts', () => {
        const state = build()

        expect(watchStateSchema.parse(state)).toEqual(state)
        expect(state.updatedAt).toBe(5000)
        expect(state.requests).toHaveLength(1)
    })

    it('hides amounts, names, QR codes and NFTs in privacy mode', () => {
        const state = build({
            isPrivacyMode: true,
            requests: [
                // A field the schema doesn't have yet: privacy mode must not carry it.
                {
                    ...request(),
                    futureField: 'secret',
                } as WatchRequestSummary,
                request({ id: 'dapp:1', source: 'dapp' }),
            ],
        })

        expect(state.isPrivacyMode).toBe(true)
        expect(state.portfolio).toBeNull()
        expect(state.favorites).toBeNull()
        expect(state.receive).toEqual([])
        expect(state.nfts).toBeNull()
        // The exact shape: an extra key, like `futureField`, fails here.
        const hidden = (id: string, source: 'multisig' | 'dapp') => ({
            id,
            source,
            createdAt: 1000,
            title: 'Payment',
            accountName: null,
            dappName: null,
            sharedAccountAddress: null,
            amount: null,
            approval: null,
        })
        expect(state.requests).toEqual([
            hidden('multisig:sr-1', 'multisig'),
            hidden('dapp:1', 'dapp'),
        ])
    })

    it('keeps request details outside privacy mode', () => {
        const [row] = build().requests

        expect(row.accountName).toBe('Team Treasury')
        expect(row.sharedAccountAddress).toBe(MULTISIG_ADDRESS)
        expect(row.amount).toBe('12.5 USDC')
        expect(row.approval?.digest).toBe('abc123')
    })

    it('waits for loading parts', () => {
        const input = baseInput()

        expect(buildWatchState({ ...input, favorites: undefined })).toBe(
            undefined,
        )
        expect(buildWatchState({ ...input, nfts: undefined })).toBe(undefined)
        expect(buildWatchState({ ...input, portfolio: undefined })).toBe(
            undefined,
        )
        expect(buildWatchState({ ...input, requests: undefined })).toBe(
            undefined,
        )
    })

    it('does not wait for parts that privacy mode withholds', () => {
        const state = buildWatchState({
            ...baseInput(),
            isPrivacyMode: true,
            portfolio: undefined,
            favorites: undefined,
            nfts: undefined,
        })

        expect(state).toBeDefined()
    })

    it('still waits for requests in privacy mode', () => {
        const state = buildWatchState({
            ...baseInput(),
            isPrivacyMode: true,
            requests: undefined,
        })

        expect(state).toBeUndefined()
    })

    it('clears everything without accounts', () => {
        const state = build({
            hasAccounts: false,
            requests: undefined,
            portfolio: undefined,
            favorites: undefined,
            nfts: undefined,
        })

        expect(state.requests).toEqual([])
        expect(state.portfolio).toBeNull()
        expect(state.receive).toEqual([])
        expect(state.favorites).toBeNull()
        expect(state.nfts).toBeNull()
    })

    it('keys each receive QR by its payment URI', () => {
        const target = baseInput().receive[0]
        const state = build({
            receive: [
                target,
                { ...target, name: 'Other', paymentUri: 'algorand://BBBB' },
                { ...target, name: 'Same URI' },
            ],
        })

        const [first, second, third] = state.receive

        expect(first.qrKey).toMatch(/^[0-9a-f]{32}$/)
        expect(second.qrKey).not.toBe(first.qrKey)
        expect(third.qrKey).toBe(first.qrKey)
    })

    it('shows a shortened address and never the full one', () => {
        vi.mocked(truncateAlgorandAddress).mockReturnValueOnce('AAAAA...AAAAA')

        const [target] = build().receive

        expect(truncateAlgorandAddress).toHaveBeenCalledWith('A'.repeat(58))
        expect(target.shortAddress).toBe('AAAAA...AAAAA')
        expect(JSON.stringify(target)).not.toContain('A'.repeat(58))
    })

    it('formats the portfolio total and the 24h change', () => {
        vi.mocked(formatCurrency).mockClear()

        const { portfolio } = build()

        expect(formatCurrency).toHaveBeenCalledWith(
            new Decimal('1234.5'),
            2,
            'USD',
            'en',
        )
        expect(formatCurrency).toHaveBeenCalledWith(
            new Decimal('58.79'),
            2,
            'USD',
            'en',
        )

        expect(portfolio?.total).toBe(
            formatCurrency(new Decimal('1234.5'), 2, 'USD', 'en'),
        )
        expect(portfolio?.totalAlgo).toBe(
            `${formatCurrency(new Decimal('6500.12'), 2, 'ALGO', 'en')} ALGO`,
        )
        expect(portfolio?.change).toEqual({
            formatted: `+${formatCurrency(new Decimal('58.79'), 2, 'USD', 'en')}`,
            percent: '5.00%',
            isPositive: true,
        })
        expect(portfolio?.accounts).toEqual([
            {
                name: 'Main',
                value: formatCurrency(new Decimal('1000'), 2, 'USD', 'en'),
            },
            { name: 'Savings', value: null },
        ])
    })

    it('marks a falling portfolio with a minus sign and no plus', () => {
        const { portfolio } = build({
            portfolio: {
                ...baseInput().portfolio!,
                change: {
                    absolute: new Decimal('-20'),
                    percent: new Decimal('-1.5'),
                },
            },
        })

        expect(portfolio?.change).toEqual({
            formatted: `-${formatCurrency(new Decimal(20), 2, 'USD', 'en')}`,
            percent: '1.50%',
            isPositive: false,
        })
    })

    it('treats an unchanged portfolio as positive without a sign', () => {
        const { portfolio } = build({
            portfolio: {
                ...baseInput().portfolio!,
                change: { absolute: new Decimal(0), percent: new Decimal(0) },
            },
        })

        expect(portfolio?.change?.isPositive).toBe(true)
        expect(portfolio?.change?.formatted).toBe(
            formatCurrency(new Decimal(0), 2, 'USD', 'en'),
        )
    })

    it('leaves unknown portfolio values null', () => {
        const { portfolio } = build({
            portfolio: {
                total: null,
                totalAlgo: null,
                change: null,
                accounts: [],
            },
        })

        expect(portfolio).toEqual({
            total: null,
            totalAlgo: null,
            change: null,
            accounts: [],
        })
    })

    it('names the unit when the preferred currency is ALGO', () => {
        const { portfolio } = build({ currencyCode: 'ALGO' })

        expect(portfolio?.total).toBe(
            `${formatCurrency(new Decimal('1234.5'), 2, 'ALGO', 'en')} ALGO`,
        )
    })

    it('prices favorites in the preferred currency', () => {
        vi.mocked(formatCurrency).mockClear()

        const state = build({
            currencyCode: 'EUR',
            usdToPreferred: new Decimal('0.9'),
            favorites: [
                { ...baseInput().favorites![0], usdPrice: new Decimal('2') },
            ],
        })

        expect(formatCurrency).toHaveBeenCalledWith(
            new Decimal('1.8'),
            4,
            'EUR',
            'en',
        )
        expect(state.favorites?.[0]).toEqual({
            assetId: '31566704',
            name: 'USDC',
            unitName: 'USDC',
            price: formatCurrency(new Decimal('1.8'), 4, 'EUR', 'en'),
            isPriceAlertEnabled: true,
            canToggleAlert: true,
        })
    })

    it('leaves a favorite price null when the price or the rate is unknown', () => {
        const [favorite] = baseInput().favorites!

        const withoutPrice = build({
            favorites: [{ ...favorite, usdPrice: null }],
        })
        const withoutRate = build({ usdToPreferred: null })

        expect(withoutPrice.favorites?.[0].price).toBeNull()
        expect(withoutRate.favorites?.[0].price).toBeNull()
    })

    it('keys each NFT image by its asset id and omits an empty collection', () => {
        const [nft] = baseInput().nfts!
        const state = build({
            nfts: [nft, { ...nft, assetId: '1', collectionName: undefined }],
        })

        expect(state.nfts?.[0]).toEqual({
            assetId: '286018494',
            title: 'Cat #7',
            collectionName: 'Cats',
            imageKey: '286018494',
        })
        expect(state.nfts?.[1]).toEqual({
            assetId: '1',
            title: 'Cat #7',
            imageKey: '1',
        })
        expect(state.nfts?.[1]).not.toHaveProperty('collectionName')
    })
})

describe('buildWatchState nfts', () => {
    const candidate = (assetId: string, imageUrl = 'https://x/img.png') => ({
        assetId,
        title: `NFT ${assetId}`,
        imageUrl,
    })

    it('lists only NFTs whose image will be sent', () => {
        const state = build({
            nfts: [
                candidate('../etc'),
                candidate('1'),
                candidate('2', 'http://x/img.png'),
                candidate('3', 'ipfs://abc'),
                candidate('4'),
            ],
        })

        expect(state.nfts?.map(nft => nft.assetId)).toEqual(['1', '4'])
        expect(state.nfts?.map(nft => nft.imageKey)).toEqual(['1', '4'])
    })

    it('caps the list at the widget limit, in order', () => {
        const state = build({
            nfts: Array.from({ length: MAX_WIDGET_NFTS + 5 }, (_, i) =>
                candidate(String(i + 1)),
            ),
        })

        expect(state.nfts).toHaveLength(MAX_WIDGET_NFTS)
        expect(state.nfts?.[0].assetId).toBe('1')
        expect(state.nfts?.at(-1)?.assetId).toBe(String(MAX_WIDGET_NFTS))
    })
})

describe('qrKeyOf', () => {
    it('is the first 32 hex characters of the SHA-256 of the UTF-8 URI', () => {
        expect(qrKeyOf('')).toBe('e3b0c44298fc1c149afbf4c8996fb924')
        expect(qrKeyOf('héllo ✓')).toBe('5657cdef8a85a584e0e961e6f8247cf5')
    })

    it('differs per URI and repeats per URI', () => {
        expect(qrKeyOf('algorand://A')).not.toBe(qrKeyOf('algorand://B'))
        expect(qrKeyOf('algorand://A')).toBe(qrKeyOf('algorand://A'))
    })
})

describe('shared fixture', () => {
    it('matches the shared fixture', () => {
        const parsed = watchStateSchema.parse(fixture)

        // The schema strips unknown keys, so equality also proves the
        // fixture carries nothing the Swift mirror would not know about.
        expect(parsed).toEqual(fixture)
        expect(parsed.requests[0].approval).not.toBeNull()
        expect(parsed.requests[1].approval).toBeNull()
    })
})
