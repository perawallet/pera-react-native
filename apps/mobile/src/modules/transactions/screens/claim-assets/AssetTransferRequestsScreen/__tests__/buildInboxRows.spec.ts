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
import { Decimal } from 'decimal.js'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { AssetInboxRequest } from '@perawallet/wallet-core-transactions'
import {
    buildInboxRows,
    inboxRowUsdValue,
    type BuildInboxRowsInput,
} from '../buildInboxRows'
import type { ClaimRow, InboxRequestRow, TokenRow } from '../inboxRequestRow'

const ALGORAND = { chainId: 'algorand', networkId: 'mainnet' } as ChainScope
const ETHEREUM = { chainId: 'ethereum', networkId: 'mainnet' } as ChainScope
const BASE = { chainId: 'base', networkId: 'mainnet' } as ChainScope

const assetOf = (assetId: string, tier?: string, decimals = 0) =>
    ({
        assetId,
        name: assetId,
        decimals,
        peraMetadata: tier ? { verificationTier: tier } : undefined,
    }) as unknown as PeraAsset

const token = (
    scope: ChainScope,
    assetId: string,
    {
        amount = '1',
        usdPrice = null as string | null,
        tier,
    }: { amount?: string; usdPrice?: string | null; tier?: string } = {},
): TokenRow => ({
    kind: 'token',
    key: `token|${scope.chainId}|${assetId}`,
    scope,
    address: '0xabc',
    asset: assetOf(assetId, tier),
    amount: new Decimal(amount),
    usdPrice: usdPrice === null ? null : new Decimal(usdPrice),
})

const claim = (
    assetId: string,
    {
        totalAmount = '1000',
        usdValue = null as string | null,
        tier,
    }: { totalAmount?: string; usdValue?: string | null; tier?: string } = {},
): ClaimRow => ({
    kind: 'claim',
    key: `claim|${assetId}`,
    scope: ALGORAND,
    index: 0,
    request: {
        asset: assetOf(assetId, tier, 3),
        totalAmount: new Decimal(totalAmount),
        usdValue: usdValue === null ? null : new Decimal(usdValue),
    } as unknown as AssetInboxRequest,
})

const keysOf = (rows: InboxRequestRow[]) =>
    rows.map(row => (row.kind === 'header' ? `# ${row.chainId}` : row.key))

const build = (overrides: Partial<BuildInboxRowsInput>) =>
    buildInboxRows({
        claimRows: [],
        tokenRows: [],
        scopes: [ALGORAND, ETHEREUM, BASE],
        sortOrder: 'value',
        isValuedOnly: false,
        ...overrides,
    })

describe('inboxRowUsdValue', () => {
    it("multiplies a token's display amount by its price", () => {
        expect(
            inboxRowUsdValue(
                token(ETHEREUM, 'a', {
                    amount: '200000',
                    usdPrice: '0.00000015',
                }),
            )?.toString(),
        ).toBe('0.03')
    })

    it("converts a backend request's base units to display units before pricing", () => {
        expect(
            inboxRowUsdValue(
                claim('7', { totalAmount: '2500', usdValue: '4' }),
            )?.toString(),
        ).toBe('10')
    })

    it('has no value without a price, at zero, or when the asset is flagged', () => {
        expect(inboxRowUsdValue(token(ETHEREUM, 'a'))).toBeNull()
        expect(
            inboxRowUsdValue(token(ETHEREUM, 'b', { usdPrice: '0' })),
        ).toBeNull()
        expect(
            inboxRowUsdValue(
                token(ETHEREUM, 'c', { usdPrice: '5', tier: 'suspicious' }),
            ),
        ).toBeNull()
    })
})

describe('buildInboxRows', () => {
    const tokenRows = [
        token(BASE, 'unpriced-base'),
        token(ETHEREUM, 'flagged', { usdPrice: '100', tier: 'suspicious' }),
        token(ETHEREUM, 'cheap', { usdPrice: '0.001' }),
        token(ETHEREUM, 'unpriced-eth'),
        token(BASE, 'dear', { usdPrice: '50' }),
    ]
    const claimRows = [claim('7', { totalAmount: '2000', usdValue: '1' })]

    it('ranks every network together by value, then unpriced in network order, then flagged, with no headers', () => {
        expect(keysOf(build({ claimRows, tokenRows }))).toEqual([
            'token|base|dear',
            'claim|7',
            'token|ethereum|cheap',
            'token|ethereum|unpriced-eth',
            'token|base|unpriced-base',
            'token|ethereum|flagged',
        ])
    })

    it('orders values beyond float precision correctly', () => {
        const rows = [
            token(ETHEREUM, 'smaller', {
                amount: '9007199254740993',
                usdPrice: '1',
            }),
            token(ETHEREUM, 'larger', {
                amount: '9007199254740994',
                usdPrice: '1',
            }),
        ]

        expect(keysOf(build({ tokenRows: rows }))).toEqual([
            'token|ethereum|larger',
            'token|ethereum|smaller',
        ])
    })

    it('groups by network under a header each, the backend first, then the sources in order', () => {
        expect(
            keysOf(build({ claimRows, tokenRows, sortOrder: 'network' })),
        ).toEqual([
            '# algorand',
            'claim|7',
            '# ethereum',
            'token|ethereum|flagged',
            'token|ethereum|cheap',
            'token|ethereum|unpriced-eth',
            '# base',
            'token|base|unpriced-base',
            'token|base|dear',
        ])
    })

    it('keeps only rows with a value, in either order, dropping a network left empty', () => {
        const onlyUnpricedOnBase = tokenRows.filter(
            row => row.asset.assetId !== 'dear',
        )

        expect(
            keysOf(build({ claimRows, tokenRows, isValuedOnly: true })),
        ).toEqual(['token|base|dear', 'claim|7', 'token|ethereum|cheap'])
        expect(
            keysOf(
                build({
                    claimRows,
                    tokenRows: onlyUnpricedOnBase,
                    sortOrder: 'network',
                    isValuedOnly: true,
                }),
            ),
        ).toEqual([
            '# algorand',
            'claim|7',
            '# ethereum',
            'token|ethereum|cheap',
        ])
    })

    it('moves a token up once its price arrives', () => {
        const before = [
            token(ETHEREUM, 'a', { usdPrice: '1' }),
            token(BASE, 'b'),
        ]
        const after = [
            token(ETHEREUM, 'a', { usdPrice: '1' }),
            token(BASE, 'b', { usdPrice: '2' }),
        ]

        expect(keysOf(build({ tokenRows: before }))).toEqual([
            'token|ethereum|a',
            'token|base|b',
        ])
        expect(keysOf(build({ tokenRows: after }))).toEqual([
            'token|base|b',
            'token|ethereum|a',
        ])
    })
})
