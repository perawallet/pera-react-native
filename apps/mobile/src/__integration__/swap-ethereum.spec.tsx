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

// An Ethereum account swapping: the router's prepared calls are checked, then
// signed and broadcast one at a time with the app's own nonces and fees.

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
import type { QueryClient } from '@tanstack/react-query'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainContext } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SwapQuote, SwapStatus } from '@perawallet/wallet-core-swaps'
import { http, HttpResponse } from 'msw'
import { server } from '@test-utils/msw-server'
import type { SwapExecutionOutcome } from '@modules/swap/hooks/useSwapExecution'

const RPC_URL = 'https://mainnet.rpc.test/'
const panelAccount = vi.hoisted(() => ({
    current: null as Nullable<WalletAccount>,
}))
const ROUTER = '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45'
const NODE_BALANCE = '0x8ac7230489e80000'
const SWAP_DATA = '0x3593564c'
const FORM_TIMEOUT = { timeout: 8000 }
const TOKEN_UNITS = 12_500_000n
const WEI = 10n ** 17n
const ALGO_SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

// The test i18n drops params, which would hide the loss the warning names.
vi.mock('@hooks/useLanguage', async importOriginal => {
    const { useLanguage } =
        await importOriginal<typeof import('@hooks/useLanguage')>()
    return {
        useLanguage: () => {
            const language = useLanguage()
            return {
                ...language,
                t: (key: string, params?: { loss?: string }) =>
                    params?.loss ? `${key} ${params.loss}` : language.t(key),
            }
        },
    }
})

// The integration setup registers whichever chains config enables, and hands
// each chain the endpoints config gives it; tests leave Ethereum's RPC unset.
// The panel reads its account from the overview screen, which this flow doesn't mount.
vi.mock(
    '@modules/accounts/components/AccountOverview/AccountOverviewModalContext',
    () => ({
        useAccountOverviewModal: () => ({ account: panelAccount.current }),
    }),
)

// The integration harness has no i18next instance, so <Trans> renders nothing;
// echoing its components lets the spec read the Balance line's amount.
vi.mock('react-i18next', async importOriginal => ({
    ...(await importOriginal<typeof import('react-i18next')>()),
    Trans: ({ components }: { components?: React.ReactNode[] }) => (
        <>{components}</>
    ),
}))

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal, ['simulations'])
    return {
        ...withBackend,
        config: {
            ...withBackend.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
        chainEndpointsFor: (
            chainId: Parameters<typeof withBackend.chainEndpointsFor>[0],
        ) =>
            chainId === 'ethereum'
                ? { mainnet: [RPC_URL], sepolia: [RPC_URL] }
                : withBackend.chainEndpointsFor(chainId),
    }
})

// The router is reached through the source chain's Pera deployment. The
// integration setup loads the query client before this file's config mock
// exists, and the client reads its deployments once, so everything under test
// is loaded afresh, the test theme the setup installed included. The fixtures
// keep the server the setup is listening on.
vi.resetModules()
vi.doMock('@test-utils/msw-server', () => ({ server }))
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const { useEffect, useRef } = await import('react')
const { useQueryClient } = await import('@tanstack/react-query')
const { act, fireEvent, renderHook, screen, waitFor, within } =
    await import('@testing-library/react')
const { Decimal } = await import('decimal.js')
const { addressCodecs } = await import('@perawallet/wallet-core-chain-contract')
const { insertAssetHolding, useAccountChainStateStore, useAccountsStore } =
    await import('@perawallet/wallet-core-accounts')
const { getAccountBalancesQueryKey } =
    await import('@packages/accounts/src/hooks/querykeys')
const { DeeplinkType } = await import('@perawallet/wallet-core-deeplinks')
const {
    encodeErc20Approve,
    encodeErc20Transfer,
    encodeUnsignedEvmCall,
    evmRpcHandlers,
    evmTransactionReceipt,
    peraEvmSimulationHandlers,
    readRawEvmTransaction,
    simulationSuccessResponse,
} = await import('@perawallet/wallet-core-chain-ethereum/test-handlers')
const { PERA_URL } =
    await import('@packages/chain-ethereum/src/__tests__/pera-backend')
const { kmsCore } = await import('@perawallet/wallet-core-kms')
const { chainOverridesKey, useRemoteConfigStore } =
    await import('@perawallet/wallet-core-remote-config')
const { usePreferences } = await import('@perawallet/wallet-core-settings')
const {
    SWAP_ROUTER_PATH,
    swapChainAdapters,
    useSwapOrderTracker,
    useSwapSourceChainsResolver,
    useSwapsStore,
    useSwapSigningAccounts,
    useSwapTrackingStore,
} = await import('@perawallet/wallet-core-swaps')
const { mockCreateSwapQuotes, mockFetchSwapOrder, mockSwapPairs } =
    await import('@perawallet/wallet-core-swaps/test-handlers')
const { getProvider } = await import('@perawallet/wallet-extension-provider')
const { evmChainOf } = await import('@packages/chain-ethereum/src/chains/table')
const { createEvmSwapAdapter } =
    await import('@packages/chain-ethereum/src/swaps')
const { resetTestKeystore } = await import('@test-utils/algorand-keystore-test')
const {
    resetTestDatabase,
    seedAlgoAsset,
    seedAlgorandAccountState,
    setupTestDatabase,
    teardownTestDatabase,
} = await import('@test-utils/database-setup')
const { createQueryClientWrapper } = await import('@test-utils/render')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const { findEnabledByTestId, isElementDisabled } =
    await import('@test-utils/rnw')
const { seedAlgo25Signer } = await import('@test-utils/signing-review')
const { useButtonPanel } =
    await import('@modules/accounts/components/ButtonPanel/useButtonPanel')
const { useAssetActionButtons } =
    await import('@modules/assets/components/holdings/AssetActionButtons/useAssetActionButtons')
const { capabilityRequirementForDeeplink } =
    await import('@modules/deeplink/capability-policy')
const { useCapabilityCheck } = await import('@hooks/useCapability')
const { SigningOverlays } = await import('@modules/signing/shell')
const { SwapForm } = await import('@modules/swap/components/SwapForm')
const { SwapConfirmationContent } =
    await import('@modules/swap/components/SwapConfirmationContent')
const { BottomSheetIdContext } = await import('@modules/bottom-sheet')
const { SwapScreen } =
    await import('@modules/swap/screens/SwapScreen/SwapScreen')
const { useSwapExecution } =
    await import('@modules/swap/hooks/useSwapExecution')
const {
    ETH_SCOPE,
    ETHEREUM_SECOND,
    ETHEREUM_SENDER,
    seedEtherAt,
    seedEthereumAssets,
    seedSenderEther,
    RECEIVER,
    selectSender,
    SENDER,
    signWithSenderKey,
    TOKEN,
} = await import('./__fixtures__/ethereum-send')
const {
    ALGORAND_MAINNET_CAIP2,
    mockEthereumSwapOrder,
    spyOnSwapSubmissionAndReports,
    SWAP_ORDER_ID,
} = await import('./__fixtures__/swapRouter')

const ETH_ASSET = evmChainOf('ethereum').nativeAsset.assetId

const evmContext: ChainContext = {
    getScope: () => ETH_SCOPE,
    getEndpoints: () => ({ mainnet: [RPC_URL] }),
    getPeraBackend: () => ({
        baseUrl: '',
        services: new Set(),
        isChainRefused: false,
    }),
    timeouts: { readMs: 1000, submitMs: 1000 },
    kms: kmsCore,
}

