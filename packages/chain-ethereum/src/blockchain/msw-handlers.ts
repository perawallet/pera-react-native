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

import { http, HttpResponse, type RequestHandler } from 'msw'
import {
    decodeAbiParameters,
    decodeFunctionData,
    encodeAbiParameters,
    parseAbiParameters,
    encodeFunctionData,
    encodeFunctionResult,
    erc20Abi,
    getAddress,
    getTransactionType,
    isAddress,
    isAddressEqual,
    keccak256,
    multicall3Abi,
    numberToHex,
    parseAbi,
    parseTransaction,
    recoverTransactionAddress,
    serializeTransaction,
    toFunctionSelector,
    type Address,
    type Hex,
    type RpcFeeHistory,
    type RpcTransaction,
    type RpcTransactionReceipt,
    type Signature,
    type TransactionSerializable,
} from 'viem'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { MULTICALL3_ADDRESS } from './utils/erc20'

export type EvmRpcResults = {
    eth_chainId: Hex
    eth_blockNumber: Hex
    eth_getBalance: Hex
    eth_getTransactionCount: Hex
    eth_estimateGas: Hex
    eth_feeHistory: RpcFeeHistory
    /** Only the fields a spec reads; viem formats whatever the block carries. */
    eth_getBlockByNumber: { gasLimit: Hex }
    eth_maxPriorityFeePerGas: Hex
    eth_call: Hex
    eth_sendRawTransaction: Hex
    /** `null` is how a node reports a transaction it hasn't mined yet. */
    eth_getTransactionReceipt: Nullable<RpcTransactionReceipt>
    /** `null` is how a node reports a hash it doesn't hold, mined or pending. */
    eth_getTransactionByHash: Nullable<RpcTransaction>
    /** One simulated block per `blockStateCalls` entry; only the fields a spec reads. */
    eth_simulateV1: EvmSimulatedBlock[]
}

/** A call's `status` is `0x1` when it succeeded. Gas fields are hex gas units. */
export type EvmSimulatedBlock = {
    gasLimit?: Hex
    calls: {
        status: '0x1' | '0x0'
        gasUsed: Hex
        maxUsedGas?: Hex
        returnData: Hex
        logs: []
    }[]
}

export type EvmRpcMethod = keyof EvmRpcResults

const JSON_RPC_METHOD_NOT_FOUND = -32_601
const JSON_RPC_INVALID_REQUEST = -32_600

export class EvmRpcErrorFixture {
    constructor(
        readonly code: number,
        readonly message: string,
        readonly data?: unknown,
    ) {}
}

/** A call whose failure fails any Multicall3 aggregate naming it as a whole, even where the call allows failure. */
export class EvmAggregateFailure extends EvmRpcErrorFixture {}

/** A call that burns the gas of any Multicall3 aggregate naming it. */
export class EvmCallBurnsGas extends EvmAggregateFailure {
    constructor() {
        super(-32_000, 'out of gas')
    }
}

type Outcome<M extends EvmRpcMethod> = EvmRpcResults[M] | EvmRpcErrorFixture

export type EvmRpcResponder<M extends EvmRpcMethod> =
    | Outcome<M>
    | ((params: readonly unknown[]) => Outcome<M>)

export type EvmRpcFixtures = {
    /** Defaults to every host; only JSON-RPC bodies are answered either way. */
    rpcUrl?: string
    responses?: { [M in EvmRpcMethod]?: EvmRpcResponder<M> }
}

const GWEI = '0x3b9aca00'

const OP_STACK_GAS_PRICE_ORACLE: Address =
    '0x420000000000000000000000000000000000000F'

const opStackOracleAbi = parseAbi([
    'function getL1Fee(bytes _data) view returns (uint256)',
    'function getOperatorFee(uint256 _gasUsed) view returns (uint256)',
])

/** Wei the default node's GasPriceOracle quotes for any transaction's L1 data, about what Base charges a transfer. */
const DEFAULT_OP_STACK_L1_FEE = 2_000_000_000_000n
/** Wei the default node's GasPriceOracle quotes as the operator fee for any gas. */
const DEFAULT_OP_STACK_OPERATOR_FEE = 0n

