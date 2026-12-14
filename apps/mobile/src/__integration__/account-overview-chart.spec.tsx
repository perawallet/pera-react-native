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

// The account chart plots the account's total across every chain the headline
// counts. A chain holding nothing adds an empty source; one holding value whose
// history fails or isn't served is left out while another chain plots. Copy is
// asserted by key: this project renders i18n keys.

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
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import { delay, http, HttpResponse } from 'msw'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { server } from '@test-utils/msw-server'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'
import { ALGO25_TEST_ADDRESS } from './__fixtures__/onboarding'
import {
    ETH_ADDRESS,
    ETH_SCOPE,
    TWO_CHAIN_ACCOUNT,
} from './__fixtures__/multichainHoldings'

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal)
    const { isEvmChainId } =
        await import('@perawallet/wallet-core-chain-contract')
    return {
        ...withBackend,
        config: {
            ...withBackend.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
        // The chain context reads services from here, not hasPeraService.
        peraServicesFor: (scope: ChainScope) =>
            isEvmChainId(scope.chainId)
                ? new Set(['blockFollowing', 'assets', 'prices', 'history'])
                : withBackend.peraServicesFor(scope),
    }
})

// The integration setup loads the Pera query client before this file's config
// mock exists, and the client reads its deployments once, so everything under
// test is loaded afresh, the test theme the setup installed included.
vi.resetModules()
const { createTestQueryClient } = await import('@test-utils/render')
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const {
    insertAssetHolding,
    invalidateAccountQueries,
    isAccountBalancesHistoryQuery,
    upsertAccountChainState,
    useAccountsStore,
} = await import('@perawallet/wallet-core-accounts')
const { nativeAssetFor, upsertAssetPrices, upsertAssets } =
    await import('@perawallet/wallet-core-assets')
const { Decimal } = await import('decimal.js')
const { useCurrenciesStore } =
    await import('@perawallet/wallet-core-currencies')
const { mockAccountsBalanceHistory } =
    await import('@perawallet/wallet-core-chain-algorand/test-handlers')
const { peraEvmHandlers } =
    await import('@perawallet/wallet-core-chain-ethereum/test-handlers')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const {
    resetTestDatabase,
    seedAlgoAsset,
    seedAlgorandAccountState,
    setupTestDatabase,
    teardownTestDatabase,
} = await import('@test-utils/database-setup')
const { AccountOverviewHeader } =
    await import('@modules/accounts/components/AccountOverview/AccountOverviewHeader')
const { AccountOverviewModalContext } =
    await import('@modules/accounts/components/AccountOverview/AccountOverviewModalContext')

const ETH_NATIVE = 'eip155:1/slip44:60'
const ALGORAND_HISTORY_PATH = '/v1/wallet/wealth/'
const ETHEREUM_HISTORY_PATH = '/balance-history/'

// A second account keeps the header off the lone-empty-wallet "get started"
// layout, which has no chart.
const OTHER_ACCOUNT: WalletAccount = {
    id: 'other',
    custody: { kind: 'watch' },
    chains: { ethereum: { address: `0x${'1'.repeat(40)}` } },
    name: 'Other',
}

const ALGORAND_ONLY_ACCOUNT: WalletAccount = {
    id: 'algorand-only',
    custody: { kind: 'watch' },
    chains: { algorand: { address: ALGO25_TEST_ADDRESS } },
    name: 'Algorand only',
}

const noop = () => {}

// The backend never answers "now": the adapter adds that point from the
// stored holdings, so an unseeded Ethereum would read as emptied at the end.
const seedEthereumHolding = async (baseUnits: string) => {
    const eth = nativeAssetFor('ethereum')
    await upsertAssets({ items: [eth], scope: ETH_SCOPE })
    await upsertAccountChainState({
        accountAddress: ETH_ADDRESS,
        scope: ETH_SCOPE,
        nativeBalance: new Decimal(baseUnits),
        chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
    })
    await insertAssetHolding({
        accountAddress: ETH_ADDRESS,
        assetId: eth.assetId,
        scope: ETH_SCOPE,
        amount: new Decimal(baseUnits),
    })
}