// Runs the registered adapter's swap against the fixture node at RPC_URL.
const runOnFixtureNode = () => {
    const registered = swapChainAdapters.get('ethereum')
    const adapter = createEvmSwapAdapter(evmContext, evmChainOf('ethereum'))
    vi.spyOn(registered, 'executeSwap').mockImplementation(adapter.executeSwap)
    vi.spyOn(registered, 'estimateSourceCost').mockImplementation(
        adapter.estimateSourceCost,
    )
}

const swapAsset = (
    scope: typeof ETH_SCOPE | typeof ALGO_SCOPE,
    assetId: string,
    unitName: string,
    decimals: number,
) => ({
    assetId,
    ref: { ...scope, assetId },
    name: unitName,
    unitName,
    decimals,
    verificationTier: 'verified',
    crossChainAssetGroup: null,
})

const ethereumQuote = (overrides: Partial<SwapQuote>): SwapQuote =>
    ({
        quoteId: 'quote-eth-1',
        provider: 'xo',
        routeKind: 'single-chain',
        amountOut: new Decimal(1),
        minimumAmountOut: new Decimal(1),
        amountInUsdValue: null,
        amountOutUsdValue: null,
        fees: [],
        priceImpact: null,
        expiresAt: null,
        fetchedAt: Date.now(),
        depositAddress: null,
        ...overrides,
    }) as SwapQuote

const tokenToEtherQuote = (): SwapQuote =>
    ethereumQuote({
        request: {
            sourceAsset: { ...ETH_SCOPE, assetId: TOKEN },
            destinationAsset: { ...ETH_SCOPE, assetId: ETH_ASSET },
            sourceAmount: new Decimal(TOKEN_UNITS.toString()),
            sourceAddress: SENDER,
            destinationAddress: SENDER,
            slippage: null,
        },
        assetIn: swapAsset(ETH_SCOPE, TOKEN, 'USDC', 6),
        assetOut: swapAsset(ETH_SCOPE, ETH_ASSET, 'ETH', 18),
        amountIn: new Decimal(TOKEN_UNITS.toString()),
    } as Partial<SwapQuote>)

const etherToAlgoQuote = (algoAddress: string): SwapQuote =>
    ethereumQuote({
        routeKind: 'cross-chain',
        request: {
            sourceAsset: { ...ETH_SCOPE, assetId: ETH_ASSET },
            destinationAsset: { ...ALGO_SCOPE, assetId: '0' },
            sourceAmount: new Decimal(WEI.toString()),
            sourceAddress: SENDER,
            destinationAddress: algoAddress,
            slippage: null,
        },
        assetIn: swapAsset(ETH_SCOPE, ETH_ASSET, 'ETH', 18),
        assetOut: swapAsset(ALGO_SCOPE, '0', 'ALGO', 6),
        amountIn: new Decimal(WEI.toString()),
    } as Partial<SwapQuote>)

const routerAsset = (assetId: string, unitName: string, decimals: number) => ({
    asset_id: assetId,
    name: unitName,
    unit_name: unitName,
    fraction_decimals: decimals,
    logo: null,
    verification_tier: 'verified',
    cross_chain_asset_group: null,
})

type RouterFee = {
    kind: 'pera' | 'network' | 'provider'
    asset_id: string
    amount: string
    usd_value: Nullable<string>
}

const tokenToEtherOffer = {
    quote_id: 'quote-eth-1',
    aggregator: 'xo-v4',
    provider: 'xo',
    source_asset: routerAsset(
        `eip155:1/erc20:${TOKEN.toLowerCase()}`,
        'USDC',
        6,
    ),
    destination_asset: routerAsset('eip155:1/slip44:60', 'ETH', 18),
    source_amount: TOKEN_UNITS.toString(),
    destination_amount_expected: '5000000000000000',
    destination_amount_minimum: '4900000000000000',
    source_amount_usd_value: null as Nullable<string>,
    destination_amount_usd_value: null as Nullable<string>,
    fees: [] as RouterFee[],
    funding_method: 'wallet_transaction',
    expires_at: null,
    deposit_address: null,
    extras: null as Nullable<{ price_impact: string }>,
}

const routerOrder = (status: SwapStatus) => ({
    order_id: SWAP_ORDER_ID,
    aggregator: 'xo-v4',
    provider: 'xo',
    status,
    funding_method: 'wallet_transaction',
    source_account: null,
    destination_account: null,
    source_asset: null,
    destination_asset: null,
    source_amount: null,
    destination_amount_expected: null,
    destination_amount_minimum: null,
    destination_amount_received: null,
    source_amount_usd_value: null,
    destination_amount_usd_value: null,
    transactions: [],
    created_at: '2026-10-01T10:00:00Z',
    updated_at: '2026-10-01T10:00:00Z',
    expires_at: null,
})

const APPROVE_TX = encodeUnsignedEvmCall(
    TOKEN,
    encodeErc20Approve(ROUTER, TOKEN_UNITS),
)
const TOKEN_SWAP_TX = encodeUnsignedEvmCall(ROUTER, SWAP_DATA)
const XO_DEPOSIT_ADDRESS = '0x7f3a1c2b9d8e4f5a6b7c8d9e0f1a2b3c4d5e6f70'
const TOKEN_DEPOSIT_TX = encodeUnsignedEvmCall(
    TOKEN,
    encodeErc20Transfer(XO_DEPOSIT_ADDRESS, TOKEN_UNITS),
)
const ETHER_SWAP_TX = encodeUnsignedEvmCall(ROUTER, SWAP_DATA, WEI)
// A selector the denylist doesn't list: only a simulation can tell what it does.
const UNLISTED_BRIDGE_TX = encodeUnsignedEvmCall(ROUTER, '0x1f2a3b4c')
const HELD_TOKEN = '0x00000000000000000000000000000000000000bb'

const simulatedLoss = (assetAddress: string, amount: bigint) => ({
    asset_id: `eip155:1/erc20:${assetAddress.toLowerCase()}`,
    standard: 'erc20' as const,
    token_id: null,
    amount: (-amount).toString(),
})

const simulatedEtherGain = (amount: bigint) => ({
    asset_id: 'eip155:1/slip44:60',
    standard: 'native' as const,
    token_id: null,
    amount: amount.toString(),
})

const simulatedAllowance = (amount: bigint) => ({
    contract: TOKEN.toLowerCase(),
    spender: ROUTER.toLowerCase(),
    token_id: null,
    collection_wide: false,
    allowance: amount.toString(),
})

const lowerCased = (address?: Nullable<string>) => address?.toLowerCase()

const uint256 = (value: bigint) =>
    `0x${value.toString(16).padStart(64, '0')}` as const

/** A node that mines at once, and records what it was sent, in order. */
const fakeNode = (
    allowance = 0n,
    balance: `0x${string}` = NODE_BALANCE,
    allowanceOnceSent = allowance,
) => {
    const sent: ReturnType<typeof readRawEvmTransaction>[] = []
    server.use(
        ...evmRpcHandlers({
            rpcUrl: RPC_URL,
            responses: {
                eth_getBalance: balance,
                eth_call: () =>
                    uint256(sent.length ? allowanceOnceSent : allowance),
                eth_getTransactionCount: () => `0x${sent.length.toString(16)}`,
                eth_sendRawTransaction: params => {
                    const transaction = readRawEvmTransaction(
                        params[0] as `0x${string}`,
                    )
                    sent.push(transaction)
                    return transaction.hash
                },
                eth_getTransactionReceipt: params => {
                    const hash = params[0] as `0x${string}`
                    return sent.some(transaction => transaction.hash === hash)
                        ? evmTransactionReceipt({ transactionHash: hash })
                        : null
                },
            },
        }),
    )
    return sent
}

