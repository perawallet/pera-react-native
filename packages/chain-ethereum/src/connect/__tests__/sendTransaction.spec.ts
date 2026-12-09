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
import { Decimal } from 'decimal.js'
import { setupServer } from 'msw/node'
import {
    encodeFunctionData,
    erc20Abi,
    getAddress,
    maxUint256,
    parseGwei,
    parseTransaction,
    serializeTransaction,
    toHex,
    type RpcFeeHistory,
} from 'viem'
import type { ReviewContext } from '@perawallet/wallet-core-chain-contract'
import { getOpenSubmissionAttempts } from '@perawallet/wallet-core-signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { EvmErrorCode, isEvmError } from '../../blockchain/errors'
import {
    EvmRpcErrorFixture,
    evmRpcHandlers,
    type EvmRpcFixtures,
} from '../../blockchain/msw-handlers'
import { evmCapabilityDefaults as ethereumCapabilityDefaults } from '../../capability-defaults'
import {
    readEvmTransaction,
    type EthereumTransactionPayload,
} from '../../signing/adapter'
import { readEthereumNative } from '../../signing/transaction-view'
import { ETH_IN_V3_EXACT_IN } from '../../signing/__tests__/contract-action-fixtures'
import {
    createEthereumReviewer,
    ethereumCallSummary,
    ethereumViewOf,
} from '../../signing/review'
import {
    BASE,
    ETHEREUM,
    OPTIMISM,
    POLYGON,
    eip155IdOf,
    evmChainOf,
    evmScopeOf,
} from '../../__tests__/evm-chains'
import type { EvmChain } from '../../chains/types'
import { SURCHARGE_HEADROOM } from '../../transfer/fees'
import {
    opStackOracleResponder,
    unsignedEncodingOf,
    type OpStackOracleCall,
} from '../../transfer/__tests__/op-stack-oracle'
import { TEST_RPC_URL, testChainContext } from '../../__tests__/context'
import {
    DAPP_HIGH_FEE_MULTIPLIER,
    buildEthereumSendTransaction,
    validateEthereumSendTransaction,
    type EthereumSendTransactionRequest,
} from '../sendTransaction'

const ethereumReviewerAdapter = createEthereumReviewer({ chain: ETHEREUM })

// The empty pool by default, so the node's pending count decides the nonce.
vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-signing')
    >()),
    getOpenSubmissionAttempts: vi.fn(async () => []),
}))

const FROM = getAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')
const TO = getAddress('0x2c7536E3605D9C16a7a3D7b1898e529396a65c23')
const TOKEN = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')
const STORAGE_KEY = `0x${'11'.repeat(32)}` as const
const session = { authorizedAccounts: [FROM], eip155ChainId: 1 }

const validate = (params: unknown, own = session) =>
    validateEthereumSendTransaction(params, own)

const ok = { from: FROM, to: TO }

