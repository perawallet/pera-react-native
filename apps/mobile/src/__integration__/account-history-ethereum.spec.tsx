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

// An Ethereum account's History reads the Pera backend's records page by page,
// since Ethereum keeps no cached history rows, and a refused read offers a
// retry rather than a skeleton that never resolves. Copy is asserted by key:
// this project renders i18n keys.

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
} from 'vitest'
import React from 'react'
import { Linking } from 'react-native'
import { Decimal } from 'decimal.js'
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
    within,
} from '@testing-library/react'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { EvmHistoryItemResponse } from '@perawallet/wallet-core-chain-ethereum/test-handlers'
import { server } from '@test-utils/msw-server'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

// The test i18n drops params, which would hide the row label the hero wraps;
// the suffix has its own spec.
vi.mock('@modules/signing/hooks/useTransactionHeroTitle', () => ({
    useTransactionHeroTitle:
        () =>
        ({ key }: { key: string }) =>
            key,
}))

// Whether the Pera backend serves Ethereum NFT metadata, set per test.
const nftService = vi.hoisted(() => ({ isServed: false }))

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal, ['contracts'])
    return {
        ...withBackend,
        // An entry's calldata is read from the node, which the test build has no URL for.
        chainEndpointsFor: (
            chainId: Parameters<typeof withBackend.chainEndpointsFor>[0],
        ) =>
            chainId === 'ethereum'
                ? { mainnet: ['https://mainnet.rpc.test/'] }
                : withBackend.chainEndpointsFor(chainId),
        // The chain context reads its services here and the request layer from
        // `hasPeraService`, so both follow the switch.
        hasPeraService: (
            scope: Parameters<typeof withBackend.hasPeraService>[0],
            service: Parameters<typeof withBackend.hasPeraService>[1],
        ) =>
            (scope.chainId === 'ethereum' &&
                service === 'nfts' &&
                nftService.isServed) ||
            withBackend.hasPeraService(scope, service),
        peraServicesFor: (
            scope: Parameters<typeof withBackend.peraServicesFor>[0],
        ) => {
            const services = withBackend.peraServicesFor(scope)
            return scope.chainId === 'ethereum' && nftService.isServed
                ? new Set([...services, 'nfts' as const])
                : services
        },
        config: {
            ...withBackend.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
    }
})

// The integration setup loads the Pera query client before this file's config
// mock exists, and the client reads its deployments once, so everything under
// test is loaded afresh, the test theme the setup installed included.
vi.resetModules()
// The setup's navigator mocks were first evaluated before the reset, so left
// alone `useNavigation` and the stack navigator can end up on different copies
// of the navigator state, and a screen's `navigate` reaches nothing.
vi.doMock(
    '@react-navigation/native',
    () => import('@test-utils/test-navigator'),
)
vi.doMock('@react-navigation/native-stack', async () => ({
    createNativeStackNavigator: (await import('@test-utils/test-navigator'))
        .createNativeStackNavigator,
}))
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const { useAccountsStore } = await import('@perawallet/wallet-core-accounts')
const {
    evmHistoryItem,
    evmNftTransferLeg,
    evmRpcHandlers,
    evmSignedRpcTransaction,
} = await import('@perawallet/wallet-core-chain-ethereum/test-handlers')
const {
    nativeAssetFor,
    PeraAssetType,
    PeraAssetVerificationTier,
    upsertAssets,
} = await import('@perawallet/wallet-core-assets')
const { useRemoteConfigStore } =
    await import('@perawallet/wallet-core-remote-config')
const { setCapabilityOverrides } =
    await import('@test-utils/capability-overrides')
const { TransactionDetailsScreen } = await import('@modules/signing/routes')
const { useWebViewStore } = await import('@modules/webview')
const {
    recordSubmissionAttempt,
    recordSubmissionOutcome,
    resolveSubmissionAttempt,
} = await import('@perawallet/wallet-core-signing')
const { i18nKey } = await import('@perawallet/wallet-core-chain-contract')
const { closestPressable, waitPastDoublePressGuard } =
    await import('@test-utils/rnw')
const { useRoute } = await import('@react-navigation/native')
const { peraEvmHistoryHandlers } =
    await import('@packages/chain-ethereum/src/history/api/msw-handlers')
const { contractMetadataResponse, peraEvmContractHandlers } =
    await import('@packages/chain-ethereum/src/contracts/api/msw-handlers')
const { evmNftItem, peraEvmAssetHandlers } =
    await import('@packages/chain-ethereum/src/assets/api/msw-handlers')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const { createTestQueryClient, getTestTheme } =
    await import('@test-utils/render')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { ThemeProvider } = await import('@rneui/themed')
const { resetTestDatabase, setupTestDatabase, teardownTestDatabase } =
    await import('@test-utils/database-setup')
const { AccountHistory } =
    await import('@modules/accounts/components/AccountHistory/AccountHistory')
const { useAccountHistory } =
    await import('@modules/accounts/components/AccountHistory/useAccountHistory')

// The address of the throwaway key 0x11…11, which signed the node copies below.
const ETH_ADDRESS = '0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
const COUNTERPARTY = '0x1111111111111111111111111111111111111111'

const ETH_ACCOUNT: WalletAccount = {
    id: 'eth-watch',
    custody: { kind: 'watch' },
    chains: { ethereum: { address: ETH_ADDRESS } },
    name: 'Ethereum watch',
}

const hashOf = (n: number) => `0x${String(n).padStart(64, '0')}`

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const SPENDER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
// approve(SPENDER, amount), hard-coded because viem isn't an apps/mobile dependency.
const approveData = (amount: string): `0x${string}` =>
    `0x095ea7b3${SPENDER.slice(2).toLowerCase().padStart(64, '0')}${amount.padStart(64, '0')}`
// The node's copy of an entry, signed by ETH_ADDRESS: viem's `signTransaction`
// with its key, precomputed since keys may not be held in test code.
const nodeCopyOf = (
    to: `0x${string}`,
    data: `0x${string}`,
    [r, s, yParity]: readonly [`0x${string}`, `0x${string}`, 0 | 1],
) =>
    evmSignedRpcTransaction(
        { chainId: 1, to, data, gas: 60_000n, gasPrice: 1n },
        { r, s, yParity, v: 27n + BigInt(yParity) },
    )
const [APPROVE_TX, REVOKE_TX, SWAP_TX] = await Promise.all([
    nodeCopyOf(USDC, approveData('f'.repeat(64)), [
        '0xab1cd14de0adb6a5e6d55eeee23af59d7e85f0e4fbca5c1593028b57adc5001b',
        '0x1dea2f54324e77cdf481b26fc139c69b809310acac28db01d01f764faadbffd3',
        1,
    ]),
    nodeCopyOf(USDC, approveData('0'), [
        '0xa53079d984b14e97d38324ce5b25669bb8c030fd42a8c283b7279518dc17fef0',
        '0x6a7cb65dc35e6a4519cddf468876d6d6cbc84203ba669b83476d872b8696529b',
        0,
    ]),
    nodeCopyOf(COUNTERPARTY, '0x38ed1739', [
        '0xea8abadc5ac9f4a2ee6e6922718d7e8a74b104ef0d6712d0e5b8e3a8ffd6dd65',
        '0x3f6b3892e213060295a456804fea5e2924e4571824184fd093c8b0686b93fb5b',
        0,
    ]),
])

