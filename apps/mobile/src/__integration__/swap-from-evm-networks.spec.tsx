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

// An account holding one address on Ethereum, Avalanche, BNB Chain, Polygon and
// Optimism, paying for a swap from any of them. Copy is asserted by key: this
// project renders i18n keys.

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
import { http } from 'msw'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { server } from '@test-utils/msw-server'

const ETHEREUM_RPC_URL = 'https://ethereum.rpc.test/'
const AVALANCHE_RPC_URL = 'https://avalanche.rpc.test/'
const FORM_TIMEOUT = { timeout: 8000 }

vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const withBackend = await (
        await import('@packages/chain-ethereum/src/__tests__/pera-backend')
    ).withEthereumPeraBackend(importOriginal)
    return {
        ...withBackend,
        config: {
            ...withBackend.config,
            chains: {
                enabled: [
                    'algorand',
                    'ethereum',
                    'bsc',
                    'avalanche',
                    'polygon',
                    'optimism',
                ],
                capabilities: {},
            },
        },
        chainEndpointsFor: (
            chainId: Parameters<typeof withBackend.chainEndpointsFor>[0],
        ) => {
            if (chainId === 'ethereum') {
                return {
                    mainnet: [ETHEREUM_RPC_URL],
                    sepolia: [ETHEREUM_RPC_URL],
                }
            }
            if (chainId === 'avalanche') {
                return {
                    mainnet: [AVALANCHE_RPC_URL],
                    fuji: [AVALANCHE_RPC_URL],
                }
            }
            return withBackend.chainEndpointsFor(chainId)
        },
    }
})

// The integration setup loads the Pera query client before this file's config
// mock exists, and the client reads its deployments once, so everything under
// test is loaded afresh, the test theme the setup installed included.
vi.resetModules()
vi.doMock('@test-utils/msw-server', () => ({ server }))
const { setTestTheme } = await import('@test-utils/test-theme')
const { getTheme } = await import('@theme/theme')
setTestTheme(getTheme('light'))
const { act, fireEvent, renderHook, screen, waitFor } =
    await import('@testing-library/react')
const { Decimal } = await import('decimal.js')
const {
    insertAssetHolding,
    upsertAccountChainState,
    useAccountChainStateStore,
    useAccountsStore,
} = await import('@perawallet/wallet-core-accounts')
const { nativeAssetFor, upsertAssets } =
    await import('@perawallet/wallet-core-assets')
const { evmRpcHandlers } =
    await import('@perawallet/wallet-core-chain-ethereum/test-handlers')
const { chainOverridesKey, useRemoteConfigStore } =
    await import('@perawallet/wallet-core-remote-config')
const { SWAP_ROUTER_PATH, useSwapSourceChainsResolver, useSwapsStore } =
    await import('@perawallet/wallet-core-swaps')
const { mockCreateSwapQuotes } =
    await import('@perawallet/wallet-core-swaps/test-handlers')
const { evmChainOf } = await import('@packages/chain-ethereum/src/chains/table')
const {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} = await import('@test-utils/database-setup')
const { createQueryClientWrapper } = await import('@test-utils/render')
const { renderWithNavigation } =
    await import('@test-utils/renderWithNavigation')
const { SwapScreen } =
    await import('@modules/swap/screens/SwapScreen/SwapScreen')
const {
    ETH_SCOPE,
    ETHEREUM_SENDER,
    seedEthereumAssets,
    seedSenderEther,
    selectSender,
    SENDER,
} = await import('./__fixtures__/ethereum-send')

const NEW_SOURCES = ['bsc', 'avalanche', 'polygon', 'optimism'] as const
const SOURCES = ['ethereum', ...NEW_SOURCES]

const AVAX_SCOPE = { chainId: 'avalanche', networkId: 'mainnet' } as const
const ETH_ASSET = evmChainOf('ethereum').nativeAsset.assetId
const AVAX_ASSET = evmChainOf('avalanche').nativeAsset.assetId
const AVAX_USDC = '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E'

const ACCOUNT: WalletAccount = {
    ...ETHEREUM_SENDER,
    chains: {
        ...ETHEREUM_SENDER.chains,
        ...Object.fromEntries(
            NEW_SOURCES.map(chainId => [
                chainId,
                ETHEREUM_SENDER.chains.ethereum!,
            ]),
        ),
    },
}

const WATCHED: WalletAccount = {
    ...ACCOUNT,
    custody: { kind: 'watch' },
    chains: Object.fromEntries(
        SOURCES.map(chainId => [chainId, { address: SENDER }]),
    ),
}

const seedAvalanche = async () => {
    const avax = nativeAssetFor('avalanche')
    await upsertAssets({
        items: [
            avax,
            {
                ...avax,
                assetId: AVAX_USDC,
                name: 'USD Coin',
                unitName: 'USDC',
                decimals: 6,
            },
        ],
        scope: AVAX_SCOPE,
    })
    await upsertAccountChainState({
        accountAddress: SENDER,
        scope: AVAX_SCOPE,
        nativeBalance: new Decimal('5000000000000000000'),
        chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
    })
    for (const [assetId, amount] of [
        [avax.assetId, '5000000000000000000'],
        [AVAX_USDC, '25000000'],
    ]) {
        await insertAssetHolding({
            accountAddress: SENDER,
            assetId,
            scope: AVAX_SCOPE,
            amount: new Decimal(amount),
        })
    }
}