describe('validateEthereumSendTransaction', () => {
    it('refuses params that are not an object', () => {
        expect(validate([ok])).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
        expect(validate(undefined)).toMatchObject({ ok: false })
    })

    it('refuses a from the session does not hold as an unauthorized account', () => {
        expect(validate({ ...ok, from: TO })).toMatchObject({
            ok: false,
            failure: 'unauthorized-account',
        })
        expect(validate({ to: TO })).toMatchObject({
            ok: false,
            failure: 'unauthorized-account',
        })
        expect(validate({ ...ok, from: 'nope' })).toMatchObject({
            ok: false,
            failure: 'unauthorized-account',
        })
    })

    it('accepts a from in another case than the session account', () => {
        const result = validate(
            { ...ok, from: FROM.toLowerCase() },
            {
                ...session,
                authorizedAccounts: [FROM.toUpperCase().replace('0X', '0x')],
            },
        )

        expect(result).toMatchObject({ ok: true, request: { from: FROM } })
    })

    it('refuses a chainId other than the active chain, and accepts the active one or none', () => {
        expect(validate({ ...ok, chainId: '0xaa36a7' })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
        expect(validate({ ...ok, chainId: 11155111 })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
            message: 'The chainId is not the active chain',
        })
        expect(validate({ ...ok, chainId: 1 })).toMatchObject({ ok: true })
        expect(validate({ ...ok, chainId: '0x1' })).toMatchObject({ ok: true })
        expect(validate(ok)).toMatchObject({ ok: true })
    })

    it.each(['1', 1.5, -1, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY])(
        'refuses a chainId given as a decimal string, fractional, negative, unsafe, NaN or infinite number: %s',
        chainId => {
            expect(validate({ ...ok, chainId })).toMatchObject({
                ok: false,
                failure: 'invalid-params',
            })
        },
    )

    it("accepts the request Uniswap's async submission sends", () => {
        const result = validate({
            from: FROM,
            to: TO,
            data: '0x7ff36ab5',
            value: '0x2386f26fc10000',
            gasLimit: '0x030d40',
            maxFeePerGas: '0x3b9aca00',
            maxPriorityFeePerGas: '0x05f5e100',
            chainId: 1,
        })

        expect(result).toMatchObject({
            ok: true,
            request: {
                value: 10_000_000_000_000_000n,
                maxFeePerGas: 1_000_000_000n,
                maxPriorityFeePerGas: 100_000_000n,
            },
        })
        expect(result.ok && result.request).not.toHaveProperty('gas')
    })

    it('refuses a chainId when the active network has no EIP-155 id', () => {
        expect(
            validate(
                { ...ok, chainId: '0x1' },
                { ...session, eip155ChainId: undefined },
            ),
        ).toMatchObject({ ok: false, failure: 'invalid-params' })
    })

    it('uses to, value and data as given', () => {
        expect(
            validate({ ...ok, value: '0xde0b6b3a7640000', data: '0xa9059cbb' }),
        ).toEqual({
            ok: true,
            request: {
                from: FROM,
                to: TO,
                value: 10n ** 18n,
                data: '0xa9059cbb',
            },
        })
    })

    it('defaults an absent value to zero and absent data to empty', () => {
        expect(validate(ok)).toEqual({
            ok: true,
            request: { from: FROM, to: TO, value: 0n, data: '0x' },
        })
    })

    it.each([
        ['absent', {}],
        ['null', { to: null }],
        ['not an address', { to: '0x123' }],
    ])(
        'refuses a transaction whose to is %s, since a deployment has no review',
        (_, fields) => {
            expect(validate({ from: FROM, ...fields })).toMatchObject({
                ok: false,
                failure: 'invalid-params',
            })
        },
    )

    it.each([
        ['a decimal number', 5],
        ['not hex', 'ten'],
        ['above uint256', `0x1${'0'.repeat(64)}`],
    ])('refuses a value that is %s', (_, value) => {
        expect(validate({ ...ok, value })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
    })

    it('refuses odd-length or non-hex data', () => {
        expect(validate({ ...ok, data: '0xabc' })).toMatchObject({ ok: false })
        expect(validate({ ...ok, data: 'abcd' })).toMatchObject({ ok: false })
    })

    it('reads input when data is absent, and refuses the two disagreeing', () => {
        expect(validate({ ...ok, input: '0xabcd' })).toMatchObject({
            ok: true,
            request: { data: '0xabcd' },
        })
        expect(
            validate({ ...ok, data: '0xABCD', input: '0xabcd' }),
        ).toMatchObject({
            ok: true,
        })
        expect(
            validate({ ...ok, data: '0xabcd', input: '0xabce' }),
        ).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
    })

    it('keeps a gas the dApp gave, and refuses zero or malformed gas', () => {
        expect(validate({ ...ok, gas: '0x30d40' })).toMatchObject({
            ok: true,
            request: { gas: 200_000n },
        })
        expect(validate({ ...ok, gas: '0x0' })).toMatchObject({ ok: false })
        expect(validate({ ...ok, gas: 21000 })).toMatchObject({ ok: false })
    })

    it('drops a nonce', () => {
        const result = validate({ ...ok, nonce: '0x99' })

        expect(result).toMatchObject({ ok: true })
        expect(result.ok && result.request).not.toHaveProperty('nonce')
    })

    it.each([undefined, '0x2', '0x0', '0x1', '0x02', 0, 1, 2])(
        'accepts type %s, all built as EIP-1559',
        type => {
            expect(validate({ ...ok, type })).toMatchObject({ ok: true })
        },
    )

    it('keeps the EIP-1559 fee fields the dApp gave', () => {
        const result = validate({
            ...ok,
            maxFeePerGas: '0x77359400',
            maxPriorityFeePerGas: '0x3b9aca00',
        })

        expect(result).toMatchObject({
            ok: true,
            request: {
                maxFeePerGas: 2_000_000_000n,
                maxPriorityFeePerGas: 1_000_000_000n,
            },
        })
    })

    it('reads a legacy gasPrice as both fee fields', () => {
        const result = validate({ ...ok, type: '0x0', gasPrice: '0x3b9aca00' })

        expect(result).toMatchObject({
            ok: true,
            request: {
                maxFeePerGas: 1_000_000_000n,
                maxPriorityFeePerGas: 1_000_000_000n,
            },
        })
        expect(result.ok && result.request).not.toHaveProperty('gasPrice')
    })

    it('carries no fee field when the dApp gave none', () => {
        const result = validate(ok)

        expect(result.ok && result.request).not.toHaveProperty('maxFeePerGas')
        expect(result.ok && result.request).not.toHaveProperty(
            'maxPriorityFeePerGas',
        )
    })

    it.each([
        ['maxFeePerGas', 5],
        ['maxPriorityFeePerGas', 'ten'],
        ['gasPrice', `0x1${'0'.repeat(64)}`],
    ])('refuses a %s that is not a valid quantity', (field, value) => {
        expect(validate({ ...ok, [field]: value })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
    })

    it.each(['maxFeePerGas', 'maxPriorityFeePerGas'])(
        'refuses gasPrice together with %s',
        field => {
            expect(
                validate({ ...ok, gasPrice: '0x1', [field]: '0x1' }),
            ).toMatchObject({ ok: false, failure: 'invalid-params' })
        },
    )

    it('keeps a well-formed accessList and refuses a malformed one', () => {
        const accessList = [{ address: TO, storageKeys: [STORAGE_KEY] }]

        expect(validate({ ...ok, accessList })).toMatchObject({
            ok: true,
            request: { accessList },
        })
        expect(validate({ ...ok, accessList: 'x' })).toMatchObject({
            ok: false,
        })
        expect(
            validate({
                ...ok,
                accessList: [{ address: TO, storageKeys: ['0x01'] }],
            }),
        ).toMatchObject({ ok: false })
        expect(
            validate({
                ...ok,
                accessList: [{ address: 'nope', storageKeys: [] }],
            }),
        ).toMatchObject({ ok: false })
    })

    it.each([
        ['type 0x3', { type: '0x3' }],
        ['blobVersionedHashes', { blobVersionedHashes: [STORAGE_KEY] }],
        ['maxFeePerBlobGas', { maxFeePerBlobGas: '0x1' }],
        ['blobs', { blobs: ['0x00'] }],
    ])('refuses EIP-4844 blob fields: %s', (_, fields) => {
        expect(validate({ ...ok, ...fields })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
    })

    it.each([
        ['type 0x4', { type: '0x4' }],
        ['an authorizationList', { authorizationList: [] }],
    ])('refuses EIP-7702 delegation: %s', (_, fields) => {
        expect(validate({ ...ok, ...fields })).toMatchObject({
            ok: false,
            failure: 'invalid-params',
        })
    })

    it.each(['0x5', 'two', 5, 3, 4, 2.5, -1, 2 ** 53, '0x'])(
        'refuses any other type: %s',
        type => {
            expect(validate({ ...ok, type })).toMatchObject({
                ok: false,
                failure: 'invalid-params',
            })
        },
    )
})

const feeHistory = (): RpcFeeHistory => ({
    oldestBlock: '0x1',
    baseFeePerGas: [toHex(parseGwei('1')), toHex(parseGwei('2'))],
    gasUsedRatio: [0.5],
    reward: [
        [parseGwei('0.5'), parseGwei('1'), parseGwei('2')].map(tip =>
            toHex(tip),
        ),
    ],
})

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
    server.resetHandlers()
    vi.restoreAllMocks()
})
afterAll(() => server.close())

const ctx = testChainContext()

const useRpc = (responses: NonNullable<EvmRpcFixtures['responses']> = {}) =>
    server.use(
        ...evmRpcHandlers({
            rpcUrl: TEST_RPC_URL,
            responses: {
                eth_getTransactionCount: '0x4',
                eth_feeHistory: feeHistory(),
                ...responses,
            },
        }),
    )

const request = (
    fields: Partial<EthereumSendTransactionRequest> = {},
): EthereumSendTransactionRequest => ({
    from: FROM,
    to: TO,
    value: 10n ** 18n,
    data: '0x',
    ...fields,
})

const payloadOf = (built: { payload: unknown }) =>
    (built.payload as EthereumTransactionPayload).transaction

describe('buildEthereumSendTransaction', () => {
    beforeEach(() => {
        vi.mocked(getOpenSubmissionAttempts).mockResolvedValue([])
    })

    it('builds an EIP-1559 transaction on the context network with the normal fee preset', async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        )

        expect(built.scope).toEqual({
            chainId: 'ethereum',
            networkId: 'mainnet',
        })
        expect(built.chainData).toEqual({ family: 'evm' })
        expect(built.payload).toEqual({
            from: FROM,
            transaction: {
                type: 'eip1559',
                chainId: 1,
                nonce: 4,
                to: TO,
                value: 10n ** 18n,
                data: '0x',
                gas: 21_000n,
                maxFeePerGas: parseGwei('5'),
                maxPriorityFeePerGas: parseGwei('1'),
            },
            feeEstimate: { preset: 'normal', amount: 21_000n * parseGwei('3') },
        })
    })

    it("takes the broadcaster's nonce, never one the dApp chose", async () => {
        useRpc()
        const dappRequest = {
            ...request(),
            nonce: '0x99',
        } as EthereumSendTransactionRequest

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            dappRequest,
        )

        expect(payloadOf(built).nonce).toBe(4)
    })

    it('signs the padded estimate when the dApp gave less gas', async () => {
        const estimates = vi.fn(() => '0xfde8' as const)
        useRpc({ eth_estimateGas: estimates })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb', gas: 30_000n }),
        )

        expect(estimates).toHaveBeenCalled()
        expect(payloadOf(built).gas).toBe(78_000n)
    })

    it('signs the dApp gas when it exceeds the padded estimate', async () => {
        useRpc({ eth_estimateGas: '0xfde8' })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb', gas: 300_000n }),
        )

        expect(payloadOf(built).gas).toBe(300_000n)
    })

    it('estimates the gas when the dApp gave none', async () => {
        useRpc({ eth_estimateGas: '0xfde8' })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        )

        expect(payloadOf(built).gas).toBe(78_000n)
    })

    it('pads a call with calldata, and a send to a recipient that ran code, but not a send to an account with no code', async () => {
        useRpc({ eth_estimateGas: '0xfde8' })
        const call = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ value: 0n, data: '0xa9059cbb' }),
        )
        const toContract = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        )
        useRpc()
        const toAccount = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        )

        expect(payloadOf(call).gas).toBe(78_000n)
        expect(payloadOf(toContract).gas).toBe(78_000n)
        expect(payloadOf(toAccount).gas).toBe(21_000n)
    })

    it("signs the dApp's fees when they exceed the normal preset", async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({
                maxFeePerGas: parseGwei('8'),
                maxPriorityFeePerGas: parseGwei('3'),
            }),
        )

        expect(payloadOf(built)).toMatchObject({
            maxFeePerGas: parseGwei('8'),
            maxPriorityFeePerGas: parseGwei('3'),
        })
    })

    it("signs the wallet's own fees where the dApp asked for less", async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({
                maxFeePerGas: parseGwei('1'),
                maxPriorityFeePerGas: parseGwei('0.1'),
            }),
        )

        expect(payloadOf(built)).toMatchObject({
            maxFeePerGas: parseGwei('5'),
            maxPriorityFeePerGas: parseGwei('1'),
        })
    })

    it('prices a legacy gasPrice request at the higher of that price and the presets', async () => {
        useRpc()
        const params = validate({
            ...ok,
            type: '0x0',
            gasPrice: '0xffffffffff',
        })
        if (!params.ok) throw new Error('expected the request to validate')

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            params.request,
        )

        expect(payloadOf(built)).toMatchObject({
            type: 'eip1559',
            // Exactly the price the dApp named: its tip is what that leaves above the 2 gwei base fee.
            maxFeePerGas: 0xff_ffff_ffffn,
            maxPriorityFeePerGas: 0xff_ffff_ffffn - parseGwei('2'),
        })
    })

    it('charges a legacy gasPrice near the market price that price, and no more', async () => {
        useRpc()
        const params = validate({ ...ok, type: '0x0', gasPrice: '0xb2d05e00' })
        if (!params.ok) throw new Error('expected the request to validate')

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            params.request,
        )

        // 3 gwei against a 2 gwei base fee: a 1 gwei tip, under the 5 gwei cap.
        expect(payloadOf(built)).toMatchObject({
            maxFeePerGas: parseGwei('5'),
            maxPriorityFeePerGas: parseGwei('1'),
        })
    })

    it("estimates the cost at the node's unpadded gas, not the signed gas limit", async () => {
        useRpc({ eth_estimateGas: '0xfde8' })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb' }),
        )

        expect(payloadOf(built).gas).toBe(78_000n)
        expect(built.payload).toMatchObject({
            feeEstimate: { amount: 65_000n * parseGwei('3') },
        })
    })

    it('reads Fast when the dApp tips above the fast preset', async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({
                maxFeePerGas: parseGwei('20'),
                maxPriorityFeePerGas: parseGwei('3'),
            }),
        )

        expect(built.payload).toMatchObject({
            feeEstimate: {
                preset: 'fast',
                amount: 21_000n * parseGwei('5'),
            },
        })
    })

    it('flags a fee above twice the wallet pricing, the figure the mobile high-fee copy states', () => {
        expect(DAPP_HIGH_FEE_MULTIPLIER).toBe(2n)
    })

    it('flags a dApp gas limit far above the estimate for review', async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ gas: 10_000_000n }),
        )
        const view = ethereumViewOf(built, ETHEREUM)

        expect(built.payload).toMatchObject({ hasHighFee: true })
        expect(view).toMatchObject({ hasHighFee: true })
    })

    it('flags a legacy gasPrice just under twice the Fast max fee, which would still cost over twice the Fast price', async () => {
        useRpc()
        const params = validate({
            ...ok,
            type: '0x0',
            gasPrice: toHex(parseGwei('9.5')),
        })
        if (!params.ok) throw new Error('expected the request to validate')

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            params.request,
        )

        // 9.5 gwei against a 4 gwei Fast price: under twice the 6 gwei cap, over twice the cost.
        expect(payloadOf(built).maxFeePerGas).toBe(parseGwei('9.5'))
        expect(built.payload).toMatchObject({ hasHighFee: true })
    })

    it('flags dApp fees far above the preset for review', async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ maxFeePerGas: parseGwei('500') }),
        )

        expect(built.payload).toMatchObject({ hasHighFee: true })
    })

    describe('on a quiet network where Fast tips far above Normal', () => {
        // Base 0.13 gwei; slow, normal and fast tips 0.01, 0.05 and 1.5 gwei.
        const useQuietRpc = () =>
            useRpc({
                eth_estimateGas: '0xfde8',
                eth_feeHistory: {
                    oldestBlock: '0x1',
                    baseFeePerGas: [
                        toHex(parseGwei('0.13')),
                        toHex(parseGwei('0.13')),
                    ],
                    gasUsedRatio: [0.5],
                    reward: [
                        [
                            parseGwei('0.01'),
                            parseGwei('0.05'),
                            parseGwei('1.5'),
                        ].map(tip => toHex(tip)),
                    ],
                },
            })
        const build = (fields: Partial<EthereumSendTransactionRequest>) =>
            buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb', ...fields }),
            )

        it('flags nothing on a dApp that tips 1 gwei and caps at 1.257 gwei with the estimated gas', async () => {
            useQuietRpc()

            const built = await build({
                maxFeePerGas: parseGwei('1.257'),
                maxPriorityFeePerGas: parseGwei('1'),
            })

            expect(payloadOf(built).gas).toBe(78_000n)
            expect(built.payload).not.toHaveProperty('hasHighFee')
        })

        it('flags fees above twice the Fast preset', async () => {
            useQuietRpc()

            const built = await build({
                maxFeePerGas: parseGwei('4'),
                maxPriorityFeePerGas: parseGwei('1'),
            })

            expect(built.payload).toMatchObject({ hasHighFee: true })
        })

        it('flags a gas limit above twice the estimate at Fast prices', async () => {
            useQuietRpc()

            const built = await build({
                gas: 200_000n,
                maxFeePerGas: parseGwei('1.76'),
                maxPriorityFeePerGas: parseGwei('1.5'),
            })

            expect(built.payload).toMatchObject({ hasHighFee: true })
        })
    })

    it("flags nothing on a request at the wallet's own pricing, or one modestly above it", async () => {
        useRpc({ eth_estimateGas: '0xfde8' })

        const own = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb' }),
        )
        const modest = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({
                data: '0xa9059cbb',
                gas: 80_000n,
                maxFeePerGas: parseGwei('8'),
            }),
        )

        expect(own.payload).not.toHaveProperty('hasHighFee')
        expect(modest.payload).not.toHaveProperty('hasHighFee')
        expect(ethereumViewOf(own, ETHEREUM)).not.toHaveProperty('hasHighFee')
    })

    it('carries the accessList into the serialised transaction', async () => {
        useRpc()
        const accessList = [{ address: TO, storageKeys: [STORAGE_KEY] }]

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ accessList }),
        )
        const { from, transaction } = readEvmTransaction(built, ETHEREUM)
        const parsed = parseTransaction(serializeTransaction(transaction))

        expect(from).toBe(FROM)
        expect(parsed).toMatchObject({
            accessList: [
                { address: TO.toLowerCase(), storageKeys: [STORAGE_KEY] },
            ],
        })
    })

    it('builds a transaction the reviewer decodes: empty data is a transfer', async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        )
        const decoded = await ethereumReviewerAdapter.decoder.decode(
            [built],
            reviewContext,
        )

        expect(decoded.signableAddresses).toEqual([FROM])
        expect(decoded.transactions[0].summary.kind).toBe('transfer')
        expect(decoded.transactions[0].summary).toEqual(built.summary)
    })

    it('builds a transaction the reviewer warns about: calldata is an unknown contract call', async () => {
        useRpc({ eth_estimateGas: '0xfde8' })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ value: 0n, data: '0xa9059cbb' }),
        )
        const decoded = await ethereumReviewerAdapter.decoder.decode(
            [built],
            reviewContext,
        )
        const warnings = ethereumReviewerAdapter.warnings.detect(
            [built],
            decoded,
            reviewContext,
        )

        expect(decoded.transactions[0].summary.kind).toBe('contract-call')
        expect(built.summary.kind).toBe('contract-call')
        expect(warnings).toEqual([
            expect.objectContaining({ type: 'unknown-contract' }),
        ])
    })

    it("keeps the dApp's plain claim as the summary and names an unlimited approval only in its History summary", async () => {
        useRpc({ eth_estimateGas: '0xfde8' })
        const data = encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [TO, maxUint256],
        })

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ to: TOKEN, value: 0n, data }),
        )
        const decoded = await ethereumReviewerAdapter.decoder.decode(
            [built],
            reviewContext,
        )

        expect(built.summary).toEqual(
            ethereumCallSummary(
                { from: FROM, to: TOKEN, value: 0n, data },
                ETHEREUM,
            ),
        )
        expect(built.historySummary).toMatchObject({
            kind: 'approval',
            counterparty: TO,
            title: { key: 'transactions.list_item.approve_asset' },
            titleAssets: { asset: { chainId: 'ethereum', assetId: TOKEN } },
        })
        expect(decoded.transactions[0].summary.kind).toBe('approval')
    })

    it("Given contract decoding is on, when a router swap that pays ETH is built, then only its History summary names the swap and the wallet's own review still asks", async () => {
        useRpc({ eth_estimateGas: '0x30d40' })
        vi.spyOn(getProvider().chains, 'capabilities').mockReturnValue({
            ...ethereumCapabilityDefaults,
            contractDecoding: true,
        })
        const { from, to, value, data } = ETH_IN_V3_EXACT_IN

        const built = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ from, to, value, data }),
        )
        const decoded = await ethereumReviewerAdapter.decoder.decode([built], {
            ...reviewContext,
            heldAddresses: [from],
            isWalletBuilt: true,
            capabilities: getProvider().chains.capabilities('ethereum'),
        })

        expect(built.summary).toEqual(
            ethereumCallSummary({ from, to, value, data }, ETHEREUM),
        )
        expect(built.historySummary?.kind).toBe('swap')
        expect(
            ethereumReviewerAdapter.policy.autoApproveLocal({
                ...decoded,
                warnings: [],
            }),
        ).toBe(false)
    })

    it("refuses a call the node says would revert, even when the dApp gave its own gas, with the revert's reason", async () => {
        useRpc({
            eth_estimateGas: new EvmRpcErrorFixture(
                3,
                'execution reverted: ERC20: transfer amount exceeds balance',
            ),
        })

        const error = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb', gas: 500_000n }),
        ).catch((e: unknown) => e)

        expect(error).toMatchObject({
            code: EvmErrorCode.REVERTED_WITH_REASON,
            params: { reason: 'ERC20: transfer amount exceeds balance' },
        })
    })

    it('rejects with an EvmError when the node reverts the estimate', async () => {
        useRpc({
            eth_estimateGas: new EvmRpcErrorFixture(3, 'execution reverted'),
        })

        const error = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request({ data: '0xa9059cbb' }),
        ).catch((e: unknown) => e)

        expect(isEvmError(error)).toBe(true)
    })

    describe('allowRevertedEstimate', () => {
        const allowRevert = { allowRevertedEstimate: true }

        it('queues a call whose estimate reverts with a fallback gas limit', async () => {
            useRpc({
                eth_estimateGas: new EvmRpcErrorFixture(
                    3,
                    'execution reverted: UniswapV2Router: EXPIRED',
                ),
            })

            const built = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb' }),
                allowRevert,
            )

            expect(payloadOf(built)).toMatchObject({ gas: 500_000n })
            // The review warns from this, whatever the simulation says.
            expect(built.payload).toMatchObject({
                revertedEstimate: { reason: 'UniswapV2Router: EXPIRED' },
            })
        })

        it('carries a revert with no reason as a bare flag', async () => {
            useRpc({
                eth_estimateGas: new EvmRpcErrorFixture(
                    3,
                    'execution reverted',
                ),
            })

            const built = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb' }),
                allowRevert,
            )

            expect(
                (built.payload as { revertedEstimate?: unknown })
                    .revertedEstimate,
            ).toEqual({})
        })

        it('flags nothing on a call whose estimate succeeds', async () => {
            useRpc()

            const built = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb' }),
                allowRevert,
            )

            expect(built.payload).not.toHaveProperty('revertedEstimate')
        })

        it("signs a larger gas limit from the dApp over the fallback's", async () => {
            useRpc({
                eth_estimateGas: new EvmRpcErrorFixture(
                    3,
                    'execution reverted',
                ),
            })

            const built = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb', gas: 900_000n }),
                allowRevert,
            )

            expect(payloadOf(built)).toMatchObject({ gas: 900_000n })
        })

        it('still refuses a revert without the option', async () => {
            useRpc({
                eth_estimateGas: new EvmRpcErrorFixture(
                    3,
                    'execution reverted',
                ),
            })

            const error = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request({ data: '0xa9059cbb' }),
            ).catch((e: unknown) => e)

            expect(error).toMatchObject({ code: EvmErrorCode.REVERTED })
        })

        it.each([
            [
                'a sender that cannot cover gas',
                -32_000,
                'insufficient funds for gas * price + value',
                EvmErrorCode.INSUFFICIENT_FUNDS,
            ],
            [
                'a call that runs out of gas',
                3,
                'execution reverted: gas required exceeds allowance (30000000)',
                EvmErrorCode.OUT_OF_GAS,
            ],
        ])('still refuses %s', async (_name, code, message, expected) => {
            useRpc({ eth_estimateGas: new EvmRpcErrorFixture(code, message) })

            const error = await buildEthereumSendTransaction(
                ctx,
                ETHEREUM,
                request(),
                allowRevert,
            ).catch((e: unknown) => e)

            expect(error).toMatchObject({ code: expected })
        })
    })

    it('rejects with an insufficient-funds EvmError when the sender cannot cover gas', async () => {
        useRpc({
            eth_estimateGas: new EvmRpcErrorFixture(
                -32000,
                'insufficient funds for gas * price + value',
            ),
        })

        const error = await buildEthereumSendTransaction(
            ctx,
            ETHEREUM,
            request(),
        ).catch((e: unknown) => e)

        expect(error).toMatchObject({ code: EvmErrorCode.INSUFFICIENT_FUNDS })
    })
})