// 40 ALGO at $0.30: the $12 the Algorand history ends on.
const seedAlgorandHolding = async () => {
    const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
    await seedAlgoAsset('mainnet')
    await seedAlgorandAccountState({
        accountAddress: ALGO25_TEST_ADDRESS,
        scope,
        nativeBalance: new Decimal(40_000_000),
    })
    await insertAssetHolding({
        accountAddress: ALGO25_TEST_ADDRESS,
        assetId: '0',
        scope,
        amount: new Decimal(40_000_000),
    })
    await upsertAssetPrices({
        prices: [{ assetId: '0', usdPrice: new Decimal('0.30') }],
        scope,
    })
}

const renderHeader = (
    chartVisible: boolean,
    account: WalletAccount = TWO_CHAIN_ACCOUNT,
    queryClient?: QueryClient,
) =>
    renderWithNavigation(
        () => (
            <AccountOverviewModalContext.Provider
                value={{
                    account,
                    openSendFunds: noop,
                    openReceiveFunds: noop,
                    openReceiveFundsOn: noop,
                    openAccountOptions: noop,
                }}
            >
                <AccountOverviewHeader
                    account={account}
                    chartVisible={chartVisible}
                    isLoading={false}
                />
            </AccountOverviewModalContext.Provider>
        ),
        'AccountOverviewHost',
        { queryClient },
    )

