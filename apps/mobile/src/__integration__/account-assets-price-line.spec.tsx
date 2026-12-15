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

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { delay, http, HttpResponse } from 'msw'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { upsertAssetPrices } from '@perawallet/wallet-core-assets'
import { mockAssetItems } from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { AccountOverviewModalContext } from '@modules/accounts/components/AccountOverview/AccountOverviewModalContext'
import { AccountAssetList } from '@modules/accounts/components/AccountAssetList'
import { useAssetListViewStore } from '@modules/accounts/hooks/useAssetListViewStore'
import { USDC_TEST_ASSET } from './__fixtures__/assets'
import {
    ALGO_SCOPE,
    ETH_SCOPE,
    ETH_USDC,
    LOOKALIKE,
    seedHoldings,
    TWO_CHAIN_ACCOUNT,
    USDC_GROUP,
} from './__fixtures__/multichainHoldings'

// The integration setup registers whichever chains config enables.
vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
    }
})

const { useCurrenciesStore } =
    await import('@perawallet/wallet-core-currencies')

const renderList = () =>
    renderWithNavigation(
        () => (
            <AccountOverviewModalContext.Provider
                value={{
                    account: TWO_CHAIN_ACCOUNT,
                    openSendFunds: vi.fn(),
                    openReceiveFunds: vi.fn(),
                    openReceiveFundsOn: vi.fn(),
                    openAccountOptions: vi.fn(),
                }}
            >
                <AccountAssetList account={TWO_CHAIN_ACCOUNT} />
            </AccountOverviewModalContext.Provider>
        ),
        'AccountAssetListHost',
    )

const priceLineOf = (testId: string) =>
    within(screen.getByTestId(testId)).queryAllByTestId('asset_price_line')

const serveRate = (currency: string, usdValue: string) =>
    server.use(
        http.get(`*/v1/currencies/${currency}/`, async () => {
            await delay(0)
            return HttpResponse.json({
                currency_id: currency,
                name: currency,
                symbol: currency,
                exchange_price: usdValue,
                usd_value: usdValue,
            })
        }),
    )

// Re-prices the seeded holdings, now with a 24h move on each.
const priceWithMoves = async (
    moves: {
        algo: string | null
        ether: string | null
        usdc: string | null
    },
    ethUsdcUsdPrice = '1',
) => {
    const move = (value: string | null) =>
        value === null ? undefined : new Decimal(value)
    await upsertAssetPrices({
        prices: [
            {
                assetId: '0',
                usdPrice: new Decimal('0.30'),
                usdChange24hPercent: move(moves.algo),
            },
            {
                assetId: USDC_TEST_ASSET.assetId,
                usdPrice: new Decimal('1'),
                usdChange24hPercent: move(moves.usdc),
            },
        ],
        scope: ALGO_SCOPE,
    })
    await upsertAssetPrices({
        prices: [
            {
                assetId: 'native',
                usdPrice: new Decimal('2000'),
                usdChange24hPercent: move(moves.ether),
            },
            {
                assetId: ETH_USDC,
                usdPrice: new Decimal(ethUsdcUsdPrice),
                usdChange24hPercent: move(moves.usdc),
            },
        ],
        scope: ETH_SCOPE,
    })
}

