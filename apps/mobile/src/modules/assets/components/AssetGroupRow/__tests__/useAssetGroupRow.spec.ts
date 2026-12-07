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

import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import type { AssetFiatConverter } from '../../../hooks/useAssetListFiatConverter'
import type {
    AssetGroupItem,
    GroupedHoldingMember,
} from '../../../utils/groupedHoldings'
import { useAssetGroupRow } from '../useAssetGroupRow'

type Holding = { scope: ChainScope; assetId: string }

const USDC = { assetId: '31566704', name: 'USD Coin' } as PeraAsset

const withTier = (verificationTier: string) =>
    ({ ...USDC, peraMetadata: { verificationTier } }) as PeraAsset

const member = (
    chainId: 'algorand' | 'ethereum',
    asset: Nullable<PeraAsset> = USDC,
    assetId: string = chainId,
): GroupedHoldingMember<Holding> => ({
    holding: { scope: { chainId, networkId: 'mainnet' }, assetId },
    asset,
    displayAmount: new Decimal(1),
    usdPrice: new Decimal(1),
    usdChange24hPercent: null,
    isUnreadZero: false,
})

const groupOf = (
    members: GroupedHoldingMember<Holding>[],
    usdValue: Nullable<Decimal>,
): AssetGroupItem<Holding> => ({
    kind: 'group',
    group: {
        id: 'usdc',
        name: 'USD Coin',
        symbol: 'USDC',
    },
    members,
    amount: null,
    usdValue,
    isExpanded: false,
})

// Doubles the USD value into "EUR", so the result shows conversion happened.
const toEur: AssetFiatConverter = (_ref, usdPrice, amount) => ({
    displayCurrency: 'EUR',
    value: usdPrice ? amount.mul(usdPrice).mul(2) : null,
})