// Answers only the OP-stack oracle, so an OP-stack chain's fees price as a node
// would; any other call gets empty return data, as a target with no code does.
const defaultEthCall = (params: readonly unknown[]): Hex => {
    const { to, data } = params[0] as { to?: Hex; data?: Hex }
    if (
        !to ||
        !data ||
        !isAddress(to) ||
        !isAddressEqual(to, OP_STACK_GAS_PRICE_ORACLE)
    ) {
        return '0x'
    }
    const { functionName } = decodeFunctionData({ abi: opStackOracleAbi, data })
    return encodeFunctionResult({
        abi: opStackOracleAbi,
        functionName,
        result:
            functionName === 'getL1Fee'
                ? DEFAULT_OP_STACK_L1_FEE
                : DEFAULT_OP_STACK_OPERATOR_FEE,
    })
}

/** Mainnet, an empty account at block 1, and a 1 gwei base fee and tip. */
export const DEFAULT_EVM_RPC_RESPONSES: {
    [M in EvmRpcMethod]: EvmRpcResponder<M>
} = {
    eth_chainId: '0x1',
    eth_blockNumber: '0x1',
    eth_getBalance: '0x0',
    eth_getTransactionCount: '0x0',
    eth_estimateGas: '0x5208',
    eth_feeHistory: {
        oldestBlock: '0x1',
        baseFeePerGas: [GWEI, GWEI],
        gasUsedRatio: [0.5],
        reward: [[GWEI, GWEI, GWEI]],
    },
    // 30M gas, a typical block gas limit.
    eth_getBlockByNumber: { gasLimit: '0x1c9c380' },
    eth_maxPriorityFeePerGas: GWEI,
    eth_call: defaultEthCall,
    // The hash a node returns is the keccak of the signed payload.
    eth_sendRawTransaction: params => keccak256(params[0] as Hex),
    eth_getTransactionReceipt: null,
    eth_getTransactionByHash: null,
    // Unsupported by default, as on a node without it: a spec that wants a
    // batch simulated answers it.
    eth_simulateV1: new EvmRpcErrorFixture(
        JSON_RPC_METHOD_NOT_FOUND,
        'the method eth_simulateV1 does not exist/is not available',
    ),
}

/** A mined legacy transaction between two placeholder addresses; pass the fields the test asserts on. */
export const evmRpcTransaction = (
    overrides: Partial<RpcTransaction> & { hash: Hex },
): RpcTransaction =>
    ({
        blockHash: `0x${'11'.repeat(32)}`,
        blockNumber: '0x1',
        transactionIndex: '0x0',
        from: `0x${'00'.repeat(19)}aa`,
        to: `0x${'00'.repeat(19)}bb`,
        value: '0x0',
        input: '0x',
        nonce: '0x0',
        gas: '0x5208',
        gasPrice: GWEI,
        type: '0x0',
        v: '0x1b',
        r: '0x1',
        s: '0x1',
        ...overrides,
    }) as RpcTransaction

const RPC_TRANSACTION_TYPE = {
    legacy: '0x0',
    eip2930: '0x1',
    eip1559: '0x2',
    eip4844: '0x3',
    eip7702: '0x4',
} as const

// Keys stay in the keystore; any curve point's x recovers to some sender.
const STAND_IN_SIGNATURE = {
    r: '0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
    s: '0x1',
    v: 27n,
    yParity: 0,
} as const

const toRpcQuantities = (value: unknown): unknown => {
    if (typeof value === 'bigint' || typeof value === 'number') {
        return numberToHex(value)
    }
    if (Array.isArray(value)) return value.map(toRpcQuantities)
    if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
                key,
                toRpcQuantities(item),
            ]),
        )
    }
    return value
}

/**
 * `tx` mined and signed, with the `hash` and `from` its signed bytes give. Pass
 * a `signature` precomputed over `tx` to choose the sender; the default
 * recovers to an arbitrary one.
 */
export const evmSignedRpcTransaction = async (
    tx: TransactionSerializable,
    signature: Signature = STAND_IN_SIGNATURE,
): Promise<RpcTransaction> => {
    const raw = serializeTransaction(tx, signature)
    const { data, to, gas = 0n, ...fields } = parseTransaction(raw)
    return evmRpcTransaction({
        gas: numberToHex(gas),
        gasPrice: '0x0',
        ...(toRpcQuantities(fields) as object),
        hash: keccak256(raw),
        from: await recoverTransactionAddress({ serializedTransaction: raw }),
        type: RPC_TRANSACTION_TYPE[getTransactionType(tx)],
        to: to ?? null,
        input: data ?? '0x',
    } as Partial<RpcTransaction> & { hash: Hex })
}