const sourceChainsOf = (account: WalletAccount) => {
    selectSender(account)
    const { result } = renderHook(() => useSwapSourceChainsResolver(), {
        wrapper: createQueryClientWrapper(),
    })
    return () => [...result.current(account)].sort()
}

const routerAsset = (assetId: string, unitName: string) => ({
    asset_id: assetId,
    name: unitName,
    unit_name: unitName,
    fraction_decimals: 18,
    logo: null,
    verification_tier: 'verified' as const,
    cross_chain_asset_group: null,
})

const ETH_TO_AVAX_QUOTE = {
    quote_id: 'quote-1',
    aggregator: 'xo-v4' as const,
    provider: 'xo',
    source_asset: routerAsset('eip155:1/slip44:60', 'ETH'),
    destination_asset: routerAsset('eip155:43114/slip44:9000', 'AVAX'),
    source_amount: '1000000000000000000',
    destination_amount_expected: '2500000000000000000',
    destination_amount_minimum: null,
    source_amount_usd_value: null,
    destination_amount_usd_value: null,
    fees: [],
    funding_method: 'wallet_transaction' as const,
    expires_at: null,
    deposit_address: null,
    extras: null,
}

/** Answers with the ETH into AVAX quote and records every quote request. */
const serveQuotes = () => {
    const requests: Array<Record<string, string>> = []
    server.use(
        mockCreateSwapQuotes({ response: { results: [ETH_TO_AVAX_QUOTE] } }),
    )
    server.use(
        http.post(`*${SWAP_ROUTER_PATH}quotes/`, async ({ request }) => {
            requests.push(
                (await request.clone().json()) as Record<string, string>,
            )
            return undefined
        }),
    )
    return requests
}

describe('Flow: Swap from Avalanche, BNB Chain, Polygon and Optimism', () => {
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
        await seedAvalanche()
        await seedSenderEther('10000000000000000000')
        useAccountsStore.getState().setAccounts([])
        useAccountChainStateStore.getState().resetState()
        useSwapsStore.getState().resetState()
        await useRemoteConfigStore.persist.rehydrate()
        server.use(
            ...[ETHEREUM_RPC_URL, AVALANCHE_RPC_URL].flatMap(rpcUrl =>
                evmRpcHandlers({
                    rpcUrl,
                    responses: { eth_getBalance: '0x8ac7230489e80000' },
                }),
            ),
        )
    })
    afterEach(() => {
        useRemoteConfigStore.getState().resetState()
    })

    it('Given an account that can sign, then it can pay from all four networks as well as Ethereum', () => {
        const sourceChains = sourceChainsOf(ACCOUNT)

        expect(sourceChains()).toEqual([...SOURCES].sort())
    })

    it('Given a watch account on the same networks, then it can pay from none of them', () => {
        const sourceChains = sourceChainsOf(WATCHED)

        expect(sourceChains()).toEqual([])
    })

    it.each(NEW_SOURCES)(
        'Given remote config turns swap off on %s, then only that network drops out',
        chainId => {
            const sourceChains = sourceChainsOf(ACCOUNT)

            act(() =>
                useRemoteConfigStore
                    .getState()
                    .setConfigOverride(
                        chainOverridesKey(chainId),
                        JSON.stringify({ capabilities: { swap: false } }),
                    ),
            )

            expect(sourceChains()).toEqual(
                SOURCES.filter(source => source !== chainId).sort(),
            )
        },
    )

    it('Given ETH being swapped into AVAX, when the user taps flip, then the swap pays AVAX on Avalanche into ETH on Ethereum', async () => {
        selectSender(ACCOUNT)
        useSwapsStore.getState().setFromAsset(ETH_ASSET)
        useSwapsStore.getState().setToAsset(AVAX_ASSET, AVAX_SCOPE)
        const quoteRequests = serveQuotes()
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.change(await screen.findByTestId('swap-pay-input'), {
            target: { value: '1' },
        })
        await waitFor(
            () =>
                expect(
                    screen.getByTestId('swap-receive-amount').textContent,
                ).toBe('2.5'),
            FORM_TIMEOUT,
        )
        fireEvent.click(screen.getByTestId('swap-flip-button'))

        await waitFor(
            () =>
                expect(quoteRequests.at(-1)?.source_asset_id).toMatch(
                    /^eip155:43114\//,
                ),
            FORM_TIMEOUT,
        )
        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'avalanche',
            fromAsset: AVAX_ASSET,
            toAsset: ETH_ASSET,
            toAssetScope: ETH_SCOPE,
        })
    })

    it('Given holdings on Avalanche, when Swap From opens, then it lists them and offers an Avalanche chip', async () => {
        selectSender(ACCOUNT)
        renderWithNavigation(SwapScreen, 'Swap')

        fireEvent.click(
            await screen.findByTestId(
                'swap-pay-asset-selector',
                {},
                FORM_TIMEOUT,
            ),
        )

        for (const assetId of [AVAX_ASSET, AVAX_USDC]) {
            expect(
                await screen.findByTestId(
                    `asset-list-item-avalanche-${assetId}`,
                    {},
                    FORM_TIMEOUT,
                ),
            ).toBeTruthy()
        }
        expect(
            screen.getByTestId('swap_from_chain_filter_avalanche'),
        ).toBeTruthy()
    })
})
