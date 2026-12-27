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
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { getAddress, type Hex } from 'viem'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    isIntegrityRequiredError,
    logger,
    PeraNetworkError,
} from '@perawallet/wallet-core-shared'
import { useHeldListedTokensStore } from '@perawallet/wallet-core-accounts'
import { endDatabaseSessions } from '@perawallet/wallet-core-database'
import { createEthereumAccountStateOps } from '../account-state'
import type { WhitelistItemResponse } from '../../assets/api/schema'
import {
    nativeWhitelistItem,
    unknownAssetItem,
} from '../../assets/api/msw-handlers'
import { peraEvmHandlers } from '../msw-handlers'
import {
    erc20CallResponder,
    EvmRpcErrorFixture,
    evmRpcHandlers,
    type Erc20Fixture,
    type EvmRpcResponder,
} from '../../blockchain/msw-handlers'
import {
    TEST_PERA_URL,
    TEST_RPC_URL,
    testChainContext,
} from '../../__tests__/context'
import { ETHEREUM, POLYGON } from '../../__tests__/evm-chains'

vi.mock('@perawallet/wallet-core-config', async importOriginal =>
    (await import('../../__tests__/pera-backend')).withEthereumPeraBackend(
        importOriginal,
        ['nfts'],
    ),
)

const storedHoldings = vi.hoisted(() => ({ ids: [] as string[] }))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    getAccountHeldAssets: vi.fn(async () =>
        storedHoldings.ids.map(assetId => ({ assetId, scope: SCOPE })),
    ),
}))

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const ADDRESS: Hex = '0x00000000000000000000000000000000000000aa'
const HOLDER = getAddress(ADDRESS)
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const BROKEN = '0x00000000000000000000000000000000000000cc'
const NO_CODE = '0x00000000000000000000000000000000000000dd'
const SHORT = '0x00000000000000000000000000000000000000ee'
const HINT = { priorChainState: undefined }

const listed = (address: string): WhitelistItemResponse => {
    const caip19 = `eip155:1/erc20:${address.toLowerCase()}`
    return {
        ...unknownAssetItem(caip19),
        type: 'erc20',
        fraction_decimals: 6,
        is_swappable: true,
        is_fundable: false,
    }
}

const token = (balance: bigint): Erc20Fixture => ({
    name: 'Token',
    symbol: 'TKN',
    decimals: 6,
    totalSupply: 10n ** 12n,
    balances: { [HOLDER]: balance },
})

const rpcAtBlock = (
    block: Hex,
    ethCall: EvmRpcResponder<'eth_call'> = erc20CallResponder({}),
) =>
    evmRpcHandlers({
        rpcUrl: TEST_RPC_URL,
        responses: {
            eth_blockNumber: block,
            eth_getBalance: '0x1',
            eth_call: ethCall,
        },
    })

const whitelist = (...addresses: string[]) =>
    peraEvmHandlers({
        baseUrl: TEST_PERA_URL,
        whitelist: { 1: [nativeWhitelistItem(1), ...addresses.map(listed)] },
    })

const server = setupServer()

type RpcCall = { method: string; params: unknown[] }

// Answers nothing, so every request still reaches the RPC fixtures; install it
// after them, since server.use puts the newest handler first.
const recordRpcCalls = (): RpcCall[] => {
    const calls: RpcCall[] = []
    server.use(
        http.post(TEST_RPC_URL, async ({ request }) => {
            const body: unknown = await request.clone().json()
            calls.push(...((Array.isArray(body) ? body : [body]) as RpcCall[]))
            return undefined
        }),
    )
    return calls
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
    server.resetHandlers()
    storedHoldings.ids = []
    useHeldListedTokensStore.getState().resetState()
})
afterAll(() => server.close())