const received = (n: number, blockTime: string): EvmHistoryItemResponse =>
    evmHistoryItem({
        hash: hashOf(n),
        block_time: blockTime,
        from: COUNTERPARTY,
        to: ETH_ADDRESS,
        value: '1000000000000000000',
    })

const rowIds = () =>
    screen
        .queryAllByTestId(/^transaction_row_0x/)
        .map(row => row.getAttribute('data-testid'))

describe('Flow: History on an Ethereum account', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        useAccountsStore.getState().setAccounts([ETH_ACCOUNT])
        useAccountsStore.getState().setSelectedAccountId(ETH_ACCOUNT.id)
    })

    afterEach(() => {
        useAccountsStore.getState().setAccounts([])
    })

    const serveTwoPages = () =>
        server.use(
            ...peraEvmHistoryHandlers({
                history: {
                    [ETH_ADDRESS]: [
                        [
                            received(3, '2026-01-03T00:00:00Z'),
                            received(2, '2026-01-02T00:00:00Z'),
                        ],
                        [received(1, '2026-01-01T00:00:00Z')],
                    ],
                },
            }),
        )

    it('Given mined transactions, when History opens, then they list newest first', async () => {
        serveTwoPages()

        renderWithNavigation(AccountHistory, 'AccountHistory')

        await waitFor(
            () =>
                expect(rowIds()).toEqual([
                    `transaction_row_${hashOf(3)}`,
                    `transaction_row_${hashOf(2)}`,
                ]),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(
            screen.queryByText('asset_details.transaction_list.empty_body'),
        ).toBeNull()
    })

    it('Given a receive of more than a million, when History lists it, then its amount reads in millions', async () => {
        server.use(
            ...peraEvmHistoryHandlers({
                history: {
                    [ETH_ADDRESS]: [
                        [
                            evmHistoryItem({
                                hash: hashOf(4),
                                block_time: '2026-01-04T00:00:00Z',
                                from: COUNTERPARTY,
                                to: ETH_ADDRESS,
                                value: '2500000000000000000000000',
                            }),
                        ],
                    ],
                },
            }),
        )

        renderWithNavigation(AccountHistory, 'AccountHistory')

        await waitFor(
            () =>
                expect(
                    screen.getByTestId(`transaction_row_${hashOf(4)}`)
                        .textContent,
                ).toContain('common.amount_abbreviation.million'),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
    })

    it('Given a second page, when the list reaches its end, then the older page follows', async () => {
        serveTwoPages()
        const queryClient = createTestQueryClient()
        const wrapper = ({ children }: { children: React.ReactNode }) => (
            <ThemeProvider theme={getTestTheme()}>
                <QueryClientProvider client={queryClient}>
                    {children}
                </QueryClientProvider>
            </ThemeProvider>
        )
        const { result } = renderHook(() => useAccountHistory(), { wrapper })
        const recordIds = () =>
            result.current.rows.flatMap(row =>
                row.kind === 'record' ? [row.record.id] : [],
            )

        await waitFor(
            () => expect(recordIds()).toEqual([hashOf(3), hashOf(2)]),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(result.current.hasNextPage).toBe(true)

        // What the list's onEndReached calls; jsdom has no layout to scroll.
        act(() => result.current.handleLoadMore())

        await waitFor(
            () =>
                expect(recordIds()).toEqual([hashOf(3), hashOf(2), hashOf(1)]),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(result.current.hasNextPage).toBe(false)
    })

    it('Given the history service refuses, when History opens, then it offers a retry that lists the history once it answers', async () => {
        server.use(...peraEvmHistoryHandlers({ history: 503 }))

        renderWithNavigation(AccountHistory, 'AccountHistory')

        await screen.findByText('common.error.title', undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })

        server.use(
            ...peraEvmHistoryHandlers({
                history: {
                    [ETH_ADDRESS]: [[received(1, '2026-01-01T00:00:00Z')]],
                },
            }),
        )
        fireEvent.click(screen.getByText('common.retry.label'))

        await waitFor(
            () => expect(rowIds()).toEqual([`transaction_row_${hashOf(1)}`]),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
    })

    describe('opening an entry', () => {
        const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const
        const APPROVE_HASH = APPROVE_TX.hash
        const REVOKE_HASH = REVOKE_TX.hash
        const nodeReads: string[] = []

        const approval = (hash: string) =>
            evmHistoryItem({
                hash,
                block_time: '2026-01-05T00:00:00Z',
                from: ETH_ADDRESS,
                to: USDC.toLowerCase(),
                value: '0',
                method: 'approve',
                fee: '46000000000000',
                balance_impacts: [
                    {
                        asset_id: 'eip155:1/slip44:60',
                        amount: '-46000000000000',
                    },
                ],
            })
        const nodeCopies = new Map<string, typeof APPROVE_TX>([
            [APPROVE_HASH, APPROVE_TX],
            [REVOKE_HASH, REVOKE_TX],
        ])

        const serveApprovals = () => {
            nodeReads.length = 0
            server.use(
                ...peraEvmHistoryHandlers({
                    history: {
                        [ETH_ADDRESS]: [
                            [
                                {
                                    ...approval(REVOKE_HASH),
                                    block_time: '2026-01-06T00:00:00Z',
                                },
                                approval(APPROVE_HASH),
                            ],
                        ],
                    },
                }),
                ...evmRpcHandlers({
                    responses: {
                        eth_getTransactionByHash: params => {
                            const hash = String(params[0])
                            nodeReads.push(hash)
                            return nodeCopies.get(hash) ?? null
                        },
                    },
                }),
            )
        }

        const SWAP_HASH = SWAP_TX.hash
        const UNKNOWN_TOKEN = '0x1111111111111111111111111111111111111112'
        const OTHER_TOKEN = '0x1111111111111111111111111111111111111113'
        const swapRow = (
            overrides: Parameters<typeof evmHistoryItem>[0] = {},
        ) =>
            evmHistoryItem({
                hash: SWAP_HASH,
                block_time: '2026-01-08T00:00:00Z',
                from: ETH_ADDRESS,
                to: COUNTERPARTY,
                value: '0',
                method: 'swapExactTokensForTokens',
                token_transfers: [
                    {
                        asset_id: `eip155:1/erc20:${UNKNOWN_TOKEN}`,
                        contract: UNKNOWN_TOKEN,
                        from: ETH_ADDRESS,
                        to: COUNTERPARTY,
                        value: '5',
                        token_name: null,
                        token_symbol: null,
                        token_decimals: null,
                    },
                    {
                        asset_id: `eip155:1/erc20:${USDC.toLowerCase()}`,
                        contract: USDC.toLowerCase(),
                        from: COUNTERPARTY,
                        to: ETH_ADDRESS,
                        value: '9',
                        token_name: null,
                        token_symbol: null,
                        token_decimals: null,
                    },
                ],
                balance_impacts: [
                    {
                        asset_id: `eip155:1/erc20:${UNKNOWN_TOKEN}`,
                        amount: '-5',
                    },
                    {
                        asset_id: `eip155:1/erc20:${USDC.toLowerCase()}`,
                        amount: '9',
                    },
                ],
                ...overrides,
            })
        const rpcRequests: string[] = []
        const serveSwap = (row = swapRow()) => {
            nodeReads.length = 0
            rpcRequests.length = 0
            server.use(
                ...peraEvmHistoryHandlers({
                    history: { [ETH_ADDRESS]: [[row]] },
                }),
                ...evmRpcHandlers({
                    responses: {
                        eth_getTransactionByHash: params => {
                            nodeReads.push(String(params[0]))
                            return SWAP_TX
                        },
                    },
                }),
            )
        }
        const trackRpc = ({ request }: { request: Request }) => {
            if (new URL(request.url).hostname === 'mainnet.rpc.test') {
                rpcRequests.push(request.url)
            }
        }
        beforeEach(() => server.events.on('request:start', trackRpc))
        afterEach(() => server.events.removeListener('request:start', trackRpc))

        // A row opened late in a test leaves its node read running past the
        // assertions; drain it here, or it lands in the next test's rpcRequests.
        let queryClient = createTestQueryClient()
        beforeEach(() => {
            queryClient = createTestQueryClient()
        })
        afterEach(async () => {
            await waitFor(() => expect(queryClient.isFetching()).toBe(0), {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            })
        })

        // Stands in for the tab bar, so the route an NFT opens can be read.
        const TabBarProbe = () => (
            <div data-testid='tab_bar_route'>
                {JSON.stringify(useRoute().params)}
            </div>
        )

        const renderHistory = () =>
            renderWithNavigation(AccountHistory, 'AccountHistory', {
                queryClient,
                additionalScreens: [
                    {
                        name: 'TransactionDetails',
                        component: TransactionDetailsScreen,
                    },
                    { name: 'TabBar', component: TabBarProbe },
                ],
            })

        const openRow = async (hash: string) => {
            const row = await screen.findByTestId(
                `transaction_row_${hash}`,
                undefined,
                {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                },
            )
            fireEvent.click(closestPressable(row) ?? row)
        }

        beforeEach(async () => {
            await upsertAssets({
                items: [
                    nativeAssetFor('ethereum'),
                    {
                        ...nativeAssetFor('ethereum'),
                        assetId: USDC,
                        name: 'USD Coin',
                        unitName: 'USDC',
                        decimals: 6,
                    },
                ],
                scope: SCOPE,
            })
        })

        afterEach(() => {
            useRemoteConfigStore.getState().resetState()
            nftService.isServed = false
        })

        const USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
        const AUSDT = '0x23878914efe38d27c4d67ab83ed1b93a74d4086a'
        const ROUTER = '0x66a9893cc07d91d95644aedd05d03f95e1dba8af'
        const AAVE_POOL = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2'
        const POOL = '0x00000000000000000000000000000000000000ee'
        const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
        const ROUTER_SWAP_HASH = hashOf(31)
        const USDT_APPROVE_HASH = hashOf(32)
        const SUPPLY_HASH = hashOf(33)
        const GAS = '21000000000000'
        const ETH_ASSET_ID = 'eip155:1/slip44:60'
        const erc20Leg = (
            token: string,
            symbol: string,
            from: string,
            to: string,
        ) => ({
            asset_id: `eip155:1/erc20:${token}`,
            contract: token,
            from,
            to,
            value: '2230000',
            token_name: symbol,
            token_symbol: symbol,
            token_decimals: 6,
        })
        // The QA account's rows: a router swap, a USDT approve and an Aave supply.
        const serveActionRows = () => {
            nodeReads.length = 0
            rpcRequests.length = 0
            server.use(
                ...peraEvmHistoryHandlers({
                    history: {
                        [ETH_ADDRESS]: [
                            [
                                evmHistoryItem({
                                    hash: SUPPLY_HASH,
                                    block_time: '2026-01-11T00:00:00Z',
                                    from: ETH_ADDRESS,
                                    to: AAVE_POOL,
                                    value: '0',
                                    method: 'supply',
                                    fee: GAS,
                                    token_transfers: [
                                        erc20Leg(
                                            USDT,
                                            'USDT',
                                            ETH_ADDRESS,
                                            AUSDT,
                                        ),
                                        erc20Leg(
                                            AUSDT,
                                            'aEthUSDT',
                                            ZERO_ADDRESS,
                                            ETH_ADDRESS,
                                        ),
                                    ],
                                    balance_impacts: [
                                        {
                                            asset_id: ETH_ASSET_ID,
                                            amount: `-${GAS}`,
                                        },
                                        {
                                            asset_id: `eip155:1/erc20:${USDT}`,
                                            amount: '-2230000',
                                        },
                                        {
                                            asset_id: `eip155:1/erc20:${AUSDT}`,
                                            amount: '2230000',
                                        },
                                    ],
                                }),
                                evmHistoryItem({
                                    hash: USDT_APPROVE_HASH,
                                    block_time: '2026-01-10T00:00:00Z',
                                    from: ETH_ADDRESS,
                                    to: USDT,
                                    value: '0',
                                    method: 'approve',
                                    fee: GAS,
                                    balance_impacts: [
                                        {
                                            asset_id: ETH_ASSET_ID,
                                            amount: `-${GAS}`,
                                        },
                                    ],
                                }),
                                evmHistoryItem({
                                    hash: ROUTER_SWAP_HASH,
                                    block_time: '2026-01-09T00:00:00Z',
                                    from: ETH_ADDRESS,
                                    to: ROUTER,
                                    value: '1143000000000000',
                                    method: 'execute',
                                    fee: GAS,
                                    token_transfers: [
                                        erc20Leg(
                                            USDT,
                                            'USDT',
                                            POOL,
                                            ETH_ADDRESS,
                                        ),
                                    ],
                                    balance_impacts: [
                                        {
                                            asset_id: ETH_ASSET_ID,
                                            amount: '-1164000000000000',
                                        },
                                        {
                                            asset_id: `eip155:1/erc20:${USDT}`,
                                            amount: '2230000',
                                        },
                                    ],
                                }),
                            ],
                        ],
                    },
                }),
                ...evmRpcHandlers({
                    responses: {
                        eth_getTransactionByHash: params => {
                            nodeReads.push(String(params[0]))
                            return null
                        },
                    },
                }),
            )
        }
        // The stored asset facts resolve after the row mounts, so wait for the amount too.
        const rowText = async (hash: string, settled: RegExp = /./) => {
            await waitFor(
                () =>
                    expect(
                        screen.getByTestId(`transaction_row_${hash}`)
                            .textContent,
                    ).toMatch(settled),
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            return (
                screen.getByTestId(`transaction_row_${hash}`).textContent ?? ''
            )
        }

        describe('with contractDecoding on', () => {
            beforeEach(() => {
                setCapabilityOverrides({ contractDecoding: true }, 'ethereum')
            })

            it('Given approvals in History, when it lists, then each is named as an approval of its token and the node is not asked', async () => {
                serveApprovals()

                renderHistory()

                await waitFor(
                    () =>
                        expect(rowIds()).toEqual([
                            `transaction_row_${REVOKE_HASH}`,
                            `transaction_row_${APPROVE_HASH}`,
                        ]),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(
                    screen.getAllByText('transactions.list_item.approve_asset'),
                ).toHaveLength(2)
                expect(nodeReads).toEqual([])
            })

            it('Given an unlimited USDC approval, when its row is opened, then it says the unlimited approval was granted to its spender, with no signing warning and its gas still shown', async () => {
                serveApprovals()
                renderHistory()

                await openRow(APPROVE_HASH)

                const grant = await screen.findByTestId(
                    'ethereum_mined_approval_text',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(grant.textContent).toContain(
                    'transactions.record_detail.approval_granted_unlimited',
                )
                expect(
                    screen.queryByTestId(
                        'message-signing-spend-approval-warning',
                    ),
                ).toBeNull()
                expect(
                    screen.getAllByText('transactions.list_item.approve_asset'),
                ).not.toHaveLength(0)
                expect(
                    screen.getByTestId('ethereum_approval_spender'),
                ).toBeTruthy()
                // An address no registry lists stands alone, with no name or check mark.
                expect(
                    screen.queryByTestId('ethereum_approval_spender_name'),
                ).toBeNull()
                expect(
                    screen.getByTestId('transaction_detail_fee'),
                ).toBeTruthy()
                expect(nodeReads).toEqual([APPROVE_HASH])
            })

            it('Given a call neither the decoder nor History can name, when its row is opened, then it keeps the function name and balance changes and says the call is not decoded', async () => {
                // Two tokens out and one in: no swap shape for History to name.
                serveSwap(
                    swapRow({
                        balance_impacts: [
                            ...swapRow().balance_impacts,
                            {
                                asset_id: `eip155:1/erc20:${OTHER_TOKEN}`,
                                amount: '-3',
                            },
                        ],
                    }),
                )
                renderHistory()

                await openRow(SWAP_HASH)

                await screen.findByTestId(
                    'ethereum_record_undecoded_warning',
                    undefined,
                    {
                        timeout: SLOW_WAIT_TIMEOUT_MS,
                    },
                )
                expect(nodeReads).toEqual([SWAP_HASH])
                expect(
                    screen.getByText(
                        'transactions.list_item.contract_call_named',
                    ),
                ).toBeTruthy()
                expect(
                    screen.queryByText(
                        'transactions.list_item.contract_interaction',
                    ),
                ).toBeNull()
                expect(
                    screen.getByTestId('ethereum_record_amount_1'),
                ).toBeTruthy()
            })

            it('Given a swap History could only guess from its balance changes, when its row is opened, then the page says the name was guessed, not that the call is unknown', async () => {
                serveSwap()
                renderHistory()

                await openRow(SWAP_HASH)

                await screen.findByTestId(
                    'ethereum_record_inferred_notice',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(nodeReads).toEqual([SWAP_HASH])
                expect(
                    screen.getAllByText('transactions.list_item.swap').length,
                ).toBeGreaterThan(0)
                expect(
                    screen.queryByTestId('ethereum_record_undecoded_warning'),
                ).toBeNull()
            })

            it("Given the QA account's rows, when History lists them, then each says what it did with its own amounts and the approval shows neither a fee nor a red ETH line", async () => {
                serveActionRows()

                renderHistory()

                const swap = await rowText(ROUTER_SWAP_HASH, /ETH/)
                expect(swap).toContain('transactions.list_item.swap')
                expect(swap).toContain('transactions.list_item.swap_assets')
                // The provider is the detail screen's, not the row's.
                expect(swap).not.toContain(
                    'transactions.list_item.interpreted_title',
                )
                expect(swap).toMatch(/-.*0\.001143.*ETH/)
                expect(swap).toMatch(/\+.*2\.23.*USDT/)
                expect(swap).not.toContain('transactions.common.fee')

                const approve = await rowText(USDT_APPROVE_HASH)
                expect(approve).toContain(
                    'transactions.list_item.approve_asset',
                )
                expect(approve).not.toContain('transactions.common.fee')
                expect(approve).not.toContain('-')
                expect(
                    within(
                        screen.getByTestId(
                            `transaction_row_${USDT_APPROVE_HASH}`,
                        ),
                    ).queryByText(/ETH/),
                ).toBeNull()

                const supply = await rowText(SUPPLY_HASH)
                expect(supply).toContain('transactions.list_item.supply')
                expect(supply).toMatch(/-.*2\.23.*USDT/)
                expect(supply).toMatch(/\+.*2\.23.*aEthUSDT/)
                expect(supply).not.toContain(
                    'transactions.list_item.more_impacts',
                )
                expect(supply).not.toContain('transactions.common.fee')
            })

            it('Given an Aave supply, when its row is opened, then it names the pool it went to and says which leg was sent and which received, with no node read behind a spinner', async () => {
                serveActionRows()
                renderHistory()

                await openRow(SUPPLY_HASH)

                const contract = await screen.findByTestId(
                    'transaction_detail_contract',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(contract.textContent).toContain('Aave V3 Pool')
                expect(contract.textContent).toContain('0x8787')
                expect(
                    screen.getAllByText('transactions.record_detail.you_sent'),
                ).toHaveLength(1)
                expect(
                    screen.getAllByText(
                        'transactions.record_detail.you_received',
                    ),
                ).toHaveLength(1)
                expect(
                    screen.queryAllByText('transactions.common.amount'),
                ).toHaveLength(0)
                expect(
                    screen.queryByTestId('ethereum_record_loading'),
                ).toBeNull()
                expect(nodeReads).not.toContain(SUPPLY_HASH)
            })

            it('Given calls to a contract Pera curates but the app does not bundle and to an unknown address, when History lists them, then only the curated one is named by its project', async () => {
                const CURATED = '0x00000000000000000000000000000000000000cc'
                const UNKNOWN = '0x00000000000000000000000000000000000000dd'
                const CURATED_HASH = hashOf(34)
                const UNKNOWN_HASH = hashOf(35)
                const call = (hash: string, to: string, blockTime: string) =>
                    evmHistoryItem({
                        hash,
                        block_time: blockTime,
                        from: ETH_ADDRESS,
                        to,
                        value: '0',
                        method: 'stake',
                        fee: GAS,
                        balance_impacts: [
                            { asset_id: ETH_ASSET_ID, amount: `-${GAS}` },
                        ],
                    })
                const lookedUp: string[] = []
                const trackLookups = ({ request }: { request: Request }) => {
                    if (request.url.includes('/contracts/')) {
                        lookedUp.push(new URL(request.url).pathname)
                    }
                }
                server.events.on('request:start', trackLookups)
                onTestFinished(() =>
                    server.events.removeListener('request:start', trackLookups),
                )
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    call(
                                        CURATED_HASH,
                                        CURATED,
                                        '2026-01-12T00:00:00Z',
                                    ),
                                    call(
                                        UNKNOWN_HASH,
                                        UNKNOWN,
                                        '2026-01-11T00:00:00Z',
                                    ),
                                ],
                            ],
                        },
                    }),
                    ...peraEvmContractHandlers({
                        contractMetadata: {
                            [CURATED]: contractMetadataResponse(
                                'Staking Pool',
                                'Lido',
                                'https://lido.fi',
                            ),
                        },
                    }),
                )

                renderHistory()

                expect(await rowText(CURATED_HASH)).toContain(
                    'transactions.list_item.interpreted_title',
                )
                expect(await rowText(UNKNOWN_HASH)).not.toContain(
                    'transactions.list_item.interpreted_title',
                )
                expect([...new Set(lookedUp)].sort()).toEqual([
                    `/api/v3/evm/1/contracts/${CURATED}/`,
                    `/api/v3/evm/1/contracts/${UNKNOWN}/`,
                ])
            })

            it("Given the QA account's rows, when a type is picked in the filter, then only that type's rows list, read from the page already loaded", async () => {
                serveActionRows()
                let historyReads = 0
                const countHistoryRead = ({
                    request,
                }: {
                    request: Request
                }) => {
                    if (request.url.includes('/transactions/')) historyReads++
                }
                server.events.on('request:start', countHistoryRead)
                renderHistory()
                await waitFor(() => expect(rowIds()).toHaveLength(3), {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })

                const pickType = async (type: string) => {
                    fireEvent.click(
                        screen.getByText(
                            'asset_details.transaction_list.filter',
                        ),
                    )
                    fireEvent.click(
                        await screen.findByTestId(`history-type-${type}`),
                    )
                    // Filtering the loaded pages is instant, so the next pick
                    // would land inside the Filter button's double-press guard.
                    await waitPastDoublePressGuard()
                }

                await pickType('approvals')
                await waitFor(
                    () =>
                        expect(rowIds()).toEqual([
                            `transaction_row_${USDT_APPROVE_HASH}`,
                        ]),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )

                await pickType('defi')
                await waitFor(
                    () =>
                        expect(rowIds()).toEqual([
                            `transaction_row_${SUPPLY_HASH}`,
                        ]),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                // Switching types filters the loaded page; nothing is read again.
                expect(historyReads).toBe(1)
                server.events.removeListener('request:start', countHistoryRead)
            })

            it('Given a named swap row, when it is opened, then the page carries the same title and names the contract it went through', async () => {
                serveActionRows()
                renderHistory()
                await rowText(ROUTER_SWAP_HASH)

                await openRow(ROUTER_SWAP_HASH)

                await screen.findByTestId('transaction_detail_fee', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen.getAllByText('transactions.list_item.swap_pair')
                        .length,
                ).toBeGreaterThan(0)
                expect(
                    screen.queryByText('transactions.list_item.contract_call'),
                ).toBeNull()
                expect(screen.queryByTestId('ethereum_record_asset')).toBeNull()
                expect(
                    screen.getByText('transactions.common.via_project'),
                ).toBeTruthy()
            })

            // A received NFT as the backend sends it: transfer log only, sender's gas still reported.
            const serveNftReceive = (hash: string) => {
                nodeReads.length = 0
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash,
                                        block_time: '2026-01-07T00:00:00Z',
                                        fee: '1950509299200',
                                        nft_transfers: [
                                            evmNftTransferLeg({
                                                from: COUNTERPARTY,
                                                to: ETH_ADDRESS,
                                            }),
                                        ],
                                    }),
                                ],
                            ],
                        },
                    }),
                    ...evmRpcHandlers({
                        responses: {
                            eth_getTransactionByHash: params => {
                                nodeReads.push(String(params[0]))
                                return null
                            },
                        },
                    }),
                )
            }

            it('Given an NFT received that the wallet has stored, when its row is opened, then it reads as a receive from the sender, named and pictured by its metadata, with no fee and no node read', async () => {
                const RECEIVE_HASH = hashOf(13)
                serveNftReceive(RECEIVE_HASH)
                await upsertAssets({
                    items: [
                        {
                            assetId:
                                '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D/1234',
                            name: 'Bored Ape #1234',
                            unitName: 'BAYC',
                            decimals: 0,
                            totalSupply: new Decimal(0),
                            creator: {
                                address:
                                    '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D',
                            },
                            peraMetadata: {
                                isDeleted: false,
                                verificationTier:
                                    PeraAssetVerificationTier.verified,
                                type: PeraAssetType.collectible,
                                isUnique: true,
                                logo: null,
                                collectible: {
                                    title: 'Bored Ape #1234',
                                    standard: 'erc721',
                                    primaryImage:
                                        'https://nft-cdn.alchemy.com/eth-mainnet/bayc/1234-preview.png',
                                    mediaType: 'image',
                                    collection: {
                                        name: 'Bored Ape Yacht Club',
                                    },
                                    traits: [],
                                    media: [],
                                },
                            },
                        },
                    ],
                    scope: SCOPE,
                })
                renderHistory()

                await openRow(RECEIVE_HASH)

                const sender = await screen.findByTestId(
                    'transaction_detail_from',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(sender.textContent).toContain('transactions.common.from')
                expect(
                    screen.getAllByText('transactions.list_item.receive')
                        .length,
                ).toBeGreaterThan(0)
                expect(
                    screen.queryByText('transactions.list_item.send'),
                ).toBeNull()

                const title = await screen.findByText(
                    'Bored Ape #1234',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(title.getAttribute('data-testid')).toBe(
                    'ethereum_record_nft_title',
                )
                const card = screen.getByTestId('ethereum_record_nft')
                expect(
                    card
                        .querySelector('[data-testid="expo-image"]')
                        ?.getAttribute('recyclingkey'),
                ).toContain('bayc/1234-preview.png')
                const quantity = screen.getByTestId(
                    'ethereum_record_nft_quantity',
                ).textContent
                expect(quantity).toContain('1')
                expect(quantity).not.toContain('BAYC')
                expect(
                    screen.getByTestId('ethereum_record_nft_token_id'),
                ).toBeTruthy()
                expect(
                    screen.getByTestId('ethereum_record_nft_contract'),
                ).toBeTruthy()
                expect(screen.queryByTestId('ethereum_record_asset')).toBeNull()
                expect(
                    screen.queryByTestId('ethereum_record_amount_0'),
                ).toBeNull()
                expect(
                    screen.queryByTestId('transaction_detail_fee'),
                ).toBeNull()
                expect(nodeReads).toEqual([])
            })

            const expectFallbackCard = async () => {
                const title = await screen.findByTestId(
                    'ethereum_record_nft_title',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(title.textContent).toBe(
                    'transactions.record_detail.nft_fallback',
                )
                expect(
                    screen
                        .getByTestId('ethereum_record_nft')
                        .querySelector('[data-testid="expo-image"]'),
                ).toBeNull()
                expect(
                    screen.queryByTestId('ethereum_record_nft_subtitle'),
                ).toBeNull()
            }

            it('Given an NFT received that the wallet has not stored, when its row is opened, then the NFT service names and pictures it', async () => {
                const RECEIVE_HASH = hashOf(16)
                nftService.isServed = true
                serveNftReceive(RECEIVE_HASH)
                server.use(
                    ...peraEvmAssetHandlers({
                        nfts: {
                            'eip155:1/erc721:0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d/1234':
                                evmNftItem(),
                        },
                    }),
                )
                renderHistory()

                await openRow(RECEIVE_HASH)

                await screen.findByText('Bored Ape #1234', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen
                        .getByTestId('ethereum_record_nft')
                        .querySelector('[data-testid="expo-image"]')
                        ?.getAttribute('recyclingkey'),
                ).toContain('bayc/1234-preview.png')
                expect(nodeReads).toEqual([])

                const card = screen.getByTestId('ethereum_record_nft_open')
                fireEvent.click(closestPressable(card) ?? card)

                const route = await screen.findByTestId('tab_bar_route')
                expect(JSON.parse(route.textContent ?? '{}')).toEqual({
                    screen: 'Home',
                    params: {
                        screen: 'CollectibleDetails',
                        params: {
                            assetId:
                                '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D/1234',
                            chainId: 'ethereum',
                        },
                    },
                })
            })

            it('Given an NFT the NFT service does not know, when its row is opened, then it reads by its collection and token id with a placeholder image', async () => {
                const RECEIVE_HASH = hashOf(17)
                nftService.isServed = true
                serveNftReceive(RECEIVE_HASH)
                server.use(...peraEvmAssetHandlers({ nfts: {} }))
                renderHistory()

                await openRow(RECEIVE_HASH)

                await expectFallbackCard()
            })

            it('Given no NFT service and nothing stored, when an NFT row is opened, then it reads by its collection and token id and nothing is fetched', async () => {
                const RECEIVE_HASH = hashOf(15)
                serveNftReceive(RECEIVE_HASH)
                const nftReads: string[] = []
                const trackNftReads = ({ request }: { request: Request }) => {
                    if (request.url.includes('/nfts')) {
                        nftReads.push(request.url)
                    }
                }
                server.events.on('request:start', trackNftReads)
                try {
                    renderHistory()

                    await openRow(RECEIVE_HASH)

                    await expectFallbackCard()
                } finally {
                    server.events.removeListener('request:start', trackNftReads)
                }
                expect(nftReads).toEqual([])
                expect(nodeReads).toEqual([])
            })

            it('Given two NFTs received in one transaction, when its row is opened, then each amount reads as a bare quantity without the collection ticker', async () => {
                const RECEIVE_HASH = hashOf(18)
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash: RECEIVE_HASH,
                                        block_time: '2026-01-07T00:00:00Z',
                                        nft_transfers: [
                                            evmNftTransferLeg({
                                                from: COUNTERPARTY,
                                                to: ETH_ADDRESS,
                                            }),
                                            evmNftTransferLeg({
                                                token_id: '5678',
                                                from: COUNTERPARTY,
                                                to: ETH_ADDRESS,
                                            }),
                                        ],
                                    }),
                                ],
                            ],
                        },
                    }),
                    ...evmRpcHandlers({
                        responses: { eth_getTransactionByHash: () => null },
                    }),
                )
                renderHistory()

                await openRow(RECEIVE_HASH)

                // An amount ending in its figure has no unit after it; waiting on
                // both rows keeps one still loading from passing.
                await waitFor(
                    () => {
                        for (const testID of [
                            'ethereum_record_amount_0',
                            'ethereum_record_amount_1',
                        ]) {
                            expect(
                                screen.getByTestId(testID).textContent,
                            ).toMatch(/1$/)
                        }
                    },
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
            })

            it('Given a revocation whose calldata the history carries, when it lists, then the row says revoke without asking the node, and its page says the same', async () => {
                nodeReads.length = 0
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    {
                                        ...approval(REVOKE_HASH),
                                        input: approveData('0'),
                                    },
                                ],
                            ],
                        },
                    }),
                    ...evmRpcHandlers({
                        responses: {
                            eth_getTransactionByHash: params => {
                                nodeReads.push(String(params[0]))
                                return REVOKE_TX
                            },
                        },
                    }),
                )
                renderHistory()

                expect(
                    await rowText(REVOKE_HASH, /revoke_approval/),
                ).not.toMatch(/approve_asset/)
                expect(nodeReads).toEqual([])

                await openRow(REVOKE_HASH)

                await screen.findByTestId('transaction_detail_fee', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen.getAllByText(
                        'transactions.list_item.revoke_approval',
                    ).length,
                ).toBeGreaterThan(0)
                expect(
                    screen.queryByText('transactions.list_item.approve_asset'),
                ).toBeNull()
                // The page reads the node for the signed call, a refetch possibly more than once; only the list goes without.
                expect(new Set(nodeReads)).toEqual(new Set([REVOKE_HASH]))
            })

            it('Given a later revocation, when its row is opened, then it reads as a revocation', async () => {
                serveApprovals()
                renderHistory()

                await openRow(REVOKE_HASH)

                await waitFor(
                    () =>
                        expect(
                            screen.getAllByText(
                                'transactions.list_item.revoke_approval',
                            ),
                        ).not.toHaveLength(0),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(
                    screen.queryByTestId(
                        'message-signing-spend-approval-warning',
                    ),
                ).toBeNull()
            })

            it('Given the node has no record of the transaction, when an approval row is opened, then the page still shows what the history gave, with a notice', async () => {
                serveApprovals()
                server.use(
                    ...evmRpcHandlers({
                        responses: { eth_getTransactionByHash: null },
                    }),
                )
                renderHistory()

                await openRow(APPROVE_HASH)

                await screen.findByTestId(
                    'ethereum_record_read_failed',
                    undefined,
                    {
                        timeout: SLOW_WAIT_TIMEOUT_MS,
                    },
                )
                expect(
                    screen.getByTestId('transaction_detail_fee'),
                ).toBeTruthy()
            })
        })

        describe('opened by a link that names only its id', () => {
            const renderById = (transactionId: string) =>
                renderWithNavigation(
                    TransactionDetailsScreen,
                    'TransactionDetails',
                    {
                        queryClient,
                        initialParams: {
                            scope: SCOPE,
                            transactionId,
                            accountAddress: ETH_ADDRESS,
                        },
                    },
                )

            it('Given the hash is on the first history page, when the screen opens, then it renders that record', async () => {
                serveApprovals()
                renderById(APPROVE_HASH)

                await screen.findByTestId('transaction_detail_fee', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen.getAllByText('transactions.list_item.approve_asset'),
                ).not.toHaveLength(0)
            })

            it('Given the hash is on the second history page, when the screen opens, then it renders after reading that page', async () => {
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    {
                                        ...approval(REVOKE_HASH),
                                        block_time: '2026-01-06T00:00:00Z',
                                    },
                                ],
                                [approval(APPROVE_HASH)],
                            ],
                        },
                    }),
                    ...evmRpcHandlers({
                        responses: {
                            eth_getTransactionByHash: params =>
                                nodeCopies.get(String(params[0])) ?? null,
                        },
                    }),
                )
                renderById(APPROVE_HASH)

                await screen.findByTestId('transaction_detail_fee', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen.getAllByText('transactions.list_item.approve_asset'),
                ).not.toHaveLength(0)
            })

            it('Given no page lists the hash, when the screen opens, then it says the transaction was not found and offers Retry', async () => {
                serveApprovals()
                renderById(hashOf(99))

                await screen.findByTestId(
                    'transaction_details_error_view',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(
                    screen.getByText(
                        'transactions.record_detail.not_found.title',
                    ),
                ).toBeTruthy()
                expect(screen.getByText('common.retry.label')).toBeTruthy()
            })
        })

        describe('with contractDecoding off', () => {
            beforeEach(() => {
                setCapabilityOverrides({ contractDecoding: false }, 'ethereum')
            })

            it('Given a swap of a token the wallet has never held, when its row is opened, then the page names the balance changes without asking the node anything', async () => {
                serveSwap()
                renderHistory()

                await openRow(SWAP_HASH)

                await screen.findByTestId(
                    'ethereum_record_undecoded_warning',
                    undefined,
                    {
                        timeout: SLOW_WAIT_TIMEOUT_MS,
                    },
                )
                expect(
                    screen.getByTestId('ethereum_record_amount_0'),
                ).toBeTruthy()
                expect(
                    screen.getByTestId('ethereum_record_amount_1'),
                ).toBeTruthy()
                expect(rpcRequests).toEqual([])
            })

            it("Given the QA account's rows, when History lists them, then the approval is still named and the router call reads Contract interaction", async () => {
                serveActionRows()

                renderHistory()

                const approve = await rowText(USDT_APPROVE_HASH)
                expect(approve).toContain(
                    'transactions.list_item.approve_asset',
                )

                const swap = await rowText(ROUTER_SWAP_HASH)
                expect(swap).toContain(
                    'transactions.list_item.contract_interaction',
                )
                expect(swap).not.toContain('transactions.list_item.swap_pair')
                expect(swap).not.toContain(
                    'transactions.list_item.interpreted_title',
                )
                expect(rpcRequests).toEqual([])
            })

            it('Given an approval, when its row is opened, then the page shows the approval the history gave with its fee, no notice that the call is not decoded, and the node is not asked', async () => {
                serveApprovals()
                renderHistory()

                await openRow(APPROVE_HASH)

                await screen.findByTestId('transaction_detail_fee', undefined, {
                    timeout: SLOW_WAIT_TIMEOUT_MS,
                })
                expect(
                    screen.queryByTestId('ethereum_record_undecoded_warning'),
                ).toBeNull()
                expect(
                    screen.queryByTestId(
                        'message-signing-spend-approval-warning',
                    ),
                ).toBeNull()
                // Only this row's hash counts: teardown resets remote config, so
                // decoding (shipped on) switches back on under the previous
                // test's still-mounted page, whose late read can land here.
                expect(nodeReads).not.toContain(APPROVE_HASH)
            })

            it('Given a sent transfer, when its row is opened, then it reads as the shared hero and cards on Ethereum, with its fee in ETH and its own explorer', async () => {
                const SENT_HASH = hashOf(21)
                nodeReads.length = 0
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash: SENT_HASH,
                                        block_number: 19_000_000,
                                        block_time: '2026-01-08T00:00:00Z',
                                        from: ETH_ADDRESS,
                                        to: COUNTERPARTY,
                                        value: '1000000000000000000',
                                        fee: '21000000000000',
                                    }),
                                ],
                            ],
                        },
                    }),
                )
                useWebViewStore.getState().clearWebViews()
                renderHistory()

                await openRow(SENT_HASH)

                const network = await screen.findByTestId(
                    'transaction_detail_network',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(network.textContent).toContain('Ethereum')
                expect(
                    screen.getByTestId('transaction_detail_status').textContent,
                ).toBe('transactions.common.completed')
                expect(
                    screen.getByTestId('transaction_detail_amount'),
                ).toBeTruthy()
                expect(
                    screen.getByTestId('transaction_detail_block').textContent,
                ).toContain('19000000')
                expect(
                    screen.getByTestId('transaction_detail_fee').textContent,
                ).toMatch(/0\.000021.*ETH|ETH.*0\.000021/)
                expect(
                    screen.getByTestId('transaction_detail_from_account')
                        .textContent,
                ).toContain(ETH_ACCOUNT.name)
                expect(
                    screen.queryByTestId('transaction_detail_to_account'),
                ).toBeNull()

                const cards = [
                    'transaction_detail_network',
                    'transaction_detail_id',
                    'transaction_detail_date',
                    'transaction_detail_block',
                    'transaction_detail_from',
                    'transaction_detail_to',
                    'transaction_detail_fee',
                    'transaction_detail_explorer',
                ].map(testID => screen.getByTestId(testID))
                cards.slice(1).forEach((card, index) => {
                    expect(
                        cards[index]!.compareDocumentPosition(card) &
                            Node.DOCUMENT_POSITION_FOLLOWING,
                    ).toBeTruthy()
                })

                const openURL = vi
                    .spyOn(Linking, 'openURL')
                    .mockResolvedValue(true)
                onTestFinished(() => openURL.mockRestore())
                fireEvent.click(
                    closestPressable(
                        screen.getByTestId('transaction_detail_explorer'),
                    ) ?? screen.getByTestId('transaction_detail_explorer'),
                )
                expect(openURL).toHaveBeenCalledWith(
                    `https://etherscan.io/tx/${SENT_HASH}`,
                )
                expect(useWebViewStore.getState().openWebViews).toEqual([])
                expect(nodeReads).toEqual([])
            })

            it('Given a sent transfer of 0.0000575 ETH, when History lists it and its row is opened, then both read 0.0000575 ETH', async () => {
                const TINY_HASH = hashOf(22)
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash: TINY_HASH,
                                        block_number: 19_000_001,
                                        block_time: '2026-01-09T00:00:00Z',
                                        from: ETH_ADDRESS,
                                        to: COUNTERPARTY,
                                        value: '57500000000000',
                                        fee: '21000000000000',
                                    }),
                                ],
                            ],
                        },
                    }),
                )
                renderHistory()

                expect(await rowText(TINY_HASH, /ETH/)).toMatch(
                    /-\s*0\.0000575(?!\d)/,
                )

                await openRow(TINY_HASH)

                const amount = await screen.findByTestId(
                    'transaction_detail_amount',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                await waitFor(() =>
                    expect(amount.textContent).toMatch(/0\.0000575(?!\d)/),
                )
            })

            it('Given a sent transfer of 0.013499892065126118 ETH, when History lists it and its row is opened, then the row rounds it down to 0.013499 and the detail shows every digit', async () => {
                const LONG_HASH = hashOf(23)
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash: LONG_HASH,
                                        block_number: 19_000_002,
                                        block_time: '2026-01-10T00:00:00Z',
                                        from: ETH_ADDRESS,
                                        to: COUNTERPARTY,
                                        value: '13499892065126118',
                                        fee: '21000000000000',
                                    }),
                                ],
                            ],
                        },
                    }),
                )
                renderHistory()

                expect(await rowText(LONG_HASH, /ETH/)).toMatch(
                    /-\s*0\.013499(?![\d.])/,
                )

                await openRow(LONG_HASH)

                const amount = await screen.findByTestId(
                    'transaction_detail_amount',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                await waitFor(() =>
                    expect(amount.textContent).toMatch(
                        /0\.013499892065126118(?!\d)/,
                    ),
                )
            })

            it('Given a sent 18-decimal token transfer of 0.000123456789, when History lists it and its row is opened, then the row rounds it down and the detail shows every digit', async () => {
                const TOKEN_HASH = hashOf(24)
                const TINY_TOKEN = '0x7777777777777777777777777777777777777777'
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [
                                    evmHistoryItem({
                                        hash: TOKEN_HASH,
                                        block_number: 19_000_003,
                                        block_time: '2026-01-11T00:00:00Z',
                                        from: ETH_ADDRESS,
                                        to: TINY_TOKEN,
                                        value: '0',
                                        method: 'transfer',
                                        fee: '21000000000000',
                                        token_transfers: [
                                            {
                                                asset_id: `eip155:1/erc20:${TINY_TOKEN}`,
                                                contract: TINY_TOKEN,
                                                from: ETH_ADDRESS,
                                                to: COUNTERPARTY,
                                                value: '123456789000000',
                                                token_name: 'Tiny Token',
                                                token_symbol: 'TNY',
                                                token_decimals: 18,
                                            },
                                        ],
                                    }),
                                ],
                            ],
                        },
                    }),
                )
                renderHistory()

                expect(await rowText(TOKEN_HASH, /TNY/)).toMatch(
                    /-\s*0\.00012345(?!\d)/,
                )

                await openRow(TOKEN_HASH)

                await waitFor(
                    () =>
                        expect(document.body.textContent).toMatch(
                            /0\.000123456789(?!\d)\s*TNY/,
                        ),
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
            })
        })

        describe('a send the chain has not listed yet', () => {
            const PENDING_HASH = hashOf(41)

            it('Given an approval the wallet broadcast, when History lists it and its row is opened, then the row shows it pending with no fee, and the detail shows its fee as the most it can be charged', async () => {
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [received(1, '2026-01-01T00:00:00Z')],
                            ],
                        },
                    }),
                )
                await recordSubmissionAttempt({
                    scope: SCOPE,
                    txIds: [PENDING_HASH],
                    flow: 'pipeline',
                    sender: ETH_ADDRESS,
                    historyEntry: {
                        summary: {
                            kind: 'approval',
                            title: {
                                key: i18nKey('transactions.list_item.approval'),
                            },
                            direction: 'none',
                            icon: 'approval',
                        },
                        chainData: { family: 'evm' },
                        fee: new Decimal('46000000000000'),
                    },
                })
                renderHistory()

                const row = await rowText(PENDING_HASH)
                expect(row).toContain('transactions.common.pending')
                expect(row).not.toContain('send_funds.fee.max_fee')
                expect(row).not.toContain('transactions.common.fee')

                await openRow(PENDING_HASH)

                const fee = await screen.findByTestId(
                    'transaction_detail_fee',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(fee.textContent).toContain('send_funds.fee.max_fee')
                expect(fee.textContent).not.toContain('transactions.common.fee')
            })

            it('Given an approval that landed before the backend lists it, when History lists it and its row is opened, then its row shows no fee, as no approval row does, and its detail shows the fee it was charged and its block', async () => {
                server.use(
                    ...peraEvmHistoryHandlers({
                        history: {
                            [ETH_ADDRESS]: [
                                [received(1, '2026-01-01T00:00:00Z')],
                            ],
                        },
                    }),
                )
                const id = await recordSubmissionAttempt({
                    scope: SCOPE,
                    txIds: [PENDING_HASH],
                    flow: 'pipeline',
                    sender: ETH_ADDRESS,
                    historyEntry: {
                        summary: {
                            kind: 'approval',
                            title: {
                                key: i18nKey('transactions.list_item.approval'),
                            },
                            direction: 'none',
                            icon: 'approval',
                        },
                        chainData: { family: 'evm' },
                        fee: new Decimal('46000000000000'),
                    },
                })
                await recordSubmissionOutcome({
                    id,
                    chargedFee: new Decimal('21000000000000'),
                    blockNumber: 19_000_123,
                })
                await resolveSubmissionAttempt({ id, status: 'confirmed' })
                renderHistory()

                const row = await rowText(PENDING_HASH)
                expect(row).toContain('transactions.list_item.approval')
                expect(row).not.toContain('transactions.common.fee')

                await openRow(PENDING_HASH)

                const block = await screen.findByTestId(
                    'transaction_detail_block',
                    undefined,
                    { timeout: SLOW_WAIT_TIMEOUT_MS },
                )
                expect(block.textContent).toContain('19000123')
                const fee = screen.getByTestId('transaction_detail_fee')
                expect(fee.textContent).not.toContain('send_funds.fee.max_fee')
                expect(fee.textContent).toMatch(/0\.000021/)
            })
        })
    })
})