describe("Flow: Each asset's price and 24h change on the Home list", () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        useRemoteConfigStore.getState().resetState()
        useAssetListViewStore.setState({
            selectedChainId: null,
            expandedGroupIds: [],
        })
        server.use(
            mockAssetItems({
                groups: { [USDC_TEST_ASSET.assetId]: USDC_GROUP },
            }),
        )
        await seedHoldings()
        useAccountsStore.getState().setAccounts([TWO_CHAIN_ACCOUNT])
    })

    afterEach(() => {
        useAccountsStore.getState().setAccounts([])
        useCurrenciesStore.getState().resetState()
    })

    it("Given ALGO is up and Ether is down, when the list renders, then each row shows its price and the move's direction", async () => {
        await priceWithMoves({ algo: '2.5', ether: '-1.25', usdc: '0' })

        renderList()

        const algo = await screen.findByTestId('asset_row_0')
        await waitFor(() => {
            expect(within(algo).getByTestId('asset_price_line')).toBeTruthy()
        })
        const algoLine = within(algo).getByTestId('asset_price_line')
        expect(algoLine.textContent).toMatch(/0\.30/)
        expect(algoLine.textContent).toMatch(/2\.50%/)
        expect(within(algoLine).getByTestId('trend-indicator-up')).toBeTruthy()

        const ether = screen.getByTestId('asset_row_native')
        const etherLine = within(ether).getByTestId('asset_price_line')
        expect(etherLine.textContent).toMatch(/2,?000/)
        expect(etherLine.textContent).toMatch(/1\.25%/)
        expect(
            within(etherLine).getByTestId('trend-indicator-down'),
        ).toBeTruthy()
    })

    it('Given USDC at one price on two networks, when the group is expanded, then only the group has a price line', async () => {
        await priceWithMoves({ algo: null, ether: null, usdc: '0' })

        renderList()

        const group = await screen.findByTestId('asset_group_row_usdc')
        await waitFor(() => {
            expect(priceLineOf('asset_group_row_usdc')).toHaveLength(1)
        })
        expect(within(group).queryByTestId('trend-indicator-up')).toBeNull()
        expect(within(group).queryByTestId('trend-indicator-down')).toBeNull()

        fireEvent.click(group)
        await screen.findByTestId(`asset_row_${ETH_USDC}`)

        expect(priceLineOf(`asset_row_${ETH_USDC}`)).toHaveLength(0)
        expect(
            priceLineOf(`asset_row_${USDC_TEST_ASSET.assetId}`),
        ).toHaveLength(0)
    })

    it("Given USDC priced differently on Ethereum, when the group is expanded, then only that network's row has its own price line", async () => {
        await priceWithMoves({ algo: null, ether: null, usdc: '0' }, '0.98')

        renderList()

        const group = await screen.findByTestId('asset_group_row_usdc')
        await waitFor(() => {
            expect(priceLineOf('asset_group_row_usdc')).toHaveLength(1)
        })

        fireEvent.click(group)
        await screen.findByTestId(`asset_row_${ETH_USDC}`)

        const ethLines = priceLineOf(`asset_row_${ETH_USDC}`)
        expect(ethLines).toHaveLength(1)
        expect(ethLines[0]?.textContent).toMatch(/0\.98/)
        expect(
            priceLineOf(`asset_row_${USDC_TEST_ASSET.assetId}`),
        ).toHaveLength(0)
    })

    it('Given a token with no price, when the list renders, then its row has no price line', async () => {
        await priceWithMoves({ algo: '2.5', ether: '-1.25', usdc: '0' })

        renderList()

        const lookalike = await screen.findByTestId(`asset_row_${LOOKALIKE}`)
        await waitFor(() => {
            expect(priceLineOf('asset_row_0')).toHaveLength(1)
        })
        expect(within(lookalike).queryByTestId('asset_price_line')).toBeNull()
    })

    it('Given a price with no 24h move, when the list renders, then the price shows alone', async () => {
        await priceWithMoves({ algo: null, ether: null, usdc: null })

        renderList()

        const algo = await screen.findByTestId('asset_row_0')
        const line = await within(algo).findByTestId('asset_price_line')
        expect(line.textContent).toMatch(/0\.30/)
        expect(line.textContent).not.toMatch(/%/)
    })

    it('Given the list in USD, when the preferred currency changes, then the price follows it', async () => {
        await priceWithMoves({ algo: '2.5', ether: '-1.25', usdc: '0' })
        serveRate('EUR', '0.5')
        renderList()
        const algo = await screen.findByTestId('asset_row_0')
        const line = await within(algo).findByTestId('asset_price_line')
        expect(line.textContent).toMatch(/0\.30/)

        act(() => useCurrenciesStore.getState().setPreferredCurrency('EUR'))

        await waitFor(() => {
            expect(
                within(screen.getByTestId('asset_row_0')).getByTestId(
                    'asset_price_line',
                ).textContent,
            ).toMatch(/0\.15/)
        })
    })
})