describe('fetchAccountState token holdings', () => {
    it('appends non-zero whitelisted balances after the native holding', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({
                    [USDC]: token(9_007_199_254_740_993n),
                    [DAI]: token(0n),
                }),
            ),
            ...whitelist(USDC, DAI),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
        expect(state.holdings[1]!.amount.toFixed()).toBe('9007199254740993')
        expect(state.holdings[1]!.native).toBeUndefined()
        expect(state.observedCursor).toBe(100)
    })

    it('leaves out a token whose balance read reverts', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(5n) })),
            ...whitelist(BROKEN, USDC),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
    })

    it('leaves out a token whose call succeeds with no or truncated return data', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({
                    [NO_CODE]: { ...token(5n), noCode: true },
                    [SHORT]: { ...token(5n), shortReturn: true },
                    [USDC]: token(5n),
                }),
            ),
            ...whitelist(NO_CODE, SHORT, USDC),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
    })

    it('reads the holdings of the usable whitelist rows when others are not', async () => {
        const row = listed(DAI)
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({ [USDC]: token(5n), [DAI]: token(7n) }),
            ),
            http.get(`${TEST_PERA_URL}/api/v3/evm/:chainId/tokens/`, () =>
                HttpResponse.json({
                    results: [
                        nativeWhitelistItem(1),
                        {
                            ...row,
                            asset_id: `eip155:1/erc721:${BROKEN}`,
                            type: 'erc721',
                        },
                        { ...row, asset_id: 'eip155:1/erc20:not-an-address' },
                        { ...row, verification_tier: 'trusted' },
                        listed(USDC),
                    ],
                }),
            ),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
    })

    it('rejects the whole read when the whitelist results is not a list', async () => {
        server.use(
            ...rpcAtBlock('0x64'),
            http.get(`${TEST_PERA_URL}/api/v3/evm/:chainId/tokens/`, () =>
                HttpResponse.json({ results: null }),
            ),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.fetchAccountState(ADDRESS, SCOPE, HINT),
        ).rejects.toThrow()
    })

    it('reads every balance in one call pinned to the read block', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({ [USDC]: token(5n), [DAI]: token(7n) }),
            ),
            ...whitelist(USDC, DAI),
        )
        const calls = recordRpcCalls()
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        const ethCalls = calls.filter(call => call.method === 'eth_call')
        expect(ethCalls).toHaveLength(1)
        expect(ethCalls[0]!.params[1]).toBe('0x64')
    })

    it('makes no balance call when the whitelist lists no tokens', async () => {
        const calls: unknown[] = []
        server.use(
            ...rpcAtBlock('0x64', params => {
                calls.push(params)
                return '0x'
            }),
            ...peraEvmHandlers({ baseUrl: TEST_PERA_URL }),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native'])
        expect(calls).toEqual([])
    })

    it('reads the native holding only, with no backend request or balance call, without the assets service', async () => {
        const calls: unknown[] = []
        server.use(
            ...rpcAtBlock('0x64', params => {
                calls.push(params)
                return '0x'
            }),
        )
        const ctx = testChainContext()
        const ops = createEthereumAccountStateOps(ctx, ETHEREUM)

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native'])
        expect(state.observedCursor).toBe(100)
        expect(calls).toEqual([])
    })

    it('rejects the whole read when the whitelist request fails', async () => {
        server.use(
            ...rpcAtBlock('0x64'),
            ...peraEvmHandlers({ baseUrl: TEST_PERA_URL, whitelist: 422 }),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.fetchAccountState(ADDRESS, SCOPE, HINT),
        ).rejects.toBeInstanceOf(PeraNetworkError)
    })

    it.each([401, 403])(
        'reads the native balance and stored tokens when the backend refuses the token list with %i',
        async status => {
            storedHoldings.ids = ['native', USDC]
            server.use(
                ...rpcAtBlock(
                    '0x64',
                    erc20CallResponder({ [USDC]: token(60n) }),
                ),
                ...peraEvmHandlers({
                    baseUrl: TEST_PERA_URL,
                    whitelist: status,
                }),
            )
            const ops = createEthereumAccountStateOps(
                testChainContext({ services: ['assets'] }),
                ETHEREUM,
            )

            const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

            expect(
                state.holdings.map(h => [h.assetId, h.amount.toFixed()]),
            ).toEqual([
                ['native', '1'],
                [USDC, '60'],
            ])
            expect(state.unrefreshedHoldings?.fungibles?.error).toMatchObject({
                status,
            })
        },
    )

    it('reads the native balance and stored tokens when the extension holds no token for the list', async () => {
        const { config } = await import('@perawallet/wallet-core-config')
        const saved = {
            webIntegrityBearerEnabled: config.webIntegrityBearerEnabled,
            backendAPIKey: config.backendAPIKey,
        }
        storedHoldings.ids = ['native', USDC]
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(60n) })),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        try {
            Object.assign(config, {
                webIntegrityBearerEnabled: true,
                backendAPIKey: '',
            })
            const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

            expect(
                state.holdings.map(h => [h.assetId, h.amount.toFixed()]),
            ).toEqual([
                ['native', '1'],
                [USDC, '60'],
            ])
            expect(
                isIntegrityRequiredError(
                    state.unrefreshedHoldings?.fungibles?.error,
                ),
            ).toBe(true)
        } finally {
            Object.assign(config, saved)
        }
    })

    it('rejects the whole read when the balance call fails', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                new EvmRpcErrorFixture(-32_000, 'header not found'),
            ),
            ...whitelist(USDC),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.fetchAccountState(ADDRESS, SCOPE, HINT),
        ).rejects.toThrow()
    })
})