/** A mined, successful receipt; pass the fields the test asserts on. */
export const evmTransactionReceipt = (
    overrides: Partial<RpcTransactionReceipt> & { transactionHash: Hex },
): RpcTransactionReceipt => ({
    blockHash: `0x${'11'.repeat(32)}`,
    blockNumber: '0x1',
    contractAddress: null,
    cumulativeGasUsed: '0x5208',
    effectiveGasPrice: GWEI,
    from: `0x${'00'.repeat(20)}`,
    gasUsed: '0x5208',
    logs: [],
    logsBloom: `0x${'00'.repeat(256)}`,
    status: '0x1',
    to: `0x${'00'.repeat(20)}`,
    transactionIndex: '0x0',
    type: '0x2',
    ...overrides,
})

type JsonRpcRequest = {
    jsonrpc: '2.0'
    id: number | string | null
    method: string
    params?: unknown[]
}

const isJsonRpcRequest = (value: unknown): value is JsonRpcRequest =>
    typeof value === 'object' &&
    value !== null &&
    (value as { jsonrpc?: unknown }).jsonrpc === '2.0' &&
    typeof (value as { method?: unknown }).method === 'string'

const errorReply = (id: JsonRpcRequest['id'], error: EvmRpcErrorFixture) => ({
    jsonrpc: '2.0',
    id,
    error: {
        code: error.code,
        message: error.message,
        ...(error.data !== undefined && { data: error.data }),
    },
})

const respond = <M extends EvmRpcMethod>(
    responder: EvmRpcResponder<M>,
    params: readonly unknown[],
): Outcome<M> =>
    typeof responder === 'function' ? responder(params) : responder

const GET_ETH_BALANCE_SELECTOR = toFunctionSelector('getEthBalance(address)')

const isMulticall = (method: string, params: readonly unknown[]): boolean => {
    const to = (params[0] as Optional<{ to?: unknown }>)?.to
    return (
        method === 'eth_call' &&
        typeof to === 'string' &&
        isAddress(to) &&
        isAddressEqual(to, MULTICALL3_ADDRESS)
    )
}

const revert = () => new EvmRpcErrorFixture(3, 'execution reverted')

/**
 * Runs Multicall3 `aggregate3` the way a node does, against the other
 * fixtures: `getEthBalance` reads `eth_getBalance`, every other call is an
 * `eth_call` to its target at the same block. A failing call that does not
 * allow failure reverts the whole aggregate.
 */
const answerAggregate3 = (
    params: readonly unknown[],
    responses: Required<EvmRpcFixtures>['responses'],
): Hex | EvmRpcErrorFixture => {
    const [{ data }, blockTag] = params as [{ data: Hex }, unknown]
    const decoded = decodeFunctionData({ abi: multicall3Abi, data })
    if (decoded.functionName !== 'aggregate3') return revert()
    const calls = decoded.args[0] as readonly {
        target: Hex
        allowFailure: boolean
        callData: Hex
    }[]
    const results: { success: boolean; returnData: Hex }[] = []
    for (const { target, allowFailure, callData } of calls) {
        let outcome: Hex | EvmRpcErrorFixture
        if (
            isAddressEqual(target, MULTICALL3_ADDRESS) &&
            callData.startsWith(GET_ETH_BALANCE_SELECTOR)
        ) {
            const [holder] = decodeAbiParameters(
                [{ type: 'address' }],
                `0x${callData.slice(GET_ETH_BALANCE_SELECTOR.length)}`,
            )
            // Lowercase, as viem sends an address to eth_getBalance.
            const wei = respond(responses.eth_getBalance!, [
                holder.toLowerCase(),
                blockTag,
            ])
            outcome =
                wei instanceof EvmRpcErrorFixture
                    ? wei
                    : encodeAbiParameters([{ type: 'uint256' }], [BigInt(wei)])
        } else {
            outcome = respond(responses.eth_call!, [
                { to: target, data: callData },
                blockTag,
            ])
        }
        if (outcome instanceof EvmAggregateFailure) return outcome
        if (outcome instanceof EvmRpcErrorFixture) {
            if (!allowFailure) return revert()
            results.push({ success: false, returnData: '0x' })
        } else {
            results.push({ success: true, returnData: outcome })
        }
    }
    return encodeFunctionResult({
        abi: multicall3Abi,
        functionName: 'aggregate3',
        result: results,
    })
}