const reviewContext: ReviewContext = {
    scope: { chainId: 'ethereum', networkId: 'mainnet' },
    heldAddresses: [FROM],
    isWalletBuilt: false,
    capabilities: ethereumCapabilityDefaults,
}

describe('buildEthereumSendTransaction on Polygon', () => {
    beforeEach(() => {
        vi.mocked(getOpenSubmissionAttempts).mockResolvedValue([])
    })

    it("raises the dApp send's tip to the network minimum", async () => {
        useRpc()

        const built = await buildEthereumSendTransaction(
            testChainContext({ chain: POLYGON }),
            POLYGON,
            request(),
        )

        expect(built.scope).toEqual({
            chainId: 'polygon',
            networkId: 'mainnet',
        })
        expect(payloadOf(built).chainId).toBe(137)
        expect(payloadOf(built).maxPriorityFeePerGas).toBe(25_000_000_000n)
    })
})

describe('buildEthereumSendTransaction surcharge', () => {
    const L1_DATA_FEE = 2_000_000_000_000_000n
    const OPERATOR_FEE = 5_000n
    const SURCHARGE = L1_DATA_FEE + OPERATOR_FEE

    beforeEach(() => {
        vi.mocked(getOpenSubmissionAttempts).mockResolvedValue([])
    })

    const builtOn = (chain: EvmChain) => {
        const calls: OpStackOracleCall[] = []
        const expected = {
            type: 'eip1559',
            chainId: eip155IdOf(chain),
            nonce: 4,
            to: TO,
            value: 10n ** 18n,
            data: '0x',
            gas: 21_000n,
            maxFeePerGas: parseGwei('5'),
            maxPriorityFeePerGas: parseGwei('1'),
        } as const
        useRpc({
            eth_call: opStackOracleResponder(
                {
                    l1Fees: new Map([
                        [unsignedEncodingOf(expected), L1_DATA_FEE],
                    ]),
                    operatorFee: OPERATOR_FEE,
                },
                calls,
            ),
        })
        return {
            calls,
            built: buildEthereumSendTransaction(
                testChainContext({ chain }),
                chain,
                request(),
            ),
        }
    }

    describe.each([BASE, OPTIMISM])('on $row.id', chain => {
        it('carries the L1 data and operator fees the oracle prices for the signed transaction', async () => {
            const { built } = builtOn(chain)

            expect((await built).payload).toMatchObject({
                surcharge: SURCHARGE,
                feeEstimate: { amount: 21_000n * parseGwei('3') },
            })
        })

        it('reviews the expected fee and the maximum with the surcharge, the maximum with its headroom', async () => {
            const { built } = builtOn(chain)

            const decoded = await createEthereumReviewer({
                chain,
            }).decoder.decode([await built], {
                ...reviewContext,
                scope: evmScopeOf(chain),
            })
            const view = ethereumViewOf(await built, chain)

            const maxFee =
                21_000n * parseGwei('5') + SURCHARGE_HEADROOM * SURCHARGE
            expect(decoded.totalFees.toString()).toBe(maxFee.toString())
            expect(view).toMatchObject({
                fee: { maxFee: new Decimal(maxFee.toString()) },
            })
            const [reviewed] = decoded.transactions
            expect(readEthereumNative(reviewed.native)).toMatchObject({
                feeEstimate: {
                    amount: new Decimal(
                        (21_000n * parseGwei('3') + SURCHARGE).toString(),
                    ),
                },
            })
        })

        it('rejects with an EvmError when the oracle read fails', async () => {
            useRpc({
                eth_call: new EvmRpcErrorFixture(-32000, 'header not found'),
            })

            const error = await buildEthereumSendTransaction(
                testChainContext({ chain }),
                chain,
                request(),
            ).catch((e: unknown) => e)

            expect(isEvmError(error)).toBe(true)
        })
    })

    it.each([ETHEREUM, evmChainOf('arbitrum')])(
        'reads no oracle and carries no surcharge on $row.id',
        async chain => {
            const { built, calls } = builtOn(chain)

            const { payload } = await built

            expect(payload).not.toHaveProperty('surcharge')
            expect(calls).toEqual([])
            expect(ethereumViewOf(await built, chain)).toMatchObject({
                fee: {
                    maxFee: new Decimal((21_000n * parseGwei('5')).toString()),
                },
            })
        },
    )
})