describe('fetchAccountState on Polygon', () => {
    it('never reads or holds the native-coin mirror 0x…1010 as a token, even when stored or added', async () => {
        const mirror = '0x0000000000000000000000000000000000001010'
        storedHoldings.ids = [mirror, USDC]
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({ [USDC]: token(5n), [mirror]: token(1n) }),
            ),
            ...peraEvmHandlers({
                baseUrl: TEST_PERA_URL,
                whitelist: { 137: [nativeWhitelistItem(137), listed(USDC)] },
            }),
        )
        const calls = recordRpcCalls()
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            POLYGON,
        )

        const state = await ops.fetchAccountState(
            ADDRESS,
            { chainId: 'polygon', networkId: 'mainnet' },
            { ...HINT, addedTokenIds: [mirror] },
        )

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
        expect(state.unrefreshedHoldings).toBeUndefined()
        expect(JSON.stringify(calls)).not.toContain(mirror.slice(2))
    })
})

describe('fetchAccountState whitelist reuse', () => {
    const WHITELIST_TTL_MS = 60_000
    const OTHER: Hex = '0x00000000000000000000000000000000000000ab'

    const countedWhitelist = (statuses: number[] = []) => {
        const requests = { count: 0 }
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(5n) })),
            http.get(`${TEST_PERA_URL}/api/v3/evm/:chainId/tokens/`, () => {
                const status = statuses[requests.count] ?? 200
                requests.count += 1
                return status === 200
                    ? HttpResponse.json({
                          results: [nativeWhitelistItem(1), listed(USDC)],
                      })
                    : HttpResponse.json({}, { status })
            }),
        )
        return requests
    }

    it('shares one whitelist request between concurrent reads of the scope', async () => {
        const requests = countedWhitelist()
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const states = await Promise.all([
            ops.fetchAccountState(ADDRESS, SCOPE, HINT),
            ops.fetchAccountState(OTHER, SCOPE, HINT),
        ])

        expect(requests.count).toBe(1)
        expect(states[0].holdings.map(h => h.assetId)).toEqual(['native', USDC])
    })

    it('reuses the whitelist within the window and refetches after it', async () => {
        const requests = countedWhitelist()
        let now = 1_000_000
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
            { now: () => now },
        )

        await ops.fetchAccountState(ADDRESS, SCOPE, HINT)
        now += WHITELIST_TTL_MS - 1
        await ops.fetchAccountState(OTHER, SCOPE, HINT)
        expect(requests.count).toBe(1)

        now += 1
        await ops.fetchAccountState(ADDRESS, SCOPE, HINT)
        expect(requests.count).toBe(2)
    })

    it('retries a failed whitelist request on the next read', async () => {
        const requests = countedWhitelist([422])
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        await expect(
            ops.fetchAccountState(ADDRESS, SCOPE, HINT),
        ).rejects.toBeInstanceOf(PeraNetworkError)
        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(requests.count).toBe(2)
        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
    })
})

