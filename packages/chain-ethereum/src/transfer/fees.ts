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
    parseAbi,
    serializeTransaction,
    size,
    type AccessList,
    type Address,
    type FeeValuesEIP1559,
    type Hex,
    type PublicClient,
    type TransactionSerializableEIP1559,
} from 'viem'
import { Decimal } from 'decimal.js'
import {
    FEE_PRESETS,
    type FeeEstimate,
    type FeePreset,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { EvmChain } from '../chains/types'
import type { EvmTransferCall } from './builder'

/**
 * Gas is in gas units; every fee is in wei per gas, and `baseFeePerGas` is the
 * next block's. `gas` is the node's estimate and prices the expected fee;
 * `gasLimit` is what gets signed and prices the maximum. `surcharge` is in wei:
 * what the chain charges on top of gas, priced on the fast preset's
 * transaction and used for every preset.
 */
export type EvmTransferFees = {
    gas: bigint
    gasLimit: bigint
    baseFeePerGas: bigint
    presets: Record<FeePreset, FeeValuesEIP1559>
    surcharge: bigint
}

const FEE_HISTORY_BLOCK_COUNT = 10

const FEE_PRESET_PERCENTILE: Record<FeePreset, number> = {
    slow: 10,
    normal: 50,
    fast: 90,
}

// A heuristic, not a mempool reading: with the base-fee headroom below, a
// percentile tip from recent blocks usually lands within this many blocks.
const FEE_PRESET_EXPECTED_BLOCKS: Record<FeePreset, number> = {
    slow: 5,
    normal: 3,
    fast: 1,
}

const MS_PER_SECOND = 1000

// Doubling the base fee survives several full blocks of base-fee growth; only base fee plus tip is charged.
const BASE_FEE_HEADROOM = 2n

// The oracle prices the L1 fee again when the transaction is broadcast, and an L1 base fee can move
// between the read and then; doubling it keeps a send sized to the quote from being refused.
export const SURCHARGE_HEADROOM = 2n

/**
 * The lowest max fee per gas a send is signed with: the next block's base fee grown by one more full
 * block plus the tip. Ethereum's 1/8 per-block step stands in for every chain; an OP-stack chain with
 * a smaller step is refused a little earlier than it needs to be, never later. Below it the transaction can
 * stall behind a single busy block, and a MAX send has nothing left to replace it with.
 */
export const minMaxFeePerGas = (
    baseFeePerGas: bigint,
    maxPriorityFeePerGas: bigint,
): bigint => (baseFeePerGas * 9n + 7n) / 8n + maxPriorityFeePerGas

// State can change between the estimate and inclusion, so a call that runs
// contract code needs room to spend a little more than it was estimated at.
const GAS_LIMIT_PADDING_NUMERATOR = 6n
const GAS_LIMIT_PADDING_DENOMINATOR = 5n

// What a send with no calldata costs when nothing runs at the recipient.
export const INTRINSIC_TRANSFER_GAS = 21_000n

// A zero tip is never accepted, so this is the least the fallback may floor at.
const MIN_FALLBACK_PRIORITY_FEE = 1n

const compareBigInt = (a: bigint, b: bigint): number => {
    if (a < b) return -1
    if (a > b) return 1
    return 0
}

const larger = (a: bigint, b: bigint): bigint => (a < b ? b : a)

const upperMedian = (values: bigint[]): bigint =>
    values.length === 0
        ? 0n
        : [...values].sort(compareBigInt)[Math.floor(values.length / 2)]

const minPriorityFeeOf = (chain: EvmChain, networkId: NetworkId): bigint =>
    chain.row.fee.kind === 'eip1559-min-tip'
        ? (chain.row.fee.minPriorityFeePerGas[networkId] ?? 0n)
        : 0n

/**
 * Reads EIP-1559 fees at each preset's fee-history percentile. A tip below the
 * chain's minimum, or zero where the chain has none, is raised: the node would
 * drop the transaction.
 */
export const readEvmFeePresets = async (
    client: PublicClient,
    chain: EvmChain,
    networkId: NetworkId,
): Promise<Pick<EvmTransferFees, 'baseFeePerGas' | 'presets'>> => {
    const minPriorityFeePerGas = minPriorityFeeOf(chain, networkId)
    const history = await client.getFeeHistory({
        blockCount: FEE_HISTORY_BLOCK_COUNT,
        rewardPercentiles: FEE_PRESETS.map(
            preset => FEE_PRESET_PERCENTILE[preset],
        ),
    })
    // The last entry is the next block's base fee.
    const baseFeePerGas = history.baseFeePerGas.at(-1)
    if (baseFeePerGas === undefined) {
        throw new Error('The node returned an empty fee history')
    }
    // An empty block reports all-zero rewards and would drag a quiet network's tip to zero. Skipping
    // rows without every preset's column keeps slow <= normal <= fast.
    const rewards = (history.reward ?? []).filter(
        (row, i) =>
            history.gasUsedRatio[i] > 0 && row.length >= FEE_PRESETS.length,
    )
    const percentileTips = FEE_PRESETS.map((_, column) =>
        upperMedian(rewards.map(row => row[column])),
    )
    // A quiet network's history says nothing about the tip, and a node refuses
    // a transaction that tips zero, so the node's own suggestion floors every
    // preset: one shared floor keeps slow <= normal <= fast. A node that
    // suggests nothing still gets a tip.
    const priorityFeeFloor =
        minPriorityFeePerGas === 0n && percentileTips.some(tip => tip === 0n)
            ? larger(
                  await client.estimateMaxPriorityFeePerGas(),
                  MIN_FALLBACK_PRIORITY_FEE,
              )
            : minPriorityFeePerGas
    const presets = Object.fromEntries(
        FEE_PRESETS.map((preset, column) => {
            const percentileTip = percentileTips[column]
            const maxPriorityFeePerGas =
                percentileTip < priorityFeeFloor
                    ? priorityFeeFloor
                    : percentileTip
            return [
                preset,
                {
                    maxPriorityFeePerGas,
                    maxFeePerGas:
                        BASE_FEE_HEADROOM * baseFeePerGas +
                        maxPriorityFeePerGas,
                },
            ]
        }),
    ) as Record<FeePreset, FeeValuesEIP1559>
    return { baseFeePerGas, presets }
}

/** An EIP-1559 transaction with every field that sizes its encoding. Signature fields, if present, are ignored. */
export type EvmPricedTransaction = TransactionSerializableEIP1559 &
    FeeValuesEIP1559 & { chainId: number; nonce: number; gas: bigint }

// viem's estimateL1Fee and estimateOperatorFee serialise with stub nonce, gas
// and fees, which changes the size the oracle prices, so the oracle is read
// directly. Our defineChain declares no contracts either, so viem couldn't find it.
const gasPriceOracleAbi = parseAbi([
    'function getL1Fee(bytes _data) view returns (uint256)',
    'function getOperatorFee(uint256 _gasUsed) view returns (uint256)',
])

// The oracle adds a signature's size itself; a signature in the bytes would be counted twice.
const unsignedEncodingOf = ({
    r: _r,
    s: _s,
    v: _v,
    yParity: _yParity,
    ...unsigned
}: EvmPricedTransaction) =>
    serializeTransaction({
        ...unsigned,
        type: 'eip1559',
    } as TransactionSerializableEIP1559)

/**
 * Wei the chain charges on top of gas for `transaction`: on an OP-stack chain,
 * the oracle's L1 data fee for its unsigned encoding plus its operator fee;
 * elsewhere `0n` with no read. Rejects when a read fails.
 */
export const readEvmSurcharge = async (
    client: PublicClient,
    chain: EvmChain,
    transaction: EvmPricedTransaction,
): Promise<bigint> => {
    const { fee } = chain.row
    if (fee.kind !== 'eip1559-op-stack') return 0n
    const address = fee.gasPriceOracleAddress
    const [l1DataFee, operatorFee] = await Promise.all([
        client.readContract({
            address,
            abi: gasPriceOracleAbi,
            functionName: 'getL1Fee',
            args: [unsignedEncodingOf(transaction)],
        }),
        client.readContract({
            address,
            abi: gasPriceOracleAbi,
            functionName: 'getOperatorFee',
            args: [transaction.gas],
        }),
    ])
    return l1DataFee + operatorFee
}

/** The call as the node estimates it. `value` is in wei. */
export type EvmGasCall = {
    from: Address
    to: Address
    value: bigint
    data?: Hex
    accessList?: AccessList
}

export type EvmGas = Pick<EvmTransferFees, 'gas' | 'gasLimit'>

/**
 * Estimates the call's gas. A call that runs contract code has its limit
 * padded by a fifth, capped at the block gas limit. That is any call with
 * calldata, and a plain send whose estimate is above the intrinsic cost,
 * which shows the recipient ran code (a smart account's receive hook); a send
 * to an account with no code costs what it was estimated at. Rejects with the
 * node's error, a revert included.
 */
export const readEvmGas = async (
    client: PublicClient,
    call: EvmGasCall,
): Promise<EvmGas> => {
    const hasCalldata = hasEvmCalldata(call)
    const latestBlock = () => client.getBlock({ blockTag: 'latest' })
    const [gas, calldataBlock] = await Promise.all([
        client.estimateGas({
            account: call.from,
            to: call.to,
            value: call.value,
            data: call.data,
            ...(call.accessList && { accessList: call.accessList }),
        }),
        hasCalldata ? latestBlock() : undefined,
    ])
    if (!runsEvmCode(call, gas)) {
        return { gas, gasLimit: gas }
    }
    const block = calldataBlock ?? (await latestBlock())
    return { gas, gasLimit: padEvmGasLimit(call, gas, block.gasLimit) }
}

const hasEvmCalldata = (call: Pick<EvmGasCall, 'data'>): boolean =>
    call.data !== undefined && size(call.data) > 0

const runsEvmCode = (call: Pick<EvmGasCall, 'data'>, gas: bigint): boolean =>
    hasEvmCalldata(call) || gas > INTRINSIC_TRANSFER_GAS

/**
 * The gas limit a call is sent with, from the gas units it needs: padded as
 * {@link readEvmGas} pads an estimate, capped at `blockGasLimit` when known.
 */
export const padEvmGasLimit = (
    call: Pick<EvmGasCall, 'data'>,
    gas: bigint,
    blockGasLimit: Optional<bigint>,
): bigint => {
    if (!runsEvmCode(call, gas)) return gas
    const padded =
        (gas * GAS_LIMIT_PADDING_NUMERATOR) / GAS_LIMIT_PADDING_DENOMINATOR
    return blockGasLimit !== undefined && padded > blockGasLimit
        ? blockGasLimit
        : padded
}

/**
 * The prices a dApp asked for, floored at the wallet's own. The dApp's tip
 * counts only as far as its max fee leaves room above the base fee, since
 * that is all it would pay: a legacy `gasPrice` names a total price, so mixing
 * its tip with the preset's larger max fee would charge more than either
 * asked. A dApp that sent only a tip gets the base-fee headroom instead.
 */
export const withRequestedEvmFees = (
    baseFeePerGas: bigint,
    preset: FeeValuesEIP1559,
    requested: Partial<FeeValuesEIP1559>,
): FeeValuesEIP1559 => {
    const requestedTip = requested.maxPriorityFeePerGas ?? 0n
    const requestedTipRoom =
        requested.maxFeePerGas === undefined
            ? requestedTip
            : larger(requested.maxFeePerGas - baseFeePerGas, 0n)
    const maxPriorityFeePerGas = larger(
        preset.maxPriorityFeePerGas,
        requestedTip < requestedTipRoom ? requestedTip : requestedTipRoom,
    )
    const maxFeeFloor =
        requested.maxFeePerGas === undefined
            ? BASE_FEE_HEADROOM * baseFeePerGas + maxPriorityFeePerGas
            : maxPriorityFeePerGas
    const maxFeePerGas = larger(
        larger(preset.maxFeePerGas, requested.maxFeePerGas ?? 0n),
        maxFeeFloor,
    )
    return { maxFeePerGas, maxPriorityFeePerGas }
}

/**
 * The fastest preset whose tip `maxPriorityFeePerGas` reaches; `slow` when it
 * is below every preset. Wei per gas.
 */
export const evmFeePresetOf = (
    maxPriorityFeePerGas: bigint,
    presets: Record<FeePreset, FeeValuesEIP1559>,
): FeePreset => {
    if (maxPriorityFeePerGas >= presets.fast.maxPriorityFeePerGas) return 'fast'
    if (maxPriorityFeePerGas >= presets.normal.maxPriorityFeePerGas) {
        return 'normal'
    }
    return 'slow'
}

/** Estimates the call's gas and reads EIP-1559 fees at each preset's fee-history percentile. */
export const readTransferGasAndPresets = async (
    client: PublicClient,
    call: EvmTransferCall,
    chain: EvmChain,
    networkId: NetworkId,
): Promise<Omit<EvmTransferFees, 'surcharge'>> => {
    const [gas, fees] = await Promise.all([
        readEvmGas(client, call),
        readEvmFeePresets(client, chain, networkId),
    ])
    return { ...gas, ...fees }
}

/** Estimates the call's gas and surcharge, and reads EIP-1559 fees at each preset's fee-history percentile. */
export const readTransferFees = async (
    client: PublicClient,
    call: EvmTransferCall,
    chain: EvmChain,
    networkId: NetworkId,
): Promise<EvmTransferFees> => {
    if (chain.row.fee.kind !== 'eip1559-op-stack') {
        return {
            ...(await readTransferGasAndPresets(
                client,
                call,
                chain,
                networkId,
            )),
            surcharge: 0n,
        }
    }
    const [fees, nonce] = await Promise.all([
        readTransferGasAndPresets(client, call, chain, networkId),
        // The node's pending count can trail the ledger-aware nonce the build
        // allocates; that rarely changes the encoded length, and a fee read must not depend on the ledger.
        client.getTransactionCount({
            address: call.from,
            blockTag: 'pending',
        }),
    ])
    // The fast preset's caps encode longest; one surcharge prices all three presets.
    const surcharge = await readEvmSurcharge(client, chain, {
        type: 'eip1559',
        chainId: call.chainId,
        nonce,
        to: call.to,
        value: call.value,
        data: call.data,
        gas: fees.gas,
        ...fees.presets.fast,
    })
    return { ...fees, surcharge }
}

/**
 * The highest max fee per gas whose worst case, gas x maxFeePerGas plus the surcharge headroom, fits
 * in `maxFee`; all in wei. `0n` when the headroom alone exceeds it.
 */
export const maxFeePerGasWithin = (
    maxFee: bigint,
    gas: bigint,
    surcharge: bigint,
): bigint => {
    const budget = maxFee - SURCHARGE_HEADROOM * surcharge
    return budget <= 0n ? 0n : budget / gas
}

/**
 * Prices each preset at gas x (base fee + tip), and its worst case at gasLimit x maxFeePerGas plus the
 * surcharge with its headroom, in wei.
 */
export const toEvmFeeEstimate = (
    fees: EvmTransferFees,
    preset: FeePreset,
    chain: EvmChain,
): FeeEstimate => {
    const presets = Object.fromEntries(
        FEE_PRESETS.map(name => {
            const { maxFeePerGas, maxPriorityFeePerGas } = fees.presets[name]
            return [
                name,
                {
                    amount: new Decimal(
                        (
                            fees.gas *
                                (fees.baseFeePerGas + maxPriorityFeePerGas) +
                            fees.surcharge
                        ).toString(),
                    ),
                    maxAmount: new Decimal(
                        (
                            fees.gasLimit * maxFeePerGas +
                            SURCHARGE_HEADROOM * fees.surcharge
                        ).toString(),
                    ),
                    estimatedWaitSeconds: Math.max(
                        1,
                        Math.ceil(
                            (FEE_PRESET_EXPECTED_BLOCKS[name] *
                                chain.row.blockTimeMs) /
                                MS_PER_SECOND,
                        ),
                    ),
                },
            ]
        }),
    ) as NonNullable<FeeEstimate['presets']>
    return {
        assetRef: chain.descriptor.nativeAsset.ref,
        amount: presets[preset].amount,
        presets,
    }
}