describe('Flow: The balance chart of an account on Algorand and Ethereum', () => {
    const requests = { algorand: 0, ethereum: 0 }
    const periods: string[] = []

    /** `ethereum` in wei by timestamp; omitted, the backend serves no Ethereum balance history. */
    const serveHistory = ({
        algorand,
        ethereum,
    }: {
        algorand: { datetime: string; usd_value: string }[]
        ethereum?: { timestamp: string; wei: string }[]
    }) =>
        server.use(
            mockAccountsBalanceHistory({
                response: {
                    results: algorand.map((point, round) => ({
                        ...point,
                        algo_value: point.usd_value,
                        round,
                    })),
                },
            }),
            ...peraEvmHandlers(
                ethereum && {
                    balanceHistory: {
                        results: ethereum.map(({ timestamp, wei }) => ({
                            timestamp,
                            error: null,
                            balances: { [ETH_ADDRESS]: { [ETH_NATIVE]: wei } },
                        })),
                    },
                    charts: {
                        [ETH_NATIVE]: ethereum.map(({ timestamp }) => ({
                            datetime: timestamp,
                            price: '2000.000000000000000000000000',
                        })),
                    },
                },
            ),
        )

    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        requests.algorand = 0
        requests.ethereum = 0
        periods.length = 0
        server.events.on('request:start', ({ request }) => {
            if (request.url.includes(ALGORAND_HISTORY_PATH)) {
                requests.algorand += 1
                periods.push(
                    new URL(request.url).searchParams.get('period') ?? '',
                )
            } else if (request.url.includes(ETHEREUM_HISTORY_PATH)) {
                requests.ethereum += 1
                void request
                    .clone()
                    .json()
                    .then((body: { period: string }) =>
                        periods.push(body.period),
                    )
            }
        })
        useAccountsStore
            .getState()
            .setAccounts([
                TWO_CHAIN_ACCOUNT,
                ALGORAND_ONLY_ACCOUNT,
                OTHER_ACCOUNT,
            ])
    })

    afterEach(() => {
        server.events.removeAllListeners('request:start')
        useAccountsStore.getState().setAccounts([])
        useCurrenciesStore.getState().resetState()
    })

    const serveRate = (currency: string, usdValue: string, delayMs = 0) =>
        server.use(
            http.get(`*/v1/currencies/${currency}/`, async () => {
                await delay(delayMs)
                return HttpResponse.json({
                    currency_id: currency,
                    name: currency,
                    symbol: currency,
                    exchange_price: usdValue,
                    usd_value: usdValue,
                })
            }),
        )

    const failRate = (currency: string) =>
        server.use(
            http.get(`*/v1/currencies/${currency}/`, () =>
                HttpResponse.json({}, { status: 500 }),
            ),
        )

    const switchCurrency = (currency: string) =>
        act(() => useCurrenciesStore.getState().setPreferredCurrency(currency))

    const SUM_HISTORY = {
        algorand: [
            { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
            { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
        ],
        ethereum: [
            { timestamp: '2026-10-20T00:00:00Z', wei: '500000000000000000' },
            { timestamp: '2026-10-21T00:00:00Z', wei: '600000000000000000' },
        ],
    }

    it('Given both chains serve history, when the chart is shown, then it plots their sum with its trend', async () => {
        serveHistory({
            algorand: [
                { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
                { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
            ],
            ethereum: [
                {
                    timestamp: '2026-10-20T00:00:00Z',
                    wei: '500000000000000000',
                },
                {
                    timestamp: '2026-10-21T00:00:00Z',
                    wei: '600000000000000000',
                },
            ],
        })

        renderHeader(true)

        expect(
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            }),
        ).toBeTruthy()
        expect(requests.algorand).toBeGreaterThan(0)
        expect(requests.ethereum).toBeGreaterThan(0)
        expect(screen.queryByText('common.wealth_chart.empty_body')).toBeNull()
        expect(
            screen.queryByText('common.network_unavailable.title'),
        ).toBeNull()
    })

    it('Given Ethereum holds ether and serves no balance history, when the chart is shown, then it plots Algorand, names Ethereum as not covered without a retry, never says unavailable, and shows no change', async () => {
        await seedEthereumHolding('500000000000000000')
        serveHistory({
            algorand: [
                { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
                { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
            ],
        })
        const queryClient = createTestQueryClient()
        const historyQueries = () =>
            queryClient.getQueryCache().findAll({
                predicate: query =>
                    isAccountBalancesHistoryQuery(query.queryKey),
            })

        renderHeader(true, TWO_CHAIN_ACCOUNT, queryClient)

        await waitFor(
            () => {
                expect(historyQueries().length).toBeGreaterThan(0)
                expect(
                    historyQueries().every(
                        query => query.state.status === 'success',
                    ),
                ).toBe(true)
                expect(
                    historyQueries().some(query => query.state.data === null),
                ).toBe(true)
            },
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        await act(async () => {})

        // Asked, and answered "not enabled": not short-circuited before the backend.
        expect(requests.ethereum).toBeGreaterThan(0)
        expect(
            screen.queryByText('common.network_unavailable.title'),
        ).toBeNull()
        expect(screen.queryByText('common.error.title')).toBeNull()
        expect(screen.queryByText('common.wealth_chart.empty_body')).toBeNull()
        expect(screen.queryByTestId('wealth_trend')).toBeNull()
        expect(
            screen.getByText('common.wealth_chart.excludes_networks'),
        ).toBeTruthy()
        expect(screen.queryByTestId('wealth-chart-failed-retry')).toBeNull()
    })

    it('Given Ethereum was just added, holds nothing and serves no balance history, when the chart is shown, then it plots Algorand with its change and never says unavailable', async () => {
        serveHistory({
            algorand: [
                { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
                { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
            ],
        })

        renderHeader(true)

        expect(
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            }),
        ).toBeTruthy()
        expect(requests.ethereum).toBeGreaterThan(0)
        expect(
            screen.queryByText('common.network_unavailable.title'),
        ).toBeNull()
    })

    it("Given Ethereum history fails, when the chart is shown, then it plots Algorand, says Ethereum couldn't load with a retry, and shows no change", async () => {
        serveHistory({
            algorand: [
                { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
                { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
            ],
        })
        server.use(
            http.post(`*${ETHEREUM_HISTORY_PATH}`, () =>
                HttpResponse.json({}, { status: 500 }),
            ),
        )

        renderHeader(true)

        expect(
            await screen.findByText(
                'common.wealth_chart.failed_networks',
                undefined,
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            ),
        ).toBeTruthy()
        expect(screen.getByTestId('wealth-chart-failed-retry')).toBeTruthy()
        expect(
            screen.queryByText('common.wealth_chart.excludes_networks'),
        ).toBeNull()
        expect(screen.queryByText('common.error.title')).toBeNull()
        expect(
            screen.queryByText('common.network_unavailable.title'),
        ).toBeNull()
        expect(screen.queryByTestId('wealth_trend')).toBeNull()
    })

    it('Given Ethereum history fails, when account queries are invalidated and Algorand refreshes badly while Ethereum is asked again, then the chart keeps plotting Algorand instead of dropping to loading or an error', async () => {
        serveHistory({
            algorand: [
                { datetime: '2026-10-20T00:00:00Z', usd_value: '10' },
                { datetime: '2026-10-21T00:00:00Z', usd_value: '12' },
            ],
        })
        let hold: Promise<void> | null = null
        let release: () => void = () => {}
        let isAlgorandFailing = false
        server.use(
            http.post(`*${ETHEREUM_HISTORY_PATH}`, async () => {
                if (hold) await hold
                return HttpResponse.json({}, { status: 500 })
            }),
            // Answering nothing hands the request on to serveHistory's handler.
            http.get(`*${ALGORAND_HISTORY_PATH}`, () =>
                isAlgorandFailing
                    ? HttpResponse.json({}, { status: 500 })
                    : undefined,
            ),
        )
        const queryClient = createTestQueryClient()
        const isTrendLoading = () =>
            screen.queryByTestId('wealth_trend_loading') !== null
        const hasRefreshFailedOnPlottedHistory = () =>
            queryClient
                .getQueryCache()
                .findAll({
                    predicate: query =>
                        isAccountBalancesHistoryQuery(query.queryKey),
                })
                .some(
                    query =>
                        query.state.data !== undefined &&
                        query.state.errorUpdateCount > 0,
                )

        try {
            renderHeader(true, TWO_CHAIN_ACCOUNT, queryClient)
            await waitFor(() => expect(isTrendLoading()).toBe(false), {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })
            hold = new Promise<void>(resolve => {
                release = resolve
            })
            isAlgorandFailing = true
            const askedBefore = requests.ethereum

            act(() => {
                void invalidateAccountQueries(queryClient)
            })
            await waitFor(
                () => {
                    expect(requests.ethereum).toBeGreaterThan(askedBefore)
                    expect(hasRefreshFailedOnPlottedHistory()).toBe(true)
                },
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            await act(async () => {})

            expect(isTrendLoading()).toBe(false)
            expect(screen.queryByText('common.error.title')).toBeNull()
        } finally {
            release()
        }
    })

    it('Given neither chain has points yet, when the chart is shown, then it explains that history will appear', async () => {
        serveHistory({ algorand: [], ethereum: [] })

        renderHeader(true)

        expect(
            await screen.findByText(
                'common.wealth_chart.empty_body',
                undefined,
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            ),
        ).toBeTruthy()
        expect(requests.algorand).toBeGreaterThan(0)
        expect(requests.ethereum).toBeGreaterThan(0)
    })

    it('Given the chart is hidden, when the header renders, then it shows the 24h price change summed over both chains and loads no history', async () => {
        serveHistory(SUM_HISTORY)
        await seedAlgorandHolding()
        await seedEthereumHolding('600000000000000000')
        // Both up 20%: $12 of ALGO was $10, $1,200 of ETH was $1,000.
        await upsertAssetPrices({
            prices: [
                {
                    assetId: '0',
                    usdPrice: new Decimal('0.30'),
                    usdChange24hPercent: new Decimal(20),
                },
            ],
            scope: { chainId: 'algorand', networkId: 'mainnet' },
        })
        await upsertAssetPrices({
            prices: [
                {
                    assetId: nativeAssetFor('ethereum').assetId,
                    usdPrice: new Decimal('2000'),
                    usdChange24hPercent: new Decimal(20),
                },
            ],
            scope: ETH_SCOPE,
        })

        renderHeader(false)

        await waitFor(
            () => {
                expect(screen.getByTestId('wealth_trend').textContent).toMatch(
                    /\+.*202\.00.*\(\+20\.00%\)/,
                )
            },
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(requests).toEqual({ algorand: 0, ethereum: 0 })
    })

    describe('switching the display currency', () => {
        it('Given the chart is shown in USD, when the user picks ARS, then the change is converted without asking the history again', async () => {
            serveHistory(SUM_HISTORY)
            serveRate('ARS', '1000')
            await seedEthereumHolding('600000000000000000')
            renderHeader(true)
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })
            const { algorand, ethereum } = requests

            switchCurrency('ARS')

            await waitFor(
                () =>
                    expect(
                        screen.getByTestId('wealth_trend').textContent,
                    ).toMatch(/\+.*202.?000.*\(\+20\.00%\)/),
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            expect(requests).toEqual({ algorand, ethereum })
        })

        it('Given several quick switches with a slow answer for ARS, when the last one lands, then only its currency is shown', async () => {
            serveHistory(SUM_HISTORY)
            serveRate('EUR', '0.9')
            serveRate('ARS', '1000', 400)
            serveRate('JPY', '150')
            await seedEthereumHolding('600000000000000000')
            renderHeader(true)
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })

            switchCurrency('EUR')
            switchCurrency('ARS')
            switchCurrency('USD')
            switchCurrency('JPY')

            await waitFor(
                () =>
                    expect(
                        screen.getByTestId('wealth_trend').textContent,
                    ).toMatch(/\+.*30.?300.*\(\+20\.00%\)/),
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            // The ARS answer was slow on purpose: give it time to land late.
            await new Promise(resolve => setTimeout(resolve, 600))
            expect(screen.getByTestId('wealth_trend').textContent).toMatch(
                /30.?300/,
            )
        })

        it.each([
            [
                'an account on Algorand and Ethereum',
                TWO_CHAIN_ACCOUNT,
                /202.?000/,
            ],
            ['an Algorand-only account', ALGORAND_ONLY_ACCOUNT, /2.?000\.00/],
        ])(
            'Given the rate for ARS fails, when the user picks ARS on %s, then the chart says it is unavailable with a Retry that recovers it, and USD brings it back',
            async (_, account, expectedChange) => {
                serveHistory(SUM_HISTORY)
                failRate('ARS')
                await seedEthereumHolding('600000000000000000')
                await seedAlgorandHolding()
                renderHeader(true, account)
                await screen.findByTestId('wealth_trend', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })

                switchCurrency('ARS')

                expect(
                    await screen.findByText(
                        'common.wealth_chart.currency_unavailable_body',
                        undefined,
                        { timeout: SLOW_WAIT_TIMEOUT_MS },
                    ),
                ).toBeTruthy()
                expect(screen.queryByTestId('wealth_trend')).toBeNull()

                serveRate('ARS', '1000')
                fireEvent.click(screen.getByTestId('balance-chart-retry'))

                await waitFor(
                    () =>
                        expect(
                            screen.getByTestId('wealth_trend').textContent,
                        ).toMatch(expectedChange),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(
                    screen.queryByText(
                        'common.wealth_chart.currency_unavailable_body',
                    ),
                ).toBeNull()
            },
        )

        it('Given the backend has no rate for ARS, when the user picks ARS, then the chart says it is unavailable instead of plotting zeros', async () => {
            serveHistory(SUM_HISTORY)
            serveRate('ARS', '0')
            await seedEthereumHolding('600000000000000000')
            renderHeader(true)
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })

            switchCurrency('ARS')

            expect(
                await screen.findByText(
                    'common.wealth_chart.currency_unavailable_body',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                ),
            ).toBeTruthy()
            expect(screen.queryByTestId('wealth_trend')).toBeNull()
        })

        it('Given the rate for ARS fails, when the user goes back to USD, then the chart plots again at once', async () => {
            serveHistory(SUM_HISTORY)
            failRate('ARS')
            await seedEthereumHolding('600000000000000000')
            renderHeader(true)
            await screen.findByTestId('wealth_trend', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })
            switchCurrency('ARS')
            await screen.findByText(
                'common.wealth_chart.currency_unavailable_body',
                undefined,
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )

            switchCurrency('USD')

            expect(
                await screen.findByTestId('wealth_trend', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                }),
            ).toBeTruthy()
        })
    })
})