type HostApi = {
    execute: (quote: SwapQuote) => Promise<SwapExecutionOutcome>
    queryClient: QueryClient
}
let host: Nullable<HostApi> = null

const SwapHost = () => {
    const { execute } = useSwapExecution()
    const queryClient = useQueryClient()
    const { setPreference } = usePreferences()
    const prepared = useRef(false)
    useSwapOrderTracker()
    useEffect(() => {
        if (!prepared.current) {
            prepared.current = true
            setPreference('hasSeenTransactionRequestFAQ', true)
        }
        host = { execute, queryClient }
    }, [execute, queryClient, setPreference])
    return <SigningOverlays />
}

const SwapFormHost = () => (
    <>
        <SwapHost />
        <SwapForm scope={ETH_SCOPE} />
    </>
)

const swapDeeplinkRequirement = () =>
    capabilityRequirementForDeeplink({
        type: DeeplinkType.SWAP,
        target: { ...ETH_SCOPE },
    } as Parameters<typeof capabilityRequirementForDeeplink>[0])!

const selectTwoChainAccount = async () => {
    const signer = await seedAlgo25Signer()
    const account: WalletAccount = {
        ...signer,
        custody: ETHEREUM_SENDER.custody,
        chains: { ...signer.chains, ...ETHEREUM_SENDER.chains },
    }
    selectSender(account)
    return account
}

// Long enough for a remount's effects and their store writes to land.
const settleRender = () =>
    act(() => new Promise(resolve => setTimeout(resolve, 100)))

const startHost = async (): Promise<HostApi> => {
    renderWithNavigation(SwapHost, 'SwapHost')
    await waitFor(() => expect(host).not.toBeNull())
    return host!
}

const renderConfirmation = (quote: SwapQuote) =>
    renderWithNavigation(
        () => (
            <BottomSheetIdContext.Provider value='swap-confirmation'>
                <SwapConfirmationContent
                    scope={ETH_SCOPE}
                    quote={quote}
                    canChooseProvider={false}
                />
            </BottomSheetIdContext.Provider>
        ),
        'SwapConfirmation',
    )

/** These offers have neither a price impact nor USD values, so they are acknowledged before confirming. */
const acknowledgePriceImpact = async () =>
    fireEvent.click(
        await screen.findByTestId(
            'swap-confirm-price-impact-acknowledge',
            undefined,
            FORM_TIMEOUT,
        ),
    )

/** Takes a token swap from the real form as far as the open confirmation. */
const openConfirmation = async (offer = tokenToEtherOffer) => {
    selectSender(ETHEREUM_SENDER)
    await seedSenderEther('10000000000000000000')
    await insertAssetHolding({
        accountAddress: SENDER,
        assetId: TOKEN,
        scope: ETH_SCOPE,
        amount: new Decimal('100000000'),
    })
    useSwapsStore.getState().setFromAsset(TOKEN)
    useSwapsStore.getState().setToAsset(ETH_ASSET)
    server.use(mockCreateSwapQuotes({ response: { results: [offer] } }))
    mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
    spyOnSwapSubmissionAndReports()
    renderWithNavigation(SwapFormHost, 'SwapFormHost')
    await waitFor(() => expect(host).not.toBeNull())

    fireEvent.change(await screen.findByTestId('swap-pay-input'), {
        target: { value: '12.5' },
    })
    fireEvent.click(await findEnabledByTestId('swap-button', FORM_TIMEOUT))
}

/** Takes the token → ether form to a typed amount, with no quote route stubbed. */
const typeAmountOnTokenToEtherForm = async () => {
    selectSender(ETHEREUM_SENDER)
    await seedSenderEther('10000000000000000000')
    await insertAssetHolding({
        accountAddress: SENDER,
        assetId: TOKEN,
        scope: ETH_SCOPE,
        amount: new Decimal('100000000'),
    })
    useSwapsStore.getState().setFromAsset(TOKEN)
    useSwapsStore.getState().setToAsset(ETH_ASSET)
}

const renderFormAndType = async () => {
    renderWithNavigation(SwapFormHost, 'SwapFormHost')
    await waitFor(() => expect(host).not.toBeNull())
    fireEvent.change(await screen.findByTestId('swap-pay-input'), {
        target: { value: '12.5' },
    })
}