describe('fetchAccountState added tokens', () => {
    it('reads the balance of an added token off the list, leaving zeros to the holdings write', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({
                    [USDC]: token(0n),
                    [DAI]: token(7n),
                }),
            ),
            ...whitelist(USDC),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, {
            ...HINT,
            addedTokenIds: [USDC, DAI.toLowerCase(), 'not-an-address'],
        })

        expect(
            state.holdings.map(h => [h.assetId, h.amount.toFixed()]),
        ).toEqual([
            ['native', '1'],
            [DAI, '7'],
        ])
    })

    it('reads added tokens without the Pera token list', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [DAI]: token(3n) })),
        )
        const ops = createEthereumAccountStateOps(testChainContext(), ETHEREUM)

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, {
            ...HINT,
            addedTokenIds: [DAI],
        })

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', DAI])
    })
})

describe('fetchAccountState holdings the read had no source for', () => {
    it('keeps a stored token the missing token list cannot vouch for, but not the native holding or an added token it read', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [DAI]: token(3n) })),
        )
        const ops = createEthereumAccountStateOps(testChainContext(), ETHEREUM)

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, {
            ...HINT,
            addedTokenIds: [DAI],
        })

        expect(state.unrefreshedHoldings?.includes(USDC)).toBe(true)
        expect(state.unrefreshedHoldings?.includes(DAI)).toBe(false)
        expect(state.unrefreshedHoldings?.includes('native')).toBe(false)
        expect(state.unrefreshedHoldings?.error).toMatchObject({
            service: 'assets',
        })
        expect(state.unrefreshedHoldings?.fungibles?.includes(USDC)).toBe(true)
    })

    it('reads the balance of a stored token without the token list, so a send made while the backend is off shows', async () => {
        storedHoldings.ids = ['native', USDC, `${USDC}/7`]
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(60n) })),
        )
        const ops = createEthereumAccountStateOps(testChainContext(), ETHEREUM)

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(
            state.holdings.map(h => [h.assetId, h.amount.toFixed()]),
        ).toEqual([
            ['native', '1'],
            [USDC, '60'],
        ])
        expect(state.unrefreshedHoldings?.includes(USDC)).toBe(false)
    })

    it('keeps a stored token whose balance call fails, rather than deleting it as sold', async () => {
        storedHoldings.ids = [USDC, BROKEN]
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(60n) })),
        )
        const ops = createEthereumAccountStateOps(testChainContext(), ETHEREUM)

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
        expect(state.unrefreshedHoldings?.includes(BROKEN)).toBe(true)
        expect(state.unrefreshedHoldings?.includes(USDC)).toBe(false)
    })

    it('keeps a stored listed token whose balance call reverts or answers malformed data, with the token list on', async () => {
        storedHoldings.ids = [USDC, BROKEN, SHORT, DAI]
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({
                    [USDC]: token(60n),
                    [SHORT]: { ...token(5n), shortReturn: true },
                    [DAI]: token(0n),
                }),
            ),
            ...whitelist(USDC, BROKEN, SHORT, DAI),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.holdings.map(h => h.assetId)).toEqual(['native', USDC])
        expect(state.unrefreshedHoldings?.includes(BROKEN)).toBe(true)
        expect(state.unrefreshedHoldings?.includes(SHORT)).toBe(true)
        expect(state.unrefreshedHoldings?.includes(DAI)).toBe(false)
        expect(state.unrefreshedHoldings?.includes(USDC)).toBe(false)
        expect(state.unrefreshedHoldings?.error).toBeInstanceOf(Error)
        expect(state.unrefreshedHoldings?.error).not.toMatchObject({
            service: expect.anything(),
        })
        expect(state.unrefreshedHoldings?.fungibles).toBeUndefined()
        expect(state.unrefreshedHoldings?.collectibles).toBeUndefined()
    })

    it('keeps a stored off-list token whose balance call reverts inside a passing aggregate, with the token list on', async () => {
        storedHoldings.ids = [BROKEN]
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(1n) })),
            ...whitelist(USDC),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.unrefreshedHoldings?.includes(BROKEN)).toBe(true)
        // Kept, but a contract that fails every read must not hold the account stale.
        expect(state.unrefreshedHoldings?.fungibles).toBeUndefined()
    })

    it('warns once per token whose balance call keeps failing, naming its chain', async () => {
        storedHoldings.ids = [BROKEN]
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(1n) })),
            ...whitelist(USDC),
        )
        const warn = vi.spyOn(logger, 'warn')
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            ETHEREUM,
        )

        await ops.fetchAccountState(ADDRESS, SCOPE, HINT)
        await ops.fetchAccountState(ADDRESS, SCOPE, {
            ...HINT,
            isUserRefresh: true,
        })

        const unreadable = warn.mock.calls.filter(
            ([message]) =>
                message === 'Token balance unreadable; keeping its stored row',
        )
        expect(unreadable).toHaveLength(1)
        expect(unreadable[0]![1]).toMatchObject({
            chainId: SCOPE.chainId,
            tokenId: getAddress(BROKEN),
        })
    })

    it('does not keep a listed token it never stored when its balance call reverts', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(1n) })),
            ...whitelist(USDC, BROKEN),
        )
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.unrefreshedHoldings).toBeUndefined()
    })

    it('keeps stored NFTs when the scope has no NFT service', async () => {
        server.use(...rpcAtBlock('0x64'), ...whitelist())
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.unrefreshedHoldings?.includes(`${USDC}/1`)).toBe(true)
        expect(state.unrefreshedHoldings?.includes(USDC)).toBe(false)
        expect(state.unrefreshedHoldings?.error).toMatchObject({
            service: 'nfts',
        })
        expect(
            state.unrefreshedHoldings?.collectibles?.includes(`${USDC}/1`),
        ).toBe(true)
        expect(state.unrefreshedHoldings?.fungibles).toBeUndefined()
    })

    it('reports nothing unrefreshed while the scope has the token list and the NFT service', async () => {
        server.use(...rpcAtBlock('0x64'), ...whitelist())
        const ops = createEthereumAccountStateOps(
            testChainContext({ services: ['assets', 'nfts'] }),
            ETHEREUM,
        )

        const state = await ops.fetchAccountState(ADDRESS, SCOPE, HINT)

        expect(state.unrefreshedHoldings).toBeUndefined()
    })
})