describe('useAssetGroupRow', () => {
    beforeEach(() => {
        registerEthereumChain()
    })

    afterEach(() => {
        restoreAlgorandOnlyChains()
    })

    it("converts the group's USD total to the preferred currency, as a plain amount", () => {
        const convertFiat = vi.fn(toEur)

        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [member('algorand'), member('ethereum')],
                    new Decimal('4'),
                ),
                convertFiat,
            }),
        )

        expect(result.current.fiat.displayCurrency).toBe('EUR')
        expect(result.current.fiat.value?.toString()).toBe('8')
        expect(convertFiat.mock.calls[0]?.[0]).toBeNull()
        expect(result.current.chainIds).toEqual(['algorand', 'ethereum'])
        expect(result.current.iconChainId).toBe('algorand')
        expect(result.current.icon).toBe(USDC)
    })

    it('leaves the value unknown while the USD total is', () => {
        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf([member('algorand'), member('ethereum')], null),
                convertFiat: toEur,
            }),
        )

        expect(result.current.fiat).toEqual({
            displayCurrency: 'EUR',
            value: null,
        })
    })

    it("takes the most precise member's decimals, so the summed amount keeps its digits", () => {
        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [
                        member('algorand', { ...USDC, decimals: 6 }),
                        member('ethereum', { ...USDC, decimals: 18 }),
                        member('ethereum', null, 'unsynced'),
                    ],
                    null,
                ),
                convertFiat: toEur,
            }),
        )

        expect(result.current.decimals).toBe(18)
    })

    it("has no icon while the first member's metadata hasn't synced", () => {
        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [member('algorand', null), member('ethereum')],
                    null,
                ),
                convertFiat: toEur,
            }),
        )

        expect(result.current.icon).toBeNull()
    })

    it('draws the icon from the first member that has a logo', () => {
        const withLogo = {
            ...USDC,
            peraMetadata: { logo: 'https://cdn/usdc.png' },
        } as PeraAsset

        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [member('algorand'), member('ethereum', withLogo)],
                    null,
                ),
                convertFiat: toEur,
            }),
        )

        expect(result.current.icon).toBe(withLogo)
        expect(result.current.iconChainId).toBe('ethereum')
    })

    it('keeps a native member as the icon over a token with a logo that sorts first', () => {
        const ether = { assetId: 'native', name: 'Ether' } as PeraAsset
        const weth = {
            assetId: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            peraMetadata: { logo: 'https://cdn/weth.png' },
        } as PeraAsset

        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [
                        member('algorand', weth),
                        member('ethereum', ether, 'native'),
                    ],
                    null,
                ),
                convertFiat: toEur,
            }),
        )

        expect(result.current.icon).toBe(ether)
        expect(result.current.iconChainId).toBe('ethereum')
    })

    it('has no icon chain with no members', () => {
        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf([], null),
                convertFiat: toEur,
            }),
        )

        expect(result.current.iconChainId).toBeNull()
    })

    it('lists a network once when two of its holdings share the group', () => {
        const { result } = renderHook(() =>
            useAssetGroupRow({
                item: groupOf(
                    [
                        member('algorand', USDC, '31566704'),
                        member('ethereum', USDC, '0xA0b8'),
                        member('ethereum', USDC, '0xFF97'),
                    ],
                    null,
                ),
                convertFiat: toEur,
            }),
        )

        expect(result.current.chainIds).toEqual(['algorand', 'ethereum'])
    })

    describe('verification badge', () => {
        const badgeOf = (members: GroupedHoldingMember<Holding>[]) =>
            renderHook(() =>
                useAssetGroupRow({
                    item: groupOf(members, null),
                    convertFiat: toEur,
                }),
            ).result.current

        it('shows the badge its members share', () => {
            const result = badgeOf([
                member('algorand', withTier('verified')),
                member('ethereum', withTier('verified')),
            ])

            expect(result.verificationIcon).toBe('assets/verified')
            expect(result.isSuspicious).toBe(false)
        })

        it('shows the most cautious tier when members differ', () => {
            const result = badgeOf([
                member('algorand', withTier('trusted')),
                member('ethereum', withTier('verified')),
            ])

            expect(result.verificationIcon).toBe('assets/verified')
        })

        it('shows no badge when any member is unverified', () => {
            const result = badgeOf([
                member('algorand', withTier('verified')),
                member('ethereum', USDC),
            ])

            expect(result.verificationIcon).toBeNull()
        })

        it('never hides a suspicious member behind a verified one', () => {
            const result = badgeOf([
                member('algorand', withTier('verified')),
                member('ethereum', withTier('suspicious')),
            ])

            expect(result.verificationIcon).toBe('assets/suspicious')
            expect(result.isSuspicious).toBe(true)
        })

        it("counts a chain's native coin as trusted", () => {
            const result = badgeOf([
                member('algorand', withTier('trusted')),
                member('ethereum', USDC, 'native'),
            ])

            expect(result.verificationIcon).toBe('assets/trusted')
        })

        it("doesn't count a chain's native id on another chain as native", () => {
            const result = badgeOf([
                member('algorand', withTier('trusted')),
                member('ethereum', USDC, '0'),
            ])

            expect(result.verificationIcon).toBeNull()
        })

        it("isn't trusted on a chain this build doesn't register", () => {
            restoreAlgorandOnlyChains()

            const result = badgeOf([
                member('algorand', withTier('trusted')),
                member('ethereum', USDC, 'native'),
            ])

            expect(result.verificationIcon).toBeNull()
        })

        it('shows a suspicious member before the other networks sync', () => {
            const result = badgeOf([
                member('algorand', null),
                member('ethereum', withTier('suspicious')),
            ])

            expect(result.verificationIcon).toBe('assets/suspicious')
            expect(result.isSuspicious).toBe(true)
        })

        it('shows no other badge until every network has synced', () => {
            const result = badgeOf([
                member('algorand', withTier('verified')),
                member('ethereum', null),
            ])

            expect(result.verificationIcon).toBeNull()
            expect(result.isSuspicious).toBe(false)
        })
    })

    describe('unitPrice', () => {
        const priced = (
            m: GroupedHoldingMember<Holding>,
            usdPrice: Nullable<Decimal>,
            change: Nullable<string>,
        ): GroupedHoldingMember<Holding> => ({
            ...m,
            usdPrice,
            usdChange24hPercent: change === null ? null : new Decimal(change),
        })

        const unitPriceOf = (members: GroupedHoldingMember<Holding>[]) =>
            renderHook(() =>
                useAssetGroupRow({
                    item: groupOf(members, new Decimal(4)),
                    convertFiat: toEur,
                }),
            ).result.current.unitPrice

        it("takes the native member's price and move over a token's", () => {
            const unitPrice = unitPriceOf([
                priced(member('algorand'), new Decimal(1), '0.5'),
                priced(
                    member('ethereum', USDC, 'native'),
                    new Decimal(3),
                    '-1.255',
                ),
            ])

            expect(unitPrice?.value.toString()).toBe('6')
            expect(unitPrice?.displayCurrency).toBe('EUR')
            expect(unitPrice?.change24hPercent?.toString()).toBe('-1.26')
        })

        it('uses the first priced member when the native one is unpriced', () => {
            const unitPrice = unitPriceOf([
                priced(member('algorand'), new Decimal(2), '2'),
                priced(member('ethereum', USDC, 'native'), null, null),
            ])

            expect(unitPrice?.value.toString()).toBe('4')
            expect(unitPrice?.change24hPercent?.toString()).toBe('2')
        })

        it('skips a zero-priced member for a later priced one', () => {
            const unitPrice = unitPriceOf([
                priced(member('algorand'), new Decimal(0), null),
                priced(member('ethereum', USDC, 'native'), new Decimal(3), '1'),
            ])

            expect(unitPrice?.value.toString()).toBe('6')
        })

        it('is null when no member is priced', () => {
            expect(
                unitPriceOf([
                    priced(member('algorand'), null, null),
                    priced(member('ethereum'), null, null),
                ]),
            ).toBeNull()
        })
    })
})