const reply = (
    request: JsonRpcRequest,
    responses: Required<EvmRpcFixtures>['responses'],
) => {
    const responder = (
        responses as Record<string, Optional<EvmRpcResponder<EvmRpcMethod>>>
    )[request.method]
    if (responder === undefined) {
        return errorReply(
            request.id,
            new EvmRpcErrorFixture(
                JSON_RPC_METHOD_NOT_FOUND,
                `Method ${request.method} has no fixture`,
            ),
        )
    }
    const params = request.params ?? []
    // A constant eth_call error is the node failing, so it fails a Multicall3
    // call as a whole rather than each call inside it.
    const outcome =
        isMulticall(request.method, params) &&
        !(responses.eth_call instanceof EvmRpcErrorFixture)
            ? answerAggregate3(params, responses)
            : respond(responder, params)
    return outcome instanceof EvmRpcErrorFixture
        ? errorReply(request.id, outcome)
        : { jsonrpc: '2.0', id: request.id, result: outcome }
}

/**
 * One POST handler that answers by JSON-RPC method, batches included. A
 * method without a fixture gets the node's own "method not found" error rather
 * than falling through to the network.
 */
export const evmRpcHandlers = ({
    rpcUrl = '*',
    responses,
}: EvmRpcFixtures = {}): RequestHandler[] => {
    const merged = { ...DEFAULT_EVM_RPC_RESPONSES, ...responses }
    return [
        http.post(rpcUrl, async ({ request }) => {
            const body: unknown = await request
                .clone()
                .json()
                .catch(() => undefined)
            const isBatch = Array.isArray(body)
            const entries: unknown[] = isBatch ? body : [body]
            // Returning nothing passes a non-JSON-RPC POST to the next handler.
            if (!entries.some(isJsonRpcRequest)) return undefined

            const replies = entries.map(entry =>
                isJsonRpcRequest(entry)
                    ? reply(entry, merged)
                    : errorReply(
                          null,
                          new EvmRpcErrorFixture(
                              JSON_RPC_INVALID_REQUEST,
                              'Invalid request',
                          ),
                      ),
            )
            return HttpResponse.json(isBatch ? replies : replies[0])
        }),
    ]
}

export type Erc20Fixture = {
    name: string
    symbol: string
    decimals: number
    /** Base units. */
    totalSupply: bigint
    /** Base units, keyed by checksummed holder; a holder left out has 0. */
    balances?: Record<string, bigint>
    /** Every call "succeeds" with empty return data, as a target with no code does. */
    noCode?: boolean
    /** Every call succeeds with fewer than 32 bytes of return data. */
    shortReturn?: boolean
}

const ERC20_READS = {
    name: (token: Erc20Fixture) =>
        encodeAbiParameters([{ type: 'string' }], [token.name]),
    symbol: (token: Erc20Fixture) =>
        encodeAbiParameters([{ type: 'string' }], [token.symbol]),
    decimals: (token: Erc20Fixture) =>
        encodeAbiParameters([{ type: 'uint8' }], [token.decimals]),
    totalSupply: (token: Erc20Fixture) =>
        encodeAbiParameters([{ type: 'uint256' }], [token.totalSupply]),
} as const

const ERC20_SELECTORS = Object.entries(ERC20_READS).map(
    ([name, encode]) => [toFunctionSelector(`${name}()`), encode] as const,
)

const BALANCE_OF_SELECTOR = toFunctionSelector('balanceOf(address)')

/** The encoded answer, or null where the contract would revert. */
const answerErc20Call = (
    tokens: Record<string, Erc20Fixture>,
    to: Hex,
    data: Hex,
): Nullable<Hex> => {
    const token = tokens[getAddress(to)]
    if (!token) return null
    if (token.noCode) return '0x'
    if (token.shortReturn) return `0x${'00'.repeat(16)}`
    if (data.startsWith(BALANCE_OF_SELECTOR)) {
        const [holder] = decodeAbiParameters(
            [{ type: 'address' }],
            `0x${data.slice(BALANCE_OF_SELECTOR.length)}`,
        )
        return encodeAbiParameters(
            [{ type: 'uint256' }],
            [token.balances?.[getAddress(holder)] ?? 0n],
        )
    }
    const encode = ERC20_SELECTORS.find(([selector]) =>
        data.startsWith(selector),
    )?.[1]
    return encode ? encode(token) : null
}

/**
 * `eth_call` answers for ERC-20 metadata and `balanceOf` reads, keyed by
 * checksummed contract; anything else reverts. `evmRpcHandlers` runs each call
 * of a Multicall3 `aggregate3` through it.
 */
export const erc20CallResponder =
    (
        tokens: Record<string, Erc20Fixture>,
    ): ((params: readonly unknown[]) => Hex | EvmRpcErrorFixture) =>
    params => {
        const { to, data } = params[0] as { to: Hex; data: Hex }
        return (
            answerErc20Call(tokens, to, data) ??
            new EvmRpcErrorFixture(3, 'execution reverted')
        )
    }

