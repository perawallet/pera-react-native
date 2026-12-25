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
import { Decimal } from 'decimal.js'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import {
    getAddress,
    maxUint160,
    maxUint256,
    toFunctionSelector,
    type Hex,
} from 'viem'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import { TEST_RPC_URL, testChainContext } from '../../__tests__/context'
import { ETHEREUM } from '../../__tests__/evm-chains'
import { PERA_URL } from '../../__tests__/pera-backend'
import {
    evmApprovalCallResponder,
    EvmCallBurnsGas,
    EvmRpcErrorFixture,
    evmRpcHandlers,
    type EvmApprovalFixture,
} from '../../blockchain/msw-handlers'
import {
    contractMetadataResponse,
    peraEvmContractHandlers,
} from '../../contracts/api/msw-handlers'
import {
    evmAllowanceCandidate,
    evmOperatorCandidate,
    evmPermit2Candidate,
    peraEvmApprovalHandlers,
} from '../api/msw-handlers'
import type { ApprovalCandidateResponse } from '../api/schema'
import { readEvmApprovals } from '../read-approvals'

vi.mock('@perawallet/wallet-core-config', async importOriginal =>
    (await import('../../__tests__/pera-backend')).withEthereumPeraBackend(
        importOriginal,
        ['approvals', 'contracts'],
    ),
)

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const OWNER = getAddress('0x00000000000000000000000000000000000000aa')
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F')
const ROUTER = getAddress('0xE592427A0AEce92De3Edee1F18E0157C05861564')
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3')
const APES = getAddress('0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d')
const SEAPORT = getAddress('0x1E0049783F008A0085193E00003D00cd54003c71')
const UNIVERSAL_ROUTER = getAddress(
    '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
)

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const ctx = testChainContext({ services: ['approvals', 'contracts'] })

const allowance = (token: string, spender: string) =>
    evmAllowanceCandidate({ token, spender })

const operator = (collection: string, op: string) =>
    evmOperatorCandidate({ collection, operator: op })

const permit2 = (token: string, spender: string) =>
    evmPermit2Candidate({ token, spender })

const useBackend = ({
    pages,
    chain = {},
    metadata = {},
    respond,
}: {
    pages: ApprovalCandidateResponse[][]
    chain?: EvmApprovalFixture
    metadata?: Record<string, ReturnType<typeof contractMetadataResponse>>
    /** Answers a call ahead of `chain`, unless it returns undefined. */
    respond?: (to: string, data: Hex) => Hex | EvmRpcErrorFixture | undefined
}) =>
    server.use(
        ...evmRpcHandlers({
            rpcUrl: TEST_RPC_URL,
            responses: {
                eth_call: params => {
                    const { to, data } = params[0] as { to: string; data: Hex }
                    return (
                        respond?.(getAddress(to), data) ??
                        evmApprovalCallResponder(chain)(params)
                    )
                },
            },
        }),
        ...peraEvmApprovalHandlers({
            baseUrl: PERA_URL,
            approvals: { [OWNER.toLowerCase()]: pages },
        }),
        ...peraEvmContractHandlers({
            baseUrl: PERA_URL,
            contractMetadata: metadata,
        }),
    )

const readList = () => readEvmApprovals(ctx, ETHEREUM, SCOPE, OWNER)

const read = async () => (await readList()).approvals

const HELD_USDC_AND_DAI: EvmApprovalFixture = {
    allowances: {
        [USDC]: [{ owner: OWNER, spender: ROUTER, amount: maxUint256 }],
        [DAI]: [{ owner: OWNER, spender: ROUTER, amount: maxUint256 }],
    },
}

const tokensOf = ({ approvals }: Awaited<ReturnType<typeof readList>>) =>
    approvals.map(approval =>
        approval.kind === 'allowance'
            ? approval.assetRef.assetId
            : approval.collection,
    )