describe('fetchAccountState held listed tokens', () => {
    const heldOf = () =>
        useHeldListedTokensStore.getState().heldListedTokens[
            'ethereum/mainnet'
        ]?.[ADDRESS] ?? []

    const read = (hint: Record<string, unknown>) =>
        createEthereumAccountStateOps(
            testChainContext({ services: ['assets'] }),
            ETHEREUM,
        ).fetchAccountState(ADDRESS, SCOPE, { ...HINT, ...hint })

    it('records a listed token with a balance and not one at zero', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({ [USDC]: token(5n), [DAI]: token(0n) }),
            ),
            ...whitelist(USDC, DAI),
        )

        await read({ isPersisted: true })

        expect(heldOf()).toEqual([USDC])
    })

    it('records nothing once the database was cleared during the read', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(5n) })),
            ...whitelist(USDC),
        )

        const pending = read({ isPersisted: true })
        await endDatabaseSessions()
        await pending

        expect(heldOf()).toEqual([])
    })

    it('never records an off-list token, however it was found', async () => {
        server.use(
            ...rpcAtBlock(
                '0x64',
                erc20CallResponder({ [USDC]: token(0n), [DAI]: token(7n) }),
            ),
            ...whitelist(USDC),
        )

        await read({ isPersisted: true, addedTokenIds: [DAI] })

        expect(heldOf()).toEqual([])
    })

    it('records nothing for a read the syncer does not persist', async () => {
        server.use(
            ...rpcAtBlock('0x64', erc20CallResponder({ [USDC]: token(5n) })),
            ...whitelist(USDC),
        )

        await read({})

        expect(heldOf()).toEqual([])
    })
})