export type EvmApprovalFixture = {
    /** Keyed by checksummed token contract; a pair left out reads 0. */
    allowances?: Record<
        string,
        { owner: string; spender: string; amount: bigint }[]
    >
    /** Keyed by checksummed collection contract; a pair left out reads false. */
    operators?: Record<string, { owner: string; operator: string }[]>
    /** A collection's `name()`, keyed by checksummed contract; one left out reverts. */
    names?: Record<string, string>
    /** Permit2 allowances; `expiration` in unix seconds. A pair left out reads 0. */
    permit2?: {
        owner: string
        token: string
        spender: string
        amount: bigint
        expiration: number
    }[]
}

const APPROVAL_READS = parseAbi([
    'function allowance(address owner, address spender) view returns (uint256)',
    'function isApprovedForAll(address owner, address operator) view returns (bool)',
    'function name() view returns (string)',
    'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
])

const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3')

/**
 * `eth_call` answers for `allowance`, `isApprovedForAll`, `name` and Permit2
 * `allowance` reads, keyed by checksummed contract; any other call, or a
 * contract left out, reverts.
 * `evmRpcHandlers` runs each call of a Multicall3 `aggregate3` through it.
 */
export const evmApprovalCallResponder =
    ({
        allowances = {},
        operators = {},
        names = {},
        permit2 = [],
    }: EvmApprovalFixture): ((
        params: readonly unknown[],
    ) => Hex | EvmRpcErrorFixture) =>
    params => {
        const { to, data } = params[0] as { to: Hex; data: Hex }
        const contract = getAddress(to)
        try {
            const read = decodeFunctionData({ abi: APPROVAL_READS, data })
            if (read.functionName === 'allowance' && read.args.length === 3) {
                if (contract !== PERMIT2) return revert()
                const [owner, token, spender] = read.args
                const held = permit2.find(
                    entry =>
                        isAddressEqual(entry.owner as Address, owner) &&
                        isAddressEqual(entry.token as Address, token) &&
                        isAddressEqual(entry.spender as Address, spender),
                )
                return encodeAbiParameters(
                    parseAbiParameters('uint160, uint48, uint48'),
                    [held?.amount ?? 0n, held?.expiration ?? 0, 0],
                )
            }
            if (read.functionName === 'name') {
                const name = names[contract]
                if (name === undefined) return revert()
                return encodeAbiParameters(parseAbiParameters('string'), [name])
            }
            if (read.functionName === 'allowance') {
                const held = allowances[contract]
                if (!held) return revert()
                const [owner, spender] = read.args
                const amount =
                    held.find(
                        entry =>
                            isAddressEqual(entry.owner as Address, owner) &&
                            isAddressEqual(entry.spender as Address, spender),
                    )?.amount ?? 0n
                return encodeFunctionResult({
                    abi: APPROVAL_READS,
                    functionName: 'allowance',
                    result: amount,
                })
            }
            const held = operators[contract]
            if (!held) return revert()
            const [owner, operator] = read.args
            return encodeFunctionResult({
                abi: APPROVAL_READS,
                functionName: 'isApprovedForAll',
                result: held.some(
                    entry =>
                        isAddressEqual(entry.owner as Address, owner) &&
                        isAddressEqual(entry.operator as Address, operator),
                ),
            })
        } catch {
            return revert()
        }
    }

/** An unsigned type 2 call on mainnet, as a router sends it: nonce and gas meant to be replaced. */
export const encodeUnsignedEvmCall = (
    to: Address,
    data: Hex,
    value = 0n,
): Hex =>
    serializeTransaction({
        type: 'eip1559',
        chainId: 1,
        to,
        value,
        data,
        nonce: 99,
        gas: 1n,
        maxFeePerGas: 1n,
        maxPriorityFeePerGas: 1n,
    })

export const encodeErc20Approve = (spender: Address, amount: bigint): Hex =>
    encodeFunctionData({
        abi: erc20Abi,
        functionName: 'approve',
        args: [spender, amount],
    })

export const encodeErc20Transfer = (recipient: Address, amount: bigint): Hex =>
    encodeFunctionData({
        abi: erc20Abi,
        functionName: 'transfer',
        args: [recipient, amount],
    })

/** What a node sees in a raw transaction, `hash` as it answers with it. */
export const readRawEvmTransaction = (raw: Hex) => {
    const { to, nonce, value, chainId } = parseTransaction(raw)
    return { hash: keccak256(raw), to, nonce, value, chainId }
}