describe('readEvmApprovals', () => {
    it('lists an unlimited allowance without an amount, and an operator approval for a collection', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER), operator(APES, SEAPORT)]],
            chain: {
                allowances: {
                    [USDC]: [
                        { owner: OWNER, spender: ROUTER, amount: maxUint256 },
                    ],
                },
                operators: { [APES]: [{ owner: OWNER, operator: SEAPORT }] },
                names: { [APES]: 'Bored Ape Yacht Club' },
            },
        })

        await expect(read()).resolves.toEqual([
            {
                kind: 'allowance',
                assetRef: { chainId: 'ethereum', assetId: USDC },
                spender: ROUTER,
            },
            {
                kind: 'collection',
                collection: APES,
                collectionName: 'Bored Ape Yacht Club',
                spender: SEAPORT,
            },
        ])
    })

    it('reads a spent-down allowance as the amount the chain says is left', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER)]],
            chain: {
                allowances: {
                    [USDC]: [
                        { owner: OWNER, spender: ROUTER, amount: 2_500_000n },
                    ],
                },
            },
        })

        const [approval] = await read()

        expect(approval).toMatchObject({ kind: 'allowance' })
        expect(
            approval?.kind === 'allowance' && approval.amount?.toFixed(),
        ).toBe('2500000')
    })

    it('reads an allowance as unlimited from 2^160, the threshold review uses', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
            chain: {
                allowances: {
                    [USDC]: [
                        {
                            owner: OWNER,
                            spender: ROUTER,
                            amount: maxUint160 - 1n,
                        },
                    ],
                    [DAI]: [
                        { owner: OWNER, spender: ROUTER, amount: maxUint160 },
                    ],
                },
            },
        })

        const [limited, unlimited] = await read()

        expect(limited).toMatchObject({
            amount: new Decimal((maxUint160 - 1n).toString()),
        })
        expect(unlimited).not.toHaveProperty('amount')
    })

    it('drops a pair the backend returns that the chain now reads as zero or false', async () => {
        useBackend({
            pages: [
                [
                    allowance(USDC, ROUTER),
                    allowance(DAI, ROUTER),
                    operator(APES, SEAPORT),
                ],
            ],
            chain: {
                allowances: {
                    // Spent down to nothing by a later transferFrom.
                    [USDC]: [{ owner: OWNER, spender: ROUTER, amount: 0n }],
                    [DAI]: [
                        { owner: OWNER, spender: ROUTER, amount: maxUint256 },
                    ],
                },
                // The collection answers, but not for this operator.
                operators: { [APES]: [] },
            },
        })

        const approvals = await read()

        expect(approvals).toHaveLength(1)
        expect(approvals[0]).toMatchObject({
            kind: 'allowance',
            assetRef: { assetId: DAI },
        })
    })

    it('lists a Permit2 allowance as held through Permit2, and drops one that has expired or was spent', async () => {
        const now = Math.floor(Date.now() / 1000)
        useBackend({
            pages: [
                [
                    permit2(USDC, UNIVERSAL_ROUTER),
                    permit2(DAI, UNIVERSAL_ROUTER),
                    permit2(DAI, ROUTER),
                ],
            ],
            chain: {
                permit2: [
                    {
                        owner: OWNER,
                        token: USDC,
                        spender: UNIVERSAL_ROUTER,
                        amount: maxUint160,
                        expiration: now + 3600,
                    },
                    {
                        owner: OWNER,
                        token: DAI,
                        spender: UNIVERSAL_ROUTER,
                        amount: 5n,
                        expiration: now - 1,
                    },
                    {
                        owner: OWNER,
                        token: DAI,
                        spender: ROUTER,
                        amount: 0n,
                        expiration: now + 3600,
                    },
                ],
            },
        })

        await expect(read()).resolves.toEqual([
            {
                kind: 'allowance',
                assetRef: { chainId: 'ethereum', assetId: USDC },
                spender: UNIVERSAL_ROUTER,
                knownSpender: {
                    name: 'Uniswap Universal Router',
                    projectDomain: 'uniswap.org',
                },
                via: { contract: PERMIT2, name: 'Permit2' },
            },
        ])
    })

    it('leaves a collection unnamed when its contract has no readable name', async () => {
        useBackend({
            pages: [[operator(APES, SEAPORT)]],
            chain: {
                operators: { [APES]: [{ owner: OWNER, operator: SEAPORT }] },
            },
        })

        const [approval] = await read()

        expect(approval).toMatchObject({ kind: 'collection', collection: APES })
        expect(approval).not.toHaveProperty('collectionName')
    })

    it.each([
        ['reverts', 'execution reverted'],
        ['reverts with a reason', 'execution reverted: not supported'],
    ])(
        'drops a pair whose contract %s even when read alone',
        async (_, text) => {
            useBackend({
                pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
                chain: HELD_USDC_AND_DAI,
                respond: to =>
                    to === USDC ? new EvmRpcErrorFixture(3, text) : undefined,
            })

            const list = await readList()

            expect(tokensOf(list)).toEqual([DAI])
            expect(list.isIncomplete).toBe(false)
        },
    )

    it.each([
        ['runs out of gas', -32_000, 'out of gas'],
        ['is capped on gas', -32_000, 'gas required exceeds allowance (50)'],
        ['is rate limited', -32_005, 'limit exceeded'],
        ['has no state to read', -32_000, 'header not found'],
    ])(
        'says the list is incomplete when a lone read %s',
        async (_, code, text) => {
            useBackend({
                pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
                chain: HELD_USDC_AND_DAI,
                respond: to =>
                    to === USDC
                        ? new EvmRpcErrorFixture(code, text)
                        : undefined,
            })

            const list = await readList()

            expect(tokensOf(list)).toEqual([DAI])
            expect(list.isIncomplete).toBe(true)
        },
    )

    it('says the list is incomplete when a contract answers malformed data', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
            chain: HELD_USDC_AND_DAI,
            respond: to => (to === USDC ? '0x01' : undefined),
        })

        const list = await readList()

        expect(tokensOf(list)).toEqual([DAI])
        expect(list.isIncomplete).toBe(true)
    })

    it('says the list is incomplete when the backend sends a row this app cannot read', async () => {
        useBackend({
            pages: [
                [
                    allowance(USDC, ROUTER),
                    { kind: 'mystery' } as unknown as ApprovalCandidateResponse,
                ],
            ],
            chain: HELD_USDC_AND_DAI,
        })

        const list = await readList()

        expect(tokensOf(list)).toEqual([USDC])
        expect(list.isIncomplete).toBe(true)
    })

    it('lists the other approvals when one contract burns the gas of the shared read', async () => {
        useBackend({
            pages: [
                [
                    allowance(USDC, ROUTER),
                    operator(APES, SEAPORT),
                    allowance(DAI, ROUTER),
                ],
            ],
            chain: HELD_USDC_AND_DAI,
            respond: to => (to === APES ? new EvmCallBurnsGas() : undefined),
        })

        const list = await readList()

        expect(tokensOf(list)).toEqual([USDC, DAI])
        expect(list.isIncomplete).toBe(true)
    })

    it('asks again for a pair the shared read had no gas left for', async () => {
        let isFirst = true
        useBackend({
            pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
            chain: HELD_USDC_AND_DAI,
            respond: to => {
                if (to !== DAI || !isFirst) return undefined
                isFirst = false
                return new EvmRpcErrorFixture(-32_000, 'out of gas')
            },
        })

        const list = await readList()

        expect(tokensOf(list)).toEqual([USDC, DAI])
        expect(list.isIncomplete).toBe(false)
    })

    it('lists every approval, unnamed, when a collection burns gas on its name', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER), operator(APES, SEAPORT)]],
            chain: {
                ...HELD_USDC_AND_DAI,
                operators: { [APES]: [{ owner: OWNER, operator: SEAPORT }] },
            },
            respond: (to, data) =>
                to === APES && data === toFunctionSelector('name()')
                    ? new EvmCallBurnsGas()
                    : undefined,
        })

        const list = await readList()

        expect(tokensOf(list)).toEqual([USDC, APES])
        expect(list.approvals[1]).not.toHaveProperty('collectionName')
        expect(list.isIncomplete).toBe(false)
    })

    it('rejects when the node refuses every read', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER), allowance(DAI, ROUTER)]],
            respond: () => new EvmCallBurnsGas(),
        })

        await expect(readList()).rejects.toThrow()
    })

    it('rejects as unreachable, without asking pair by pair, when the node is down', async () => {
        const requests = vi.fn()
        useBackend({ pages: [[allowance(USDC, ROUTER)]] })
        server.use(
            http.post(TEST_RPC_URL, () => {
                requests()
                return new HttpResponse(null, { status: 503 })
            }),
        )

        await expect(readList()).rejects.toBeInstanceOf(PeraNetworkError)
        expect(requests).toHaveBeenCalledTimes(1)
    })

    it('drops a pair whose address has no code, which a node answers with empty data', async () => {
        server.use(
            ...evmRpcHandlers({
                rpcUrl: TEST_RPC_URL,
                responses: { eth_call: () => '0x' },
            }),
            ...peraEvmApprovalHandlers({
                baseUrl: PERA_URL,
                approvals: {
                    [OWNER.toLowerCase()]: [
                        [allowance(USDC, ROUTER), operator(APES, SEAPORT)],
                    ],
                },
            }),
        )

        await expect(readList()).resolves.toEqual({
            approvals: [],
            isIncomplete: false,
        })
    })

    it("names a spender with Pera's verified metadata, ahead of the bundled registry", async () => {
        useBackend({
            pages: [[allowance(USDC, PERMIT2), allowance(DAI, ROUTER)]],
            chain: {
                allowances: {
                    [USDC]: [
                        { owner: OWNER, spender: PERMIT2, amount: maxUint256 },
                    ],
                    [DAI]: [
                        { owner: OWNER, spender: ROUTER, amount: maxUint256 },
                    ],
                },
            },
            metadata: {
                [PERMIT2.toLowerCase()]: contractMetadataResponse(
                    'Uniswap Permit2',
                    'Uniswap',
                    'https://uniswap.org',
                ),
                [ROUTER.toLowerCase()]: contractMetadataResponse(
                    'Uniswap V3 Router',
                    'Uniswap',
                    'https://uniswap.org',
                    'unverified',
                ),
            },
        })

        const [permit2, router] = await read()

        expect(permit2?.knownSpender).toEqual({ name: 'Uniswap Permit2' })
        // An unverified project is no label, and the router isn't bundled.
        expect(router).not.toHaveProperty('knownSpender')
    })

    it('falls back to the bundled registry when the backend knows nothing of the spender', async () => {
        useBackend({
            pages: [[allowance(USDC, PERMIT2)]],
            chain: {
                allowances: {
                    [USDC]: [
                        { owner: OWNER, spender: PERMIT2, amount: maxUint256 },
                    ],
                },
            },
        })

        const [approval] = await read()

        expect(approval?.knownSpender).toMatchObject({ name: 'Permit2' })
    })

    it('reads candidates from every page', async () => {
        useBackend({
            pages: [[allowance(USDC, ROUTER)], [operator(APES, SEAPORT)]],
            chain: {
                allowances: {
                    [USDC]: [
                        { owner: OWNER, spender: ROUTER, amount: maxUint256 },
                    ],
                },
                operators: { [APES]: [{ owner: OWNER, operator: SEAPORT }] },
            },
        })

        await expect(read()).resolves.toHaveLength(2)
    })

    it('makes no node call when the backend lists no candidates', async () => {
        const calls = vi.fn()
        server.use(
            ...peraEvmApprovalHandlers({ baseUrl: PERA_URL }),
            ...evmRpcHandlers({
                rpcUrl: TEST_RPC_URL,
                responses: {
                    eth_call: params => {
                        calls(params)
                        return '0x'
                    },
                },
            }),
        )

        await expect(read()).resolves.toEqual([])
        expect(calls).not.toHaveBeenCalled()
    })

    it('rejects when the backend cannot be read, rather than listing nothing', async () => {
        server.use(
            ...peraEvmApprovalHandlers({ baseUrl: PERA_URL, approvals: 500 }),
        )

        await expect(read()).rejects.toThrow()
    })
})