describe('Flow: Swap from an Ethereum account', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })
    beforeEach(async () => {
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        await seedEthereumAssets()
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useAccountChainStateStore.getState().resetState()
        useSwapTrackingStore.getState().resetState()
        useSwapsStore.getState().resetState()
        await useRemoteConfigStore.persist.rehydrate()
        vi.spyOn(kmsCore, 'sign').mockImplementation(signWithSenderKey)
        runOnFixtureNode()
        server.use(...peraEvmSimulationHandlers({ baseUrl: PERA_URL }))
    })
    afterEach(() => {
        host = null
        vi.restoreAllMocks()
        useRemoteConfigStore.getState().resetState()
    })

    it('Given an ERC-20 with no allowance, when the swap runs, then the approval is signed and sent first, then the swap, and both are reported', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
        const { reports } = spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(sent.map(({ to }) => lowerCased(to))).toEqual(
            [TOKEN, ROUTER].map(lowerCased),
        )
        expect(sent.map(({ nonce }) => nonce)).toEqual([0, 1])
        await waitFor(() => expect(reports).toHaveLength(1))
        expect(reports[0]).toEqual({
            status: 'sent',
            transactions: [
                {
                    chain: 'eip155:1',
                    tx_hash: sent[0].hash,
                    purpose: 'approval',
                },
                {
                    chain: 'eip155:1',
                    tx_hash: sent[1].hash,
                    purpose: 'swap',
                },
            ],
        })
    })

    it('Given an ERC-20 swap confirmed on the form, when it lands, then both transactions are sent and balances go stale', async () => {
        const sent = fakeNode()
        await openConfirmation()
        // Another account's entry: nothing observes it, so the mark stays readable.
        const balanceKey = getAccountBalancesQueryKey(RECEIVER, ETH_SCOPE)
        // Test clients default to gcTime 0, which would drop this unobserved entry.
        host!.queryClient.setQueryDefaults(balanceKey, { gcTime: Infinity })
        host!.queryClient.setQueryData(balanceKey, { seeded: true })

        await acknowledgePriceImpact()
        fireEvent.click(
            await findEnabledByTestId('swap-confirm-slide', FORM_TIMEOUT),
        )

        await waitFor(() => expect(sent).toHaveLength(2), FORM_TIMEOUT)
        expect(sent.map(({ to }) => lowerCased(to))).toEqual(
            [TOKEN, ROUTER].map(lowerCased),
        )
        await waitFor(
            () =>
                expect(
                    host!.queryClient.getQueryState(balanceKey)?.isInvalidated,
                ).toBe(true),
            FORM_TIMEOUT,
        )
    })

    it('Given too little ether for the estimated network fee, when the confirmation opens, then it warns and can still be confirmed', async () => {
        fakeNode(0n, '0x1')
        await openConfirmation()

        expect(
            await screen.findByTestId(
                'swap-confirm-insufficient-fee',
                undefined,
                FORM_TIMEOUT,
            ),
        ).toBeTruthy()
        await acknowledgePriceImpact()
        expect(
            isElementDisabled(screen.getByTestId('swap-confirm-slide')),
        ).toBe(false)
    })

    it('Given a network fee above 10% of the swap, when the confirmation opens, then it warns about the fee and can still be confirmed', async () => {
        fakeNode()
        await openConfirmation({
            ...tokenToEtherOffer,
            source_amount_usd_value: '1',
            fees: [
                {
                    kind: 'network',
                    asset_id: 'eip155:1/slip44:60',
                    amount: '1000000000000000',
                    usd_value: '5',
                },
            ],
        })

        expect(
            await screen.findByTestId(
                'swap-confirm-high-network-fee',
                undefined,
                FORM_TIMEOUT,
            ),
        ).toBeTruthy()
        expect(screen.queryByTestId('swap-confirm-insufficient-fee')).toBeNull()
    })

    it.each([
        ['a very high', { price_impact: '0.12' }],
        ['no', null],
    ])(
        'Given a quote with %s price impact, when the confirmation opens, then nothing can be confirmed until it is acknowledged',
        async (_, extras) => {
            const sent = fakeNode()
            await openConfirmation({ ...tokenToEtherOffer, extras })

            expect(
                await screen.findByTestId(
                    'swap-confirm-warning',
                    undefined,
                    FORM_TIMEOUT,
                ),
            ).toBeTruthy()
            const slide = screen.getByTestId('swap-confirm-slide')
            expect(isElementDisabled(slide)).toBe(true)
            fireEvent.click(slide)
            await settleRender()
            expect(sent).toHaveLength(0)

            await acknowledgePriceImpact()
            fireEvent.click(
                await findEnabledByTestId('swap-confirm-slide', FORM_TIMEOUT),
            )

            await waitFor(() => expect(sent).toHaveLength(2), FORM_TIMEOUT)
        },
    )

    it('Given no price impact and a small USD loss, when the confirmation opens, then there is nothing to acknowledge', async () => {
        fakeNode()
        await openConfirmation({
            ...tokenToEtherOffer,
            source_amount_usd_value: '12.5',
            destination_amount_usd_value: '12.4',
        })

        expect(
            await findEnabledByTestId('swap-confirm-slide', FORM_TIMEOUT),
        ).toBeTruthy()
        expect(screen.queryByTestId('swap-confirm-warning')).toBeNull()
    })

    it('Given no price impact and a large USD loss, when the confirmation opens, then it shows the loss and sends only once acknowledged', async () => {
        const sent = fakeNode()
        await openConfirmation({
            ...tokenToEtherOffer,
            source_amount_usd_value: '12.5',
            destination_amount_usd_value: '10',
        })

        const warning = await screen.findByTestId(
            'swap-confirm-warning',
            undefined,
            FORM_TIMEOUT,
        )
        expect(warning.textContent).toContain('swap.quote.usd_loss_warning 20')
        const slide = screen.getByTestId('swap-confirm-slide')
        expect(isElementDisabled(slide)).toBe(true)
        fireEvent.click(slide)
        await settleRender()
        expect(sent).toHaveLength(0)

        await acknowledgePriceImpact()
        fireEvent.click(
            await findEnabledByTestId('swap-confirm-slide', FORM_TIMEOUT),
        )

        await waitFor(() => expect(sent).toHaveLength(2), FORM_TIMEOUT)
    })

    it('Given a normal price impact, when the confirmation opens, then there is nothing to acknowledge', async () => {
        fakeNode()
        await openConfirmation({
            ...tokenToEtherOffer,
            extras: { price_impact: '0.003' },
        })

        expect(
            await findEnabledByTestId('swap-confirm-slide', FORM_TIMEOUT),
        ).toBeTruthy()
        expect(screen.queryByTestId('swap-confirm-warning')).toBeNull()
    })

    it('Given the router says the amount is too small, when the quote is refused, then the form names the minimum, offers neither Swap nor Retry, and Use minimum fills it', async () => {
        await typeAmountOnTokenToEtherForm()
        server.use(
            mockCreateSwapQuotes({
                response: {
                    error: 'Amount too low',
                    code: 'amount_too_low',
                    source_amount_minimum: '2000',
                },
                status: 422,
            }),
        )

        await renderFormAndType()

        const error = await screen.findByTestId(
            'swap_quote_error',
            undefined,
            FORM_TIMEOUT,
        )
        expect(error.textContent).toContain('swap.quote.amount_too_low')
        expect(screen.queryByTestId('swap-button')).toBeNull()
        expect(screen.queryByTestId('swap-quote-retry')).toBeNull()

        fireEvent.click(screen.getByTestId('swap-quote-use-minimum'))

        await waitFor(() =>
            expect(
                (screen.getByTestId('swap-pay-input') as HTMLInputElement)
                    .value,
            ).toBe('0.002'),
        )
    })

    it('Given the route is switched off, when the user taps Retry after it returns, then the error clears and the swap can be confirmed', async () => {
        await typeAmountOnTokenToEtherForm()
        server.use(
            mockCreateSwapQuotes({
                response: {
                    error: 'Route unavailable',
                    code: 'route_unavailable',
                },
                status: 503,
            }),
        )

        await renderFormAndType()

        const retry = await screen.findByTestId(
            'swap-quote-retry',
            undefined,
            FORM_TIMEOUT,
        )
        expect(screen.getByText('swap.quote.quote_error')).toBeTruthy()
        server.use(
            mockCreateSwapQuotes({
                response: { results: [tokenToEtherOffer] },
            }),
        )
        fireEvent.click(retry)

        await findEnabledByTestId('swap-button', FORM_TIMEOUT)
        expect(screen.queryByTestId('swap_quote_error')).toBeNull()
    })

    it('Given the router answers with no offers, when the form quotes, then it says no route was found', async () => {
        await typeAmountOnTokenToEtherForm()
        server.use(mockCreateSwapQuotes({ response: { results: [] } }))

        await renderFormAndType()

        const error = await screen.findByTestId(
            'swap_quote_error',
            undefined,
            FORM_TIMEOUT,
        )
        expect(error.textContent).toBe('swap.quote.no_route')
    })

    it('Given no amount typed, when the form opens, then the receive fiat line shows a zero instead of ---', async () => {
        await typeAmountOnTokenToEtherForm()

        renderWithNavigation(SwapFormHost, 'SwapFormHost')
        await waitFor(() => expect(host).not.toBeNull())

        const fiat = await screen.findByTestId(
            'swap-receive-fiat-value',
            undefined,
            FORM_TIMEOUT,
        )
        expect(fiat.textContent).toContain('0.00')
        expect(fiat.textContent).not.toContain('---')
    })

    it('Given a quote with no fiat value, when the receive amount fills, then the receive fiat line is hidden', async () => {
        await typeAmountOnTokenToEtherForm()
        server.use(
            mockCreateSwapQuotes({
                response: { results: [tokenToEtherOffer] },
            }),
        )

        await renderFormAndType()

        await waitFor(
            () =>
                expect(
                    screen.getByTestId('swap-receive-amount').textContent,
                ).not.toBe('0.00'),
            FORM_TIMEOUT,
        )
        // The price lookup starts once the amount fills; wait for its skeleton to go so a null line means hidden.
        await waitFor(
            () =>
                expect(
                    screen.queryByTestId('swap-receive-fiat-value-skeleton'),
                ).toBeNull(),
            FORM_TIMEOUT,
        )
        expect(screen.queryByTestId('swap-receive-fiat-value')).toBeNull()
        expect(screen.queryByText('---')).toBeNull()
    })

    it('Given an account on two chains, when it picks an Ethereum asset in the pay picker, then the form moves to Ethereum and stays there', async () => {
        await selectTwoChainAccount()
        await seedSenderEther('10000000000000000000')
        await insertAssetHolding({
            accountAddress: SENDER,
            assetId: TOKEN,
            scope: ETH_SCOPE,
            amount: new Decimal('100000000'),
        })
        fakeNode()
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(
            await screen.findByTestId(
                'swap-pay-asset-selector',
                {},
                FORM_TIMEOUT,
            ),
        )
        const namedRow = await screen.findByTestId(
            `asset-list-item-ethereum-${TOKEN}`,
            {},
            FORM_TIMEOUT,
        )
        expect(
            within(namedRow).getByTestId('chain_avatar_badge_ethereum'),
        ).toBeTruthy()
        fireEvent.click(
            await screen.findByTestId(
                'swap_from_chain_filter_ethereum',
                {},
                FORM_TIMEOUT,
            ),
        )
        fireEvent.click(
            await screen.findByTestId(
                `asset-list-item-${TOKEN}`,
                {},
                FORM_TIMEOUT,
            ),
        )

        await waitFor(
            () =>
                expect(useSwapsStore.getState().sourceChainId).toBe('ethereum'),
            FORM_TIMEOUT,
        )
        await settleRender()
        expect(useSwapsStore.getState().sourceChainId).toBe('ethereum')
        expect(useSwapsStore.getState().fromAsset).toBe(TOKEN)
    })

    it('Given two accounts holding the same token, when the user picks it and chooses the second account, then the swap pays from that account with the token and Home keeps its account', async () => {
        const second = ETHEREUM_SECOND
        useAccountsStore.getState().setAccounts([ETHEREUM_SENDER, second])
        useAccountsStore.getState().setSelectedAccountId(ETHEREUM_SENDER.id)
        await seedSenderEther('10000000000000000000')
        await seedEtherAt(RECEIVER, '10000000000000000000')
        for (const [accountAddress, amount] of [
            [SENDER, '100000000'],
            [RECEIVER, '250000000'],
        ]) {
            await insertAssetHolding({
                accountAddress,
                assetId: TOKEN,
                scope: ETH_SCOPE,
                amount: new Decimal(amount),
            })
        }
        fakeNode()
        // Ethereum's default receive asset is the token, which the pay picker leaves out.
        useSwapsStore.getState().setFromAsset(ETH_ASSET)
        useSwapsStore.getState().setToAsset(ETH_ASSET)
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(await screen.findByTestId('swap-pay-asset-selector'))
        const row = await screen.findByTestId(`asset-list-item-${TOKEN}`)
        expect(row.textContent).toContain('350')
        expect(
            within(row).getByTestId('swap-from-holder-label').textContent,
        ).toBe('swap.asset_selection.total_across_accounts')
        fireEvent.click(row)
        expect(
            await screen.findByTestId('swap_source_account_header-title'),
        ).toBeTruthy()
        expect(
            screen.getByTestId(`swap_source_account_${ETHEREUM_SENDER.id}`)
                .textContent,
        ).toContain('100')
        const secondCard = screen.getByTestId(
            `swap_source_account_${second.id}`,
        )
        expect(secondCard.textContent).toContain('250')
        fireEvent.click(secondCard)

        await waitFor(() =>
            expect(useSwapsStore.getState().accountId).toBe(second.id),
        )
        await settleRender()
        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'ethereum',
            fromAsset: TOKEN,
            pairAccountId: second.id,
        })
        expect(useAccountsStore.getState().selectedAccountId).toBe(
            ETHEREUM_SENDER.id,
        )
        const balance = (await screen.findByTestId('swap-pay-balance'))
            .textContent
        expect(balance).toContain('250')
        expect(balance).not.toContain('350')
        expect(screen.getByTestId('swap_account_pill').textContent).toContain(
            'Second',
        )
    })

    it("Given only another account holds the token, when Swap From opens, then the row names that account, and picking it moves the swap there at that account's balance while Home keeps its account", async () => {
        const second = ETHEREUM_SECOND
        useAccountsStore.getState().setAccounts([ETHEREUM_SENDER, second])
        useAccountsStore.getState().setSelectedAccountId(ETHEREUM_SENDER.id)
        await seedSenderEther('10000000000000000000')
        await seedEtherAt(RECEIVER, '10000000000000000000')
        await insertAssetHolding({
            accountAddress: RECEIVER,
            assetId: TOKEN,
            scope: ETH_SCOPE,
            amount: new Decimal('250000000'),
        })
        fakeNode()
        // Ethereum's default receive asset is the token, which the pay picker leaves out.
        useSwapsStore.getState().setFromAsset(ETH_ASSET)
        useSwapsStore.getState().setToAsset(ETH_ASSET)
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(await screen.findByTestId('swap-pay-asset-selector'))
        const row = await screen.findByTestId(`asset-list-item-${TOKEN}`)
        expect(row.textContent).toContain('250')
        expect(
            within(row).getByTestId('swap-from-holder-label').textContent,
        ).toBe('Second')
        fireEvent.click(row)

        await waitFor(() =>
            expect(useSwapsStore.getState()).toMatchObject({
                accountId: second.id,
                pairAccountId: second.id,
                fromAsset: TOKEN,
            }),
        )
        await settleRender()
        expect(
            screen.queryByTestId('swap_source_account_header-title'),
        ).toBeNull()
        expect(
            (await screen.findByTestId('swap-pay-balance')).textContent,
        ).toContain('250')
        expect(screen.getByTestId('swap_account_pill').textContent).toContain(
            'Second',
        )
        expect(useAccountsStore.getState().selectedAccountId).toBe(
            ETHEREUM_SENDER.id,
        )
    })

    it("Given an account with no ALGO while another account holds ALGO, when Swap From opens, then the ALGO row names that account, and picking it moves the swap there at that account's ALGO balance while Home keeps its account", async () => {
        const algoHolder = await selectTwoChainAccount()
        const second = ETHEREUM_SECOND
        const algoAddress = algoHolder.chains.algorand!.address
        await seedAlgorandAccountState({
            accountAddress: algoAddress,
            scope: ALGO_SCOPE,
            nativeBalance: new Decimal(2_353_100),
        })
        await insertAssetHolding({
            accountAddress: algoAddress,
            assetId: '0',
            scope: ALGO_SCOPE,
            amount: new Decimal(2_353_100),
        })
        await seedEtherAt(RECEIVER, '10000000000000000000')
        useAccountsStore.getState().setAccounts([algoHolder, second])
        useAccountsStore.getState().setSelectedAccountId(second.id)
        fakeNode()
        useSwapsStore.getState().setFromAsset(ETH_ASSET)
        useSwapsStore.getState().setToAsset(ETH_ASSET)
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(await screen.findByTestId('swap-pay-asset-selector'))
        const row = await screen.findByTestId('asset-list-item-algorand-0')
        expect(row.textContent).toContain('2.3531')
        expect(
            within(row).getByTestId('swap-from-holder-label').textContent,
        ).toBe(algoHolder.name)
        fireEvent.click(row)

        await waitFor(() =>
            expect(useSwapsStore.getState()).toMatchObject({
                accountId: algoHolder.id,
                sourceChainId: 'algorand',
                fromAsset: '0',
            }),
        )
        await settleRender()
        expect(
            (await screen.findByTestId('swap-pay-balance')).textContent,
        ).toContain('2.3531')
        expect(screen.getByTestId('swap_account_pill').textContent).toContain(
            algoHolder.name,
        )
        expect(useAccountsStore.getState().selectedAccountId).toBe(second.id)
    })

    it('Given an account on two chains swapping ALGO into ETH on its own Ethereum address, when it taps flip, then the swap pays ETH on Ethereum into ALGO on Algorand and quotes the carried amount', async () => {
        await selectTwoChainAccount()
        await seedSenderEther('10000000000000000000')
        fakeNode()
        useSwapsStore.getState().setFromAsset('0')
        useSwapsStore.getState().setToAsset(ETH_ASSET, ETH_SCOPE)
        const quoteRequests: Array<Record<string, string>> = []
        server.use(
            http.post(`*${SWAP_ROUTER_PATH}quotes/`, async ({ request }) => {
                const body = (await request.json()) as Record<string, string>
                quoteRequests.push(body)
                const isEthSource = body.source_asset_id.startsWith('eip155')
                return HttpResponse.json({
                    results: [
                        {
                            ...tokenToEtherOffer,
                            source_asset: routerAsset(
                                body.source_asset_id,
                                isEthSource ? 'ETH' : 'ALGO',
                                isEthSource ? 18 : 6,
                            ),
                            destination_asset: routerAsset(
                                body.destination_asset_id,
                                isEthSource ? 'ALGO' : 'ETH',
                                isEthSource ? 6 : 18,
                            ),
                            source_amount: body.source_amount,
                            destination_amount_expected: isEthSource
                                ? '400000'
                                : '2500000000000000',
                            destination_amount_minimum: null,
                        },
                    ],
                })
            }),
        )
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.change(await screen.findByTestId('swap-pay-input'), {
            target: { value: '1' },
        })
        await waitFor(
            () =>
                expect(
                    screen.getByTestId('swap-receive-amount').textContent,
                ).toBe('0.0025'),
            FORM_TIMEOUT,
        )
        fireEvent.click(screen.getByTestId('swap-flip-button'))

        await waitFor(
            () =>
                expect(
                    (screen.getByTestId('swap-pay-input') as HTMLInputElement)
                        .value,
                ).toBe('0.0025'),
            FORM_TIMEOUT,
        )
        await waitFor(
            () =>
                expect(quoteRequests.at(-1)).toMatchObject({
                    source_asset_id: expect.stringMatching(/^eip155:/),
                    source_amount: '2500000000000000',
                }),
            FORM_TIMEOUT,
        )
        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'ethereum',
            fromAsset: ETH_ASSET,
            toAsset: '0',
            toAssetScope: ALGO_SCOPE,
        })
    })

    it('Given an Ethereum asset with no Algorand pairs, when Swap To shows the Algorand chip, then it explains why and moves the swap to Algorand', async () => {
        await selectTwoChainAccount()
        await seedSenderEther('10000000000000000000')
        await insertAssetHolding({
            accountAddress: SENDER,
            assetId: TOKEN,
            scope: ETH_SCOPE,
            amount: new Decimal('100000000'),
        })
        fakeNode()
        useSwapsStore.getState().setSourceChainId('ethereum')
        useSwapsStore.getState().setFromAsset(TOKEN)
        useSwapsStore.getState().setToAsset(ETH_ASSET)
        server.use(
            mockSwapPairs({
                response: {
                    results: [
                        {
                            kind: 'token',
                            asset: routerAsset('eip155:1/slip44:60', 'ETH', 18),
                        },
                    ],
                },
            }),
        )
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(
            await screen.findByTestId('swap-receive-asset-selector'),
        )
        fireEvent.click(
            await screen.findByTestId('swap_to_chain_filter_algorand'),
        )
        await screen.findByTestId('swap_to_cross_network_empty')
        fireEvent.click(
            await screen.findByTestId('swap_to_switch_network_button'),
        )

        await waitFor(() =>
            expect(useSwapsStore.getState().sourceChainId).toBe('algorand'),
        )
        await settleRender()
        expect(useSwapsStore.getState().sourceChainId).toBe('algorand')
        expect(useSwapsStore.getState().fromAsset).toBe('0')
    })

    it('Given an Ethereum asset whose pairs list Ethereum tokens first, when Swap To shows the Algorand chip, then it lists the Algorand assets the asset reaches', async () => {
        await selectTwoChainAccount()
        await seedSenderEther('10000000000000000000')
        await insertAssetHolding({
            accountAddress: SENDER,
            assetId: TOKEN,
            scope: ETH_SCOPE,
            amount: new Decimal('100000000'),
        })
        fakeNode()
        useSwapsStore.getState().setSourceChainId('ethereum')
        useSwapsStore.getState().setFromAsset(TOKEN)
        useSwapsStore.getState().setToAsset(ETH_ASSET)
        server.use(
            mockSwapPairs({
                q: `${ALGORAND_MAINNET_CAIP2}/`,
                response: {
                    results: [
                        {
                            kind: 'token',
                            asset: routerAsset(
                                `${ALGORAND_MAINNET_CAIP2}/asa:31566704`,
                                'USDC',
                                6,
                            ),
                        },
                    ],
                },
            }),
            mockSwapPairs({
                response: {
                    next: 'page-2',
                    results: [
                        {
                            kind: 'token',
                            asset: routerAsset('eip155:1/slip44:60', 'ETH', 18),
                        },
                    ],
                },
            }),
        )
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(
            await screen.findByTestId('swap-receive-asset-selector'),
        )
        fireEvent.click(
            await screen.findByTestId('swap_to_chain_filter_algorand'),
        )

        await screen.findByTestId('swap-asset-item-algorand-31566704')
        expect(screen.queryByTestId('swap_to_cross_network_empty')).toBeNull()
    })

    it('Given the pairs request fails, when Swap To opens, then it shows the error with Retry, and Retry lists the tokens once the router answers', async () => {
        await selectTwoChainAccount()
        await seedSenderEther('10000000000000000000')
        fakeNode()
        useSwapsStore.getState().setSourceChainId('ethereum')
        useSwapsStore.getState().setFromAsset(ETH_ASSET)
        server.use(
            mockSwapPairs({
                response: { error: 'unavailable', code: 'unavailable' },
                status: 500,
            }),
        )
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(
            await screen.findByTestId('swap-receive-asset-selector'),
        )
        await screen.findByTestId('swap_to_load_error')
        server.use(
            mockSwapPairs({
                response: {
                    results: [
                        {
                            kind: 'token',
                            asset: routerAsset(
                                `eip155:1/erc20:${TOKEN.toLowerCase()}`,
                                'USDC',
                                6,
                            ),
                        },
                    ],
                },
            }),
        )
        fireEvent.click(await screen.findByTestId('swap_to_retry_button'))

        await screen.findByTestId(`swap-asset-item-${TOKEN}`)
        expect(screen.queryByTestId('swap_to_load_error')).toBeNull()
    })

    it('Given an allowance that covers the amount, when the swap runs, then only the swap is sent', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode(TOKEN_UNITS)
        mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
        spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(sent.map(({ to }) => lowerCased(to))).toEqual([
            lowerCased(ROUTER),
        ])
    })

    // The first order is past its deadline, as one is when its approval mines
    // slowly. The re-quote puts a live order in its place.
    const expireFirstOrderThenReQuote = (fees: RouterFee[] = []) => {
        mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX], {
            expiresAt: new Date(Date.now() - 1000).toISOString(),
        })
        const orders = { created: 0 }
        server.use(
            mockCreateSwapQuotes({
                response: {
                    results: [
                        {
                            ...tokenToEtherOffer,
                            quote_id: 'quote-eth-2',
                            fees,
                        },
                    ],
                },
            }),
        )
        server.use(
            http.post(`*${SWAP_ROUTER_PATH}quotes/`, () => {
                mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
                server.use(
                    http.post(`*${SWAP_ROUTER_PATH}orders/`, () => {
                        orders.created += 1
                        return undefined
                    }),
                )
                return undefined
            }),
        )
        return orders
    }

    it('Given an order that expires while its approval is mined, when the swap runs, then it is quoted again and the swap goes out with no second approval', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode(0n, NODE_BALANCE, TOKEN_UNITS)
        const { reports } = spyOnSwapSubmissionAndReports()
        const orders = expireFirstOrderThenReQuote()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(orders.created).toBe(1)
        expect(sent.map(({ to }) => lowerCased(to))).toEqual(
            [TOKEN, ROUTER].map(lowerCased),
        )
        expect(sent.map(({ nonce }) => nonce)).toEqual([0, 1])
        await waitFor(() => expect(reports).toHaveLength(2))
        expect(reports).toEqual(
            expect.arrayContaining([
                { status: 'cancelled' },
                {
                    status: 'sent',
                    transactions: [
                        {
                            chain: 'eip155:1',
                            tx_hash: sent[1].hash,
                            purpose: 'swap',
                        },
                    ],
                },
            ]),
        )
    })

    it('Given an order that expires while its approval is mined and a lower price since, when the swap runs, then only the approval is sent and the user is asked again', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode(0n, NODE_BALANCE, TOKEN_UNITS)
        const { reports } = spyOnSwapSubmissionAndReports()
        const orders = expireFirstOrderThenReQuote()

        const outcome = await api.execute({
            ...tokenToEtherQuote(),
            minimumAmountOut: new Decimal(
                tokenToEtherOffer.destination_amount_minimum,
            ).plus(1),
        })

        expect(outcome).toEqual({ kind: 'stale-quote', isApprovalSent: true })
        expect(orders.created).toBe(0)
        expect(sent.map(({ to }) => lowerCased(to))).toEqual([
            lowerCased(TOKEN),
        ])
        await waitFor(() => expect(reports).toEqual([{ status: 'cancelled' }]))
    })

    it('Given an order that expires while its approval is mined and a provider fee since, when the swap runs, then only the approval is sent and the user is told the fees went up', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode(0n, NODE_BALANCE, TOKEN_UNITS)
        const { reports } = spyOnSwapSubmissionAndReports()
        const orders = expireFirstOrderThenReQuote([
            {
                kind: 'provider',
                asset_id: 'eip155:1/slip44:60',
                amount: '1000000000000000',
                usd_value: null,
            },
        ])

        const outcome = await api.execute({
            ...tokenToEtherQuote(),
            minimumAmountOut: new Decimal(
                tokenToEtherOffer.destination_amount_minimum,
            ),
        })

        expect(outcome).toEqual({
            kind: 'stale-quote',
            isApprovalSent: true,
            hasHigherFee: true,
        })
        expect(orders.created).toBe(0)
        expect(sent.map(({ to }) => lowerCased(to))).toEqual([
            lowerCased(TOKEN),
        ])
        await waitFor(() => expect(reports).toEqual([{ status: 'cancelled' }]))
    })

    it('Given XO answers a token swap with one transfer to its deposit address, when the swap runs, then only that transfer is sent and the order is tracked until payout', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        mockEthereumSwapOrder([TOKEN_DEPOSIT_TX])
        const { reports } = spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: true })
        expect(sent.map(({ to }) => lowerCased(to))).toEqual([
            lowerCased(TOKEN),
        ])
        await waitFor(() => expect(reports).toHaveLength(1))
        expect(reports[0]).toEqual({
            status: 'sent',
            transactions: [
                { chain: 'eip155:1', tx_hash: sent[0].hash, purpose: 'swap' },
            ],
        })
        expect(useSwapTrackingStore.getState().orders[SWAP_ORDER_ID]).toEqual(
            expect.objectContaining({
                sourceScope: ETH_SCOPE,
                destinationScope: ETH_SCOPE,
                status: 'pending',
            }),
        )
    })

    it('Given an order whose swap calls the token being swapped, when the swap runs, then nothing is signed and the order is cancelled', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        mockEthereumSwapOrder([encodeUnsignedEvmCall(TOKEN, SWAP_DATA)])
        const { reports } = spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toMatchObject({
            kind: 'error',
            phase: 'prepare',
            title: 'swap.execution.failed_title.prepare',
            message: 'swap.execution.quote_mismatch_single_body',
        })
        expect(sent).toEqual([])
        expect(kmsCore.sign).not.toHaveBeenCalled()
        await waitFor(() => expect(reports).toEqual([{ status: 'cancelled' }]))
    })

    it('Given an order through a call the denylist does not list that burns another held token, when the swap runs, then the simulation refuses it, nothing is signed and the order is cancelled', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        server.use(
            ...peraEvmSimulationHandlers({
                baseUrl: PERA_URL,
                simulation: simulationSuccessResponse([
                    simulatedLoss(TOKEN, TOKEN_UNITS),
                    simulatedLoss(HELD_TOKEN, 5n),
                ]),
            }),
        )
        mockEthereumSwapOrder([UNLISTED_BRIDGE_TX])
        const { reports } = spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toMatchObject({
            kind: 'error',
            phase: 'prepare',
            title: 'swap.execution.failed_title.prepare',
            message: 'swap.execution.simulation_refused_single_body',
        })
        expect(sent).toEqual([])
        expect(kmsCore.sign).not.toHaveBeenCalled()
        await waitFor(() => expect(reports).toEqual([{ status: 'cancelled' }]))
    })

    it('Given an approval then a swap that both simulate within the swap, when the swap runs, then the swap is simulated only once the approval is sent', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        const simulated: Array<{ to: string; sentBefore: number }> = []
        server.use(
            ...peraEvmSimulationHandlers({
                baseUrl: PERA_URL,
                simulation: ({ to }) => {
                    simulated.push({ to, sentBefore: sent.length })
                    return to.toLowerCase() === TOKEN.toLowerCase()
                        ? simulationSuccessResponse(
                              [],
                              [simulatedAllowance(TOKEN_UNITS)],
                          )
                        : simulationSuccessResponse(
                              [
                                  simulatedLoss(TOKEN, TOKEN_UNITS),
                                  simulatedEtherGain(1n),
                              ],
                              [simulatedAllowance(0n)],
                          )
                },
            }),
        )
        mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
        spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(sent).toHaveLength(2)
        expect(
            simulated.map(({ to, sentBefore }) => [lowerCased(to), sentBefore]),
        ).toEqual([
            [lowerCased(TOKEN), 0],
            [lowerCased(ROUTER), 1],
        ])
    })

    it('Given an approval then a swap that simulates taking more of the token, when the swap runs, then only the approval is sent and the order is cancelled', async () => {
        selectSender(ETHEREUM_SENDER)
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        server.use(
            ...peraEvmSimulationHandlers({
                baseUrl: PERA_URL,
                simulation: ({ to }) =>
                    to.toLowerCase() === TOKEN.toLowerCase()
                        ? simulationSuccessResponse(
                              [],
                              [simulatedAllowance(TOKEN_UNITS)],
                          )
                        : simulationSuccessResponse([
                              simulatedLoss(TOKEN, 2n * TOKEN_UNITS),
                          ]),
            }),
        )
        mockEthereumSwapOrder([APPROVE_TX, TOKEN_SWAP_TX])
        const { reports } = spyOnSwapSubmissionAndReports()

        const outcome = await api.execute(tokenToEtherQuote())

        expect(outcome).toMatchObject({
            kind: 'error',
            phase: 'prepare',
            title: 'swap.execution.failed_title.swap',
            message:
                'swap.execution.simulation_refused_after_approval_single_body',
        })
        expect(sent.map(({ to }) => lowerCased(to))).toEqual([
            lowerCased(TOKEN),
        ])
        await waitFor(() => expect(reports).toEqual([{ status: 'cancelled' }]))
    })

    it("Given ether swapped into the account's own Algorand address, when the swap runs, then the order is tracked until completed", async () => {
        const account = await selectTwoChainAccount()
        useSwapsStore.getState().setSourceChainId('ethereum')
        await seedSenderEther('10000000000000000000')
        const api = await startHost()
        const sent = fakeNode()
        mockEthereumSwapOrder([ETHER_SWAP_TX])
        spyOnSwapSubmissionAndReports()
        server.use(mockFetchSwapOrder({ order: routerOrder('in_progress') }))

        const algoAddress = account.chains.algorand?.address ?? ''
        const outcome = await api.execute(etherToAlgoQuote(algoAddress))

        expect(outcome).toEqual({ kind: 'success', isPaidOutLater: false })
        expect(sent[0].value).toBe(WEI)
        expect(useSwapTrackingStore.getState().orders[SWAP_ORDER_ID]).toEqual(
            expect.objectContaining({
                sourceAddress: SENDER,
                destinationAddress: algoAddress,
                sourceScope: ETH_SCOPE,
                destinationScope: ALGO_SCOPE,
            }),
        )

        server.use(mockFetchSwapOrder({ order: routerOrder('completed') }))
        await api.queryClient.refetchQueries({ queryKey: ['swaps', 'order'] })

        await waitFor(() =>
            expect(
                useSwapTrackingStore.getState().orders[SWAP_ORDER_ID].status,
            ).toBe('completed'),
        )
    })

    it('Given a cross-chain quote, when the confirmation opens, then it names the route and the later payout and leaves out what the provider does not report', async () => {
        const account = await selectTwoChainAccount()
        useSwapsStore.getState().setSourceChainId('ethereum')
        await seedSenderEther('10000000000000000000')
        fakeNode()
        renderConfirmation(
            etherToAlgoQuote(account.chains.algorand?.address ?? ''),
        )

        expect(await screen.findByTestId('swap-confirm-route')).toBeTruthy()
        expect(screen.getByTestId('swap-confirm-cross-chain-note')).toBeTruthy()
        expect(screen.queryByTestId('swap-confirm-provider-fee')).toBeNull()
    })

    it('Given an account on two chains swapping from Ethereum, when the confirmation opens, then the header shows its Ethereum address, not its Algorand one', async () => {
        const account = await selectTwoChainAccount()
        useSwapsStore.getState().setSourceChainId('ethereum')
        await seedSenderEther('10000000000000000000')
        fakeNode()
        const algorandAddress = account.chains.algorand?.address ?? ''
        renderConfirmation(etherToAlgoQuote(algorandAddress))

        const header = await screen.findByTestId('swap-confirm')
        await within(header).findByText(
            addressCodecs.get(ETH_SCOPE.chainId).truncate(SENDER),
        )
        expect(
            within(header).queryByText(
                addressCodecs.get('algorand').truncate(algorandAddress),
            ),
        ).toBeNull()
    })

    it('Given no override, then an Ethereum account can reach swap', () => {
        selectSender(ETHEREUM_SENDER)
        panelAccount.current = ETHEREUM_SENDER

        const { result: buttons } = renderHook(
            () => useAssetActionButtons(ETHEREUM_SENDER, 'ethereum'),
            { wrapper: createQueryClientWrapper() },
        )
        const { result: panel } = renderHook(() => useButtonPanel(), {
            wrapper: createQueryClientWrapper(),
        })

        const { result: isDeeplinkAllowed } = renderHook(
            () => useCapabilityCheck(),
            { wrapper: createQueryClientWrapper() },
        )

        expect(buttons.current.canSwap).toBe(true)
        expect(panel.current.canSwap).toBe(true)
        expect(isDeeplinkAllowed.current(swapDeeplinkRequirement())).toBe(true)
    })

    it('updates existing Swap source eligibility when Pera services are switched off and back on', () => {
        selectSender(ETHEREUM_SENDER)
        const { result } = renderHook(() => useSwapSourceChainsResolver(), {
            wrapper: createQueryClientWrapper(),
        })
        expect(result.current(ETHEREUM_SENDER)).toEqual(['ethereum'])

        const key = chainOverridesKey('ethereum')
        const { setConfigOverride } = useRemoteConfigStore.getState()
        act(() => setConfigOverride(key, JSON.stringify({ enabled: false })))
        expect(result.current(ETHEREUM_SENDER)).toEqual([])

        act(() => setConfigOverride(key, JSON.stringify({ enabled: true })))
        expect(result.current(ETHEREUM_SENDER)).toEqual(['ethereum'])
    })

    it('Given the remote override turns swap off, then an Ethereum account has no way into it', () => {
        useRemoteConfigStore
            .getState()
            .setConfigOverride(
                chainOverridesKey('ethereum'),
                JSON.stringify({ capabilities: { swap: false } }),
            )
        selectSender(ETHEREUM_SENDER)
        panelAccount.current = ETHEREUM_SENDER

        const { result: signers } = renderHook(() => useSwapSigningAccounts(), {
            wrapper: createQueryClientWrapper(),
        })
        const { result: isDeeplinkAllowed } = renderHook(
            () => useCapabilityCheck(),
            { wrapper: createQueryClientWrapper() },
        )
        const { result: buttons } = renderHook(
            () => useAssetActionButtons(ETHEREUM_SENDER, 'ethereum'),
            { wrapper: createQueryClientWrapper() },
        )

        const { result: panel } = renderHook(() => useButtonPanel(), {
            wrapper: createQueryClientWrapper(),
        })

        expect(signers.current).toEqual([])
        expect(buttons.current.canSwap).toBe(false)
        expect(panel.current.canSwap).toBe(false)
        expect(getProvider().chains.capabilities('ethereum').swap).toBe(false)
        expect(isDeeplinkAllowed.current(swapDeeplinkRequirement())).toBe(false)
    })
})
