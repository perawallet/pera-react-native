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
import type { Hex } from 'viem'
import type {
    ChainContext,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import { createEthereumAccountStateOps } from '../account-state'
import { SHOULD_REFRESH_PATH } from '../endpoints'
import { peraEvmHandlers, type ShouldRefreshRequest } from '../msw-handlers'
import {
    EvmRpcErrorFixture,
    evmRpcHandlers,
} from '../../blockchain/msw-handlers'
import { PERA_URL } from '../../__tests__/pera-backend'
import { BASE, ETHEREUM, evmScopeOf } from '../../__tests__/evm-chains'
import { testChainContext } from '../../__tests__/context'

vi.mock('@perawallet/wallet-core-config', async importOriginal =>
    (await import('../../__tests__/pera-backend')).withEthereumPeraBackend(
        importOriginal,
    ),
)

const RPC_URL = 'https://mainnet.rpc.test/'
const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const ADDRESS: Hex = '0x00000000000000000000000000000000000000aa'

const contextWith = (services: readonly string[] = []): ChainContext => ({
    getScope: () => SCOPE,
    getEndpoints: () => ({ mainnet: [RPC_URL] }),
    getPeraBackend: () => ({ baseUrl: PERA_URL, services: new Set(services) }),
    timeouts: { readMs: 1_000, submitMs: 1_000 },
    kms: {} as ChainContext['kms'],
})

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('createEthereumAccountStateOps', () => {
    describe('fetchAccountState', () => {
        it('reads balance and latest nonce at one block, and the pending nonce', async () => {
            const balanceTags: unknown[] = []
            const nonceTags: unknown[] = []
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: {
                        eth_blockNumber: '0x10',
                        eth_getBalance: ([, tag]) => {
                            balanceTags.push(tag)
                            return '0xde0b6b3a7640000'
                        },
                        eth_getTransactionCount: ([, tag]) => {
                            nonceTags.push(tag)
                            return tag === 'pending' ? '0x9' : '0x7'
                        },
                    },
                }),
            )

            const state = await createEthereumAccountStateOps(
                contextWith(),
                ETHEREUM,
            ).fetchAccountState(ADDRESS, SCOPE, { priorChainState: undefined })

            expect(balanceTags).toEqual(['0x10'])
            expect(nonceTags.sort()).toEqual(['0x10', 'pending'])
            expect(state.chainState).toEqual({
                family: 'evm',
                nonce: { latest: 7, pending: 9 },
                tokenList: 'unavailable',
            })
            expect(state.nativeBalanceBaseUnits.toFixed()).toBe(
                '1000000000000000000',
            )
            expect(state.holdings).toEqual([
                {
                    assetId: 'native',
                    amount: state.nativeBalanceBaseUnits,
                },
            ])
            expect(state.observedCursor).toBe(16)
        })

        it('keeps wei precision past 2^53', async () => {
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    // 123456789.123456789123456789 ETH.
                    responses: { eth_getBalance: '0x661efdf2e3b19f7c045f15' },
                }),
            )

            const state = await createEthereumAccountStateOps(
                contextWith(),
                ETHEREUM,
            ).fetchAccountState(ADDRESS, SCOPE, { priorChainState: undefined })

            expect(state.nativeBalanceBaseUnits.toFixed()).toBe(
                '123456789123456789123456789',
            )
        })
    })

    describe('accountExists', () => {
        it('counts a spent-out account with a nonce as existing', async () => {
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: {
                        eth_getBalance: '0x0',
                        eth_getTransactionCount: '0x1',
                    },
                }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(),
                    ETHEREUM,
                ).accountExists(ADDRESS, SCOPE),
            ).resolves.toBe(true)
        })
    })

    describe('checkActivity', () => {
        const OTHER: Hex = '0x00000000000000000000000000000000000000bb'

        it('leaves an address whose read failed out of the map when another address answered', async () => {
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: {
                        eth_getBalance: params =>
                            String(params[0]).toLowerCase() === OTHER
                                ? new EvmRpcErrorFixture(-32_000, 'flaky')
                                : '0x1',
                        eth_getTransactionCount: '0x0',
                    },
                }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(),
                    ETHEREUM,
                ).checkActivity([ADDRESS, OTHER], SCOPE),
            ).resolves.toEqual(new Map([[ADDRESS, true]]))
        })

        it('rejects when no address in the batch could be read', async () => {
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: {
                        eth_getBalance: new EvmRpcErrorFixture(
                            -32_000,
                            'offline',
                        ),
                        eth_getTransactionCount: '0x0',
                    },
                }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(),
                    ETHEREUM,
                ).checkActivity([ADDRESS, OTHER], SCOPE),
            ).rejects.toThrow()
        })
    })

    describe('fetchChangeSignal over JSON-RPC', () => {
        it('never moves the cursor back when the node lags behind it', async () => {
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x5' },
                }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(),
                    ETHEREUM,
                ).fetchChangeSignal([ADDRESS], SCOPE, 10),
            ).resolves.toEqual({ changed: false, cursor: 10 })
        })
    })

    describe('fetchChangeSignal when the token list comes back', () => {
        const setup = () => {
            let services: readonly string[] = []
            const ctx: ChainContext = {
                ...contextWith(),
                getPeraBackend: () => ({
                    baseUrl: PERA_URL,
                    services: new Set(services),
                }),
            }
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x64' },
                }),
                ...peraEvmHandlers({
                    baseUrl: PERA_URL,
                    blockFollowing: { refresh: false },
                }),
            )
            return {
                ops: createEthereumAccountStateOps(ctx, ETHEREUM),
                backOn: () => {
                    services = ['blockFollowing', 'assets']
                },
            }
        }

        it('reports a change after even a single read made without the list, until a pass with it has caught up', async () => {
            const { ops, backOn } = setup()
            await ops.fetchAccountState(ADDRESS, SCOPE, {
                priorChainState: undefined,
            })
            backOn()

            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 100),
            ).resolves.toEqual({ changed: true, cursor: 100 })

            await ops.fetchAccountState(ADDRESS, SCOPE, {
                priorChainState: undefined,
            })

            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 100),
            ).resolves.toEqual({ changed: false, cursor: 100 })
        })

        it('keeps reporting a change while the first pass with the list fails', async () => {
            const { ops, backOn } = setup()
            await ops.fetchAccountState(ADDRESS, SCOPE, {
                priorChainState: undefined,
            })
            backOn()
            server.use(
                ...peraEvmHandlers({
                    baseUrl: PERA_URL,
                    whitelist: 502,
                }),
            )
            await expect(
                ops.fetchAccountState(ADDRESS, SCOPE, {
                    priorChainState: undefined,
                }),
            ).rejects.toBeDefined()

            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 100),
            ).resolves.toEqual({ changed: true, cursor: 100 })
        })

        it('keeps reporting a change for an account whose read failed in a later batch, though an earlier batch of the scope succeeded', async () => {
            const OTHER: Hex = '0x00000000000000000000000000000000000000bb'
            const { ops, backOn } = setup()
            await ops.fetchAccountState(ADDRESS, SCOPE, {
                priorChainState: undefined,
            })
            await ops.fetchAccountState(OTHER, SCOPE, {
                priorChainState: undefined,
            })
            backOn()
            server.use(
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: {
                        eth_blockNumber: '0x64',
                        eth_getTransactionCount: params =>
                            (params[0] as string).toLowerCase() === OTHER
                                ? new EvmRpcErrorFixture(-32_000, 'node down')
                                : '0x1',
                    },
                }),
                ...peraEvmHandlers({ baseUrl: PERA_URL }),
            )

            await ops.fetchAccountState(ADDRESS, SCOPE, {
                priorChainState: undefined,
            })
            await expect(
                ops.fetchAccountState(OTHER, SCOPE, {
                    priorChainState: undefined,
                }),
            ).rejects.toBeDefined()

            await expect(
                ops.fetchChangeSignal([ADDRESS, OTHER], SCOPE, 100),
            ).resolves.toEqual({ changed: true, cursor: 100 })
            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 100),
            ).resolves.toEqual({ changed: false, cursor: 100 })
        })

        it('answers from the backend for a scope that never read without the list', async () => {
            const { ops, backOn } = setup()
            backOn()

            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 100),
            ).resolves.toEqual({ changed: false, cursor: 100 })
        })
    })

    describe('fetchChangeSignal pacing without block following', () => {
        const BASE_SCOPE = evmScopeOf(BASE)
        const headAt = (head: () => number) =>
            evmRpcHandlers({
                rpcUrl: RPC_URL,
                responses: {
                    eth_blockNumber: () => `0x${head().toString(16)}`,
                },
            })
        const baseOps = () =>
            createEthereumAccountStateOps(
                testChainContext({ chain: BASE }),
                BASE,
            )

        it('runs one account pass for two ticks 3 seconds apart on a 2-second chain', async () => {
            let head = 115
            server.use(...headAt(() => head))
            const ops = baseOps()

            const first = await ops.fetchChangeSignal(
                [ADDRESS],
                BASE_SCOPE,
                100,
            )
            // 3 seconds later: one or two more blocks.
            head = 117
            const second = await ops.fetchChangeSignal(
                [ADDRESS],
                BASE_SCOPE,
                first.cursor,
            )

            expect(first).toEqual({ changed: true, cursor: 115 })
            expect(second).toEqual({ changed: false, cursor: 115 })
        })

        it('keeps the cursor on a 2-second chain until the head is 30 seconds of blocks past it', async () => {
            let head = 114
            server.use(...headAt(() => head))
            const ops = baseOps()

            await expect(
                ops.fetchChangeSignal([ADDRESS], BASE_SCOPE, 100),
            ).resolves.toEqual({ changed: false, cursor: 100 })

            head = 115
            await expect(
                ops.fetchChangeSignal([ADDRESS], BASE_SCOPE, 100),
            ).resolves.toEqual({ changed: true, cursor: 115 })
        })

        it('waits 30 seconds of blocks on a 12-second chain too, rounding up to 3 blocks', async () => {
            let head = 12
            server.use(...headAt(() => head))
            const ops = createEthereumAccountStateOps(contextWith(), ETHEREUM)

            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 10),
            ).resolves.toEqual({ changed: false, cursor: 10 })

            head = 13
            await expect(
                ops.fetchChangeSignal([ADDRESS], SCOPE, 10),
            ).resolves.toEqual({ changed: true, cursor: 13 })
        })
    })

    describe('fetchChangeSignal over Pera block following', () => {
        const signalWith = (
            cursor: number | null,
            addresses: string[] = [ADDRESS],
        ) =>
            createEthereumAccountStateOps(
                contextWith(['blockFollowing']),
                ETHEREUM,
            ).fetchChangeSignal(addresses, SCOPE, cursor)

        it('sends the CAIP-2 chain, the addresses and the cursor to the scope backend', async () => {
            const requests: ShouldRefreshRequest[] = []
            server.use(
                ...peraEvmHandlers({
                    baseUrl: PERA_URL,
                    blockFollowing: request => {
                        requests.push(request)
                        return { refresh: true, round: 42 }
                    },
                }),
            )

            await signalWith(40)

            expect(requests).toEqual([
                {
                    chain: 'eip155:1',
                    account_addresses: [ADDRESS],
                    last_refreshed_round: 40,
                },
            ])
        })

        it('takes the tip as the cursor on a refresh', async () => {
            server.use(
                ...peraEvmHandlers({
                    blockFollowing: { refresh: true, round: 42 },
                }),
            )

            await expect(signalWith(40)).resolves.toEqual({
                changed: true,
                cursor: 42,
            })
        })

        it('never moves the cursor back when the tip is behind it', async () => {
            server.use(
                ...peraEvmHandlers({
                    blockFollowing: { refresh: true, round: 30 },
                }),
            )

            await expect(signalWith(40)).resolves.toEqual({
                changed: true,
                cursor: 40,
            })
        })

        it('keeps the cursor when nothing changed', async () => {
            server.use(
                ...peraEvmHandlers({ blockFollowing: { refresh: false } }),
            )

            await expect(signalWith(40)).resolves.toEqual({
                changed: false,
                cursor: 40,
            })
        })

        describe('on a fail-open refresh without a round', () => {
            const failOpenAtHead = (head: Hex) =>
                server.use(
                    ...peraEvmHandlers({ blockFollowing: { refresh: true } }),
                    ...evmRpcHandlers({
                        rpcUrl: RPC_URL,
                        responses: { eth_blockNumber: head },
                    }),
                )

            it('keeps the cursor until the head is far enough past it', async () => {
                failOpenAtHead('0x2a')

                await expect(signalWith(40)).resolves.toEqual({
                    changed: false,
                    cursor: 40,
                })
            })

            it('reports a change and takes the head once it is far enough past the cursor', async () => {
                failOpenAtHead('0x2b')

                await expect(signalWith(40)).resolves.toEqual({
                    changed: true,
                    cursor: 43,
                })
            })
        })

        it('seeds a never-synced cursor from the RPC head when the backend gives no round', async () => {
            server.use(
                ...peraEvmHandlers({ blockFollowing: { refresh: true } }),
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x30' },
                }),
            )

            await expect(signalWith(null)).resolves.toEqual({
                changed: true,
                cursor: 48,
            })
        })

        it('reports a never-synced scope as changed even when the backend says no refresh', async () => {
            server.use(
                ...peraEvmHandlers({ blockFollowing: { refresh: false } }),
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x30' },
                }),
            )

            await expect(signalWith(null)).resolves.toEqual({
                changed: true,
                cursor: 48,
            })
        })

        it('makes no backend request for no addresses and keeps the cursor', async () => {
            const requests: ShouldRefreshRequest[] = []
            server.use(
                ...peraEvmHandlers({
                    blockFollowing: request => {
                        requests.push(request)
                        return { refresh: true, round: 42 }
                    },
                }),
            )

            await expect(signalWith(40, [])).resolves.toEqual({
                changed: false,
                cursor: 40,
            })
            expect(requests).toEqual([])
        })

        it('seeds a never-synced cursor from the RPC head for no addresses, without a backend request', async () => {
            const requests: ShouldRefreshRequest[] = []
            server.use(
                ...peraEvmHandlers({
                    blockFollowing: request => {
                        requests.push(request)
                        return { refresh: true, round: 42 }
                    },
                }),
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x30' },
                }),
            )

            await expect(signalWith(null, [])).resolves.toEqual({
                changed: true,
                cursor: 48,
            })
            expect(requests).toEqual([])
        })

        it('splits more than 1000 addresses into chunks and combines the answers', async () => {
            const addresses: Hex[] = Array.from(
                { length: 1001 },
                (_, i): Hex => `0x${i.toString(16).padStart(40, '0')}`,
            )
            const sizes: number[] = []
            server.use(
                ...peraEvmHandlers({
                    blockFollowing: request => {
                        sizes.push(request.account_addresses.length)
                        return request.account_addresses.length === 1
                            ? { refresh: true, round: 45 }
                            : { refresh: false }
                    },
                }),
            )

            await expect(signalWith(40, addresses)).resolves.toEqual({
                changed: true,
                cursor: 45,
            })
            expect(sizes.sort((a, b) => a - b)).toEqual([1, 1000])
        })

        it('rejects with the status when the backend fails', async () => {
            server.use(
                ...peraEvmHandlers({ baseUrl: PERA_URL, blockFollowing: 503 }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(['blockFollowing']),
                    ETHEREUM,
                ).fetchChangeSignal([ADDRESS], SCOPE, 40),
            ).rejects.toSatisfy(
                error =>
                    error instanceof PeraNetworkError && error.status === 503,
            )
        })

        it.each([401, 403])(
            'follows the RPC head for the rest of the session after a %i',
            async status => {
                let shouldRefreshRequests = 0
                server.use(
                    ...peraEvmHandlers({
                        baseUrl: PERA_URL,
                        blockFollowing: () => {
                            shouldRefreshRequests += 1
                            return status
                        },
                    }),
                    ...evmRpcHandlers({
                        rpcUrl: RPC_URL,
                        responses: { eth_blockNumber: '0x30' },
                    }),
                )
                const ops = createEthereumAccountStateOps(
                    contextWith(['blockFollowing']),
                    ETHEREUM,
                )

                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 40),
                ).resolves.toEqual({ changed: true, cursor: 48 })
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 48),
                ).resolves.toEqual({ changed: false, cursor: 48 })
                expect(shouldRefreshRequests).toBe(1)
            },
        )

        it('follows the RPC head while the extension holds no token, and asks again once it does', async () => {
            const { config } = await import('@perawallet/wallet-core-config')
            const { setIntegrityTokenProvider } =
                await import('@perawallet/wallet-core-shared')
            const saved = {
                webIntegrityBearerEnabled: config.webIntegrityBearerEnabled,
                backendAPIKey: config.backendAPIKey,
            }
            let shouldRefreshRequests = 0
            server.use(
                // The extension's backend takes the bearer alone, unlike the
                // keyed fixture's.
                http.post(`${PERA_URL}${SHOULD_REFRESH_PATH}`, () => {
                    shouldRefreshRequests += 1
                    return HttpResponse.json({ refresh: false })
                }),
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x30' },
                }),
            )
            const ops = createEthereumAccountStateOps(
                contextWith(['blockFollowing']),
                ETHEREUM,
            )

            try {
                Object.assign(config, {
                    webIntegrityBearerEnabled: true,
                    backendAPIKey: '',
                })
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 40),
                ).resolves.toEqual({ changed: true, cursor: 48 })
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 48),
                ).resolves.toEqual({ changed: false, cursor: 48 })
                expect(shouldRefreshRequests).toBe(0)

                // JWT-shaped: a hold names a token by its `exp` claim.
                setIntegrityTokenProvider(
                    () => `h.${btoa(JSON.stringify({ exp: 2_000_000_000 }))}.s`,
                )
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 48),
                ).resolves.toEqual({ changed: false, cursor: 48 })
                expect(shouldRefreshRequests).toBe(1)
            } finally {
                Object.assign(config, saved)
                setIntegrityTokenProvider(() => null)
            }
        })

        it('follows the RPC head without logging a warning once the backend refuses the chain', async () => {
            const { resetPeraScopeRefusals } =
                await import('@perawallet/wallet-core-config')
            const { logger } = await import('@perawallet/wallet-core-shared')
            const warn = vi.spyOn(logger, 'warn')
            let shouldRefreshRequests = 0
            server.use(
                http.post(`${PERA_URL}${SHOULD_REFRESH_PATH}`, () => {
                    shouldRefreshRequests += 1
                    return HttpResponse.json(
                        {
                            error: 'Chain is not enabled',
                            code: 'chain_not_enabled',
                        },
                        { status: 422 },
                    )
                }),
                ...evmRpcHandlers({
                    rpcUrl: RPC_URL,
                    responses: { eth_blockNumber: '0x30' },
                }),
            )
            const ops = createEthereumAccountStateOps(
                contextWith(['blockFollowing']),
                ETHEREUM,
            )

            try {
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 40),
                ).resolves.toEqual({ changed: true, cursor: 48 })
                await expect(
                    ops.fetchChangeSignal([ADDRESS], SCOPE, 48),
                ).resolves.toEqual({ changed: false, cursor: 48 })
                expect(shouldRefreshRequests).toBe(1)
                expect(warn).not.toHaveBeenCalled()
            } finally {
                warn.mockRestore()
                resetPeraScopeRefusals()
            }
        })

        it('rejects a response that does not match the schema', async () => {
            server.use(
                ...peraEvmHandlers({
                    baseUrl: PERA_URL,
                    blockFollowing: () =>
                        ({ refresh: 'yes' }) as unknown as { refresh: false },
                }),
            )

            await expect(
                createEthereumAccountStateOps(
                    contextWith(['blockFollowing']),
                    ETHEREUM,
                ).fetchChangeSignal([ADDRESS], SCOPE, 40),
            ).rejects.toThrow()
        })
    })
})
