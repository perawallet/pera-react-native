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
    getAddress,
    maxUint256,
    pad,
    parseAbi,
    size,
    slice,
    toFunctionSelector,
} from 'viem'
import type { Address, Hex } from 'viem'
import {
    i18nKey,
    networkTierOf,
    type I18nKey,
    type TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import { evmChainOfEip155Id } from '../chains/table'
import type { EvmChain } from '../chains/types'
import type {
    EvmActionAsset,
    EvmContractAction,
    EvmPermit2Grant,
} from './contract-action-types'
import type { KnownEvmContract } from './known-contracts'
import {
    addressArgumentOf,
    argumentWordOf,
    readFunction,
} from './read-function'
import { decodeUniswapV4PositionAction } from './uniswap-v4-positions'
import { decodeUniversalRouterSwap } from './universal-router'
import { toDecimal } from './to-decimal'

type Call = { from: Address; to: Address; data: Hex; value: bigint }

const TITLE_KEYS: Record<EvmContractAction['kind'], I18nKey> = {
    swap: i18nKey('transactions.list_item.swap'),
    wrap: i18nKey('transactions.list_item.wrap'),
    unwrap: i18nKey('transactions.list_item.unwrap'),
    supply: i18nKey('transactions.list_item.supply'),
    withdraw: i18nKey('transactions.list_item.withdraw'),
    borrow: i18nKey('transactions.list_item.borrow'),
    repay: i18nKey('transactions.list_item.repay'),
    bridge: i18nKey('transactions.list_item.bridge'),
    'add-liquidity': i18nKey('transactions.list_item.add_liquidity'),
    'remove-liquidity': i18nKey('transactions.list_item.remove_liquidity'),
    'collect-fees': i18nKey('transactions.list_item.collect_fees'),
}

const CONTRACT_CALL_ICON = 'contract-call'

const WRAPPED_NATIVE_FUNCTIONS = parseAbi([
    'function deposit()',
    'function withdraw(uint256 wad)',
])

const AAVE_POOL_FUNCTIONS = parseAbi([
    'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
    'function supplyWithPermit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
    'function withdraw(address asset, uint256 amount, address to)',
    'function borrow(address asset, uint256 amount, uint256 interestRateMode, uint16 referralCode, address onBehalfOf)',
    'function repay(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf)',
    'function repayWithPermit(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
])

// WrappedTokenGatewayV3: the first argument names a pool the gateway ignores
// for its own immutable one.
const AAVE_GATEWAY_FUNCTIONS = parseAbi([
    'function depositETH(address pool, address onBehalfOf, uint16 referralCode)',
    'function withdrawETH(address pool, uint256 amount, address to)',
    'function borrowETH(address pool, uint256 amount, uint16 referralCode)',
    'function repayETH(address pool, uint256 amount, address onBehalfOf)',
])

const ACROSS_SPOKE_POOL_FUNCTIONS = parseAbi([
    'function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)',
    'function depositV3(address depositor, address recipient, address inputToken, address outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, address exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)',
    'function depositNow(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 fillDeadlineOffset, uint32 exclusivityParameter, bytes message)',
    'function depositV3Now(address depositor, address recipient, address inputToken, address outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, address exclusiveRelayer, uint32 fillDeadlineOffset, uint32 exclusivityParameter, bytes message)',
])

// Integrators append a tag after the arguments that the pool never reads.
const ACROSS_MAX_TRAILING_BYTES = 64

export const PERMIT2_FUNCTIONS = parseAbi([
    'function approve(address token, address spender, uint160 amount, uint48 expiration)',
])

const UNISWAP_V3_MULTICALL = parseAbi(['function multicall(bytes[] data)'])

const UNISWAP_V3_POSITION_FUNCTIONS = parseAbi([
    'struct MintParams { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }',
    'struct IncreaseParams { uint256 tokenId; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; uint256 deadline; }',
    'struct DecreaseParams { uint256 tokenId; uint128 liquidity; uint256 amount0Min; uint256 amount1Min; uint256 deadline; }',
    'struct CollectParams { uint256 tokenId; address recipient; uint128 amount0Max; uint128 amount1Max; }',
    'function mint(MintParams params)',
    'function increaseLiquidity(IncreaseParams params)',
    'function decreaseLiquidity(DecreaseParams params)',
    'function collect(CollectParams params)',
    'function burn(uint256 tokenId)',
    'function refundETH()',
    'function unwrapWETH9(uint256 amountMinimum, address recipient)',
    'function sweepToken(address token, uint256 amountMinimum, address recipient)',
    'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)',
])

const decodeWrappedNativeAction = (call: Call): Optional<EvmContractAction> => {
    const read = readFunction(WRAPPED_NATIVE_FUNCTIONS, call.data)
    if (read?.name === 'deposit' && call.value > 0n) {
        return { kind: 'wrap', amount: toDecimal(call.value) }
    }
    if (read?.name === 'withdraw' && call.value === 0n) {
        return { kind: 'unwrap', amount: toDecimal(read.args[0] as bigint) }
    }
    return undefined
}

// The gateway wraps and unwraps on the signer's behalf, so the native coin is
// what moves; the pool's wrapped-native reserve never reaches the account.
const decodeAaveGatewayAction = (call: Call): Optional<EvmContractAction> => {
    const read = readFunction(AAVE_GATEWAY_FUNCTIONS, call.data)
    if (!read) return undefined
    const { name, args } = read
    const asset = { kind: 'native' } as const
    const isForSigner = (address: unknown) =>
        areEvmAddressesEqual(address as Address, call.from)

    switch (name) {
        case 'depositETH': {
            return call.value > 0n && isForSigner(args[1])
                ? {
                      kind: 'supply',
                      asset,
                      amount: toDecimal(call.value),
                      isEntireBalance: false,
                  }
                : undefined
        }
        case 'withdrawETH': {
            const amount = args[1] as bigint
            return call.value === 0n && isForSigner(args[2])
                ? {
                      kind: 'withdraw',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance: amount === maxUint256,
                  }
                : undefined
        }
        case 'borrowETH': {
            const amount = args[1] as bigint
            return call.value === 0n && amount !== maxUint256
                ? {
                      kind: 'borrow',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance: false,
                  }
                : undefined
        }
        case 'repayETH': {
            // Repays at most the value sent; the gateway refunds any excess.
            return call.value > 0n && isForSigner(args[2])
                ? {
                      kind: 'repay',
                      asset,
                      amount: toDecimal(call.value),
                      isEntireBalance: false,
                  }
                : undefined
        }
    }
    return undefined
}

// Across also pays out on non-EVM networks such as Solana, where the signer's
// padded address is no account they hold; only a mainnet in the chain table
// is known to share the signer's EVM address space.
const isCarriedMainnet = (eip155ChainId: bigint): boolean => {
    if (eip155ChainId > BigInt(Number.MAX_SAFE_INTEGER)) return false
    const found = evmChainOfEip155Id(Number(eip155ChainId))
    return (
        !!found &&
        networkTierOf(found.chain.descriptor, found.networkId) === 'mainnet'
    )
}

// Only a deposit that refunds and pays the signer, with no message for the
// destination to run, proves the funds come back to the signer's own address.
const decodeAcrossDeposit = (
    call: Call,
    wrappedNative: Optional<Address>,
    eip155ChainId: Optional<number>,
): Optional<EvmContractAction> => {
    const read = readFunction(
        ACROSS_SPOKE_POOL_FUNCTIONS,
        call.data,
        ACROSS_MAX_TRAILING_BYTES,
    )
    if (!read) return undefined
    const { name, args } = read
    const isBytes32 = name === 'deposit' || name === 'depositNow'
    const isSigner = (value: unknown) =>
        isBytes32
            ? (value as Hex).toLowerCase() ===
              pad(call.from, { size: 32 }).toLowerCase()
            : areEvmAddressesEqual(value as Address, call.from)
    if (!isSigner(args[0]) || !isSigner(args[1])) return undefined
    if (args.at(-1) !== '0x') return undefined

    const inputAmount = args[4] as bigint
    const destinationChainId = args[6] as bigint
    if (inputAmount <= 0n) return undefined
    if (
        eip155ChainId === undefined ||
        destinationChainId === BigInt(eip155ChainId) ||
        !isCarriedMainnet(destinationChainId)
    ) {
        return undefined
    }

    const word = args[2] as Hex
    if (isBytes32 && BigInt(word) >= 1n << 160n) return undefined
    const inputToken = isBytes32
        ? getAddress(slice(word, 12))
        : getAddress(word)

    let asset: EvmActionAsset
    if (call.value === 0n) {
        asset = { kind: 'token', contract: inputToken }
    } else if (
        wrappedNative &&
        areEvmAddressesEqual(inputToken, wrappedNative) &&
        call.value === inputAmount
    ) {
        asset = { kind: 'native' }
    } else {
        return undefined
    }
    return {
        kind: 'bridge',
        asset,
        amount: toDecimal(inputAmount),
        destinationChainId: Number(destinationChainId),
    }
}

const decodeAavePoolAction = (call: Call): Optional<EvmContractAction> => {
    const read = readFunction(AAVE_POOL_FUNCTIONS, call.data)
    if (!read || call.value !== 0n) return undefined
    const { name, args } = read
    const asset = {
        kind: 'token',
        contract: getAddress(args[0] as Address),
    } as const
    const amount = args[1] as bigint
    const isForSigner = (address: unknown) =>
        areEvmAddressesEqual(address as Address, call.from)
    const isEntireBalance = amount === maxUint256

    switch (name) {
        case 'supply':
        case 'supplyWithPermit': {
            // The pool reads the largest uint256 as "whatever the signer holds" only for withdraw and repay.
            return isForSigner(args[2]) && !isEntireBalance
                ? {
                      kind: 'supply',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance,
                  }
                : undefined
        }
        case 'withdraw': {
            return isForSigner(args[2])
                ? {
                      kind: 'withdraw',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance,
                  }
                : undefined
        }
        case 'borrow': {
            return isForSigner(args[4]) && !isEntireBalance
                ? {
                      kind: 'borrow',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance,
                  }
                : undefined
        }
        case 'repay':
        case 'repayWithPermit': {
            return isForSigner(args[3])
                ? {
                      kind: 'repay',
                      asset,
                      amount: toDecimal(amount),
                      isEntireBalance,
                  }
                : undefined
        }
        default: {
            return undefined
        }
    }
}

type PositionCall = { name: string; args: readonly unknown[] }

type MintParams = {
    token0: Address
    token1: Address
    // A pool fee tier, only compared with the pool creation's.
    fee: unknown
    amount0Desired: bigint
    amount1Desired: bigint
    recipient: Address
}

type TokenIdParams = { tokenId: bigint }

type CollectParams = TokenIdParams & { recipient: Address }

// The manager's own multicall is unwrapped one level: a nested one fails
// `readFunction` because it is not in the allowed set.
const positionCallsOf = (data: Hex): Optional<PositionCall[]> => {
    const multicall = readFunction(UNISWAP_V3_MULTICALL, data)
    const encoded = multicall ? (multicall.args[0] as readonly Hex[]) : [data]
    const calls: PositionCall[] = []
    for (const item of encoded) {
        const read = readFunction(UNISWAP_V3_POSITION_FUNCTIONS, item)
        if (!read) return undefined
        calls.push(read)
    }
    return calls
}

const decodeLiquidityAdd = (
    calls: PositionCall[],
    call: Call,
    wrappedNative: Optional<Address>,
): Optional<EvmContractAction> => {
    const mints = calls.filter(item => item.name === 'mint')
    const increases = calls.filter(item => item.name === 'increaseLiquidity')
    const refunds = calls.filter(item => item.name === 'refundETH')
    const pools = calls.filter(
        item => item.name === 'createAndInitializePoolIfNecessary',
    )
    if (mints.length + increases.length !== 1) return undefined
    if (refunds.length > 1 || pools.length > 1) return undefined
    // Anything else in the batch is a call this decoder doesn't know.
    if (calls.length !== 1 + refunds.length + pools.length) return undefined
    // Leftover ether is only returned to the signer by an explicit refund, and
    // a refund ahead of the add would let the manager pull wrapped ether instead.
    const isRefundLast = calls.at(-1)?.name === 'refundETH'
    if (refunds.length === 1 && !isRefundLast) return undefined
    if (call.value > 0n && !isRefundLast) return undefined

    if (increases.length === 1) {
        if (pools.length > 0) return undefined
        const { tokenId } = increases[0].args[0] as TokenIdParams
        return {
            kind: 'add-liquidity',
            deposits: [],
            position: { kind: 'existing', tokenId: tokenId.toString() },
        }
    }

    const mint = mints[0]
    const params = mint.args[0] as MintParams
    if (!areEvmAddressesEqual(params.recipient, call.from)) return undefined
    if (areEvmAddressesEqual(params.token0, params.token1)) return undefined
    if (pools.length === 1) {
        const [token0, token1, fee] = pools[0].args as [
            Address,
            Address,
            number,
        ]
        const isBeforeMint = calls.indexOf(pools[0]) < calls.indexOf(mint)
        if (
            !isBeforeMint ||
            !areEvmAddressesEqual(token0, params.token0) ||
            !areEvmAddressesEqual(token1, params.token1) ||
            fee !== params.fee
        ) {
            return undefined
        }
    }

    const sides = [
        { token: params.token0, max: params.amount0Desired },
        { token: params.token1, max: params.amount1Desired },
    ]
    const isWrapped = (token: Address) =>
        !!wrappedNative && areEvmAddressesEqual(token, wrappedNative)
    const isPaidInNative = call.value > 0n
    if (isPaidInNative) {
        const wrapped = sides.filter(side => isWrapped(side.token))
        if (wrapped.length !== 1 || wrapped[0].max > call.value) {
            return undefined
        }
    }
    return {
        kind: 'add-liquidity',
        deposits: sides.map(side => ({
            asset:
                isPaidInNative && isWrapped(side.token)
                    ? { kind: 'native' as const }
                    : {
                          kind: 'token' as const,
                          contract: getAddress(side.token),
                      },
            maxAmount: toDecimal(side.max),
        })),
        position: { kind: 'new' },
    }
}

const decodeLiquidityRemove = (
    calls: PositionCall[],
    call: Call,
): Optional<EvmContractAction> => {
    if (call.value !== 0n) return undefined
    const [decrease, collect, ...rest] = calls
    if (decrease?.name !== 'decreaseLiquidity') return undefined
    if (collect?.name !== 'collect') return undefined
    const { tokenId } = decrease.args[0] as TokenIdParams
    const collected = collect.args[0] as CollectParams
    if (collected.tokenId !== tokenId) return undefined

    const burn = rest.at(-1)?.name === 'burn' ? rest.at(-1) : undefined
    if (burn && (burn.args[0] as bigint) !== tokenId) return undefined
    const payouts = burn ? rest.slice(0, -1) : rest
    const isForSigner = (address: unknown) =>
        areEvmAddressesEqual(address as Address, call.from)
    const isPaidToSigner = (payout: PositionCall) =>
        (payout.name === 'unwrapWETH9' && isForSigner(payout.args[1])) ||
        (payout.name === 'sweepToken' && isForSigner(payout.args[2]))
    if (!payouts.every(isPaidToSigner)) return undefined

    // A zero recipient leaves the proceeds in the manager, where anyone can sweep
    // them, and neither collect nor decrease names the pool's tokens, so a later
    // sweep can't be tied to them. Only a collect straight to the signer is proven.
    if (!isForSigner(collected.recipient)) return undefined

    return {
        kind: 'remove-liquidity',
        tokenId: tokenId.toString(),
        isClosing: !!burn,
    }
}

// The same proof as a removal's: the collect pays the signer directly, so the
// fees can't sit in the manager for anyone to sweep.
const decodeFeeCollect = (
    calls: PositionCall[],
    call: Call,
): Optional<EvmContractAction> => {
    if (call.value !== 0n || calls.length !== 1) return undefined
    const [collect] = calls
    if (collect.name !== 'collect') return undefined
    const { tokenId, recipient } = collect.args[0] as CollectParams
    return areEvmAddressesEqual(recipient, call.from)
        ? { kind: 'collect-fees', tokenId: tokenId.toString() }
        : undefined
}

const decodeUniswapV3PositionAction = (
    call: Call,
    wrappedNative: Optional<Address>,
): Optional<EvmContractAction> => {
    const calls = positionCallsOf(call.data)
    if (!calls) return undefined
    if (calls[0]?.name === 'collect') return decodeFeeCollect(calls, call)
    if (
        calls.some(
            item => item.name === 'mint' || item.name === 'increaseLiquidity',
        )
    ) {
        return decodeLiquidityAdd(calls, call, wrappedNative)
    }
    return decodeLiquidityRemove(calls, call)
}

/**
 * What a call to a known contract does, or undefined unless its calldata
 * decodes exactly to an action this knows. `eip155ChainId` is the chain the
 * call runs on; no bridge decodes without it. Never throws.
 */
export const decodeEvmContractAction = (
    call: Call,
    contract: KnownEvmContract,
    wrappedNative: Optional<Address>,
    eip155ChainId?: number,
): Optional<EvmContractAction> => {
    try {
        switch (contract.kind) {
            case 'uniswap-universal-router': {
                return decodeUniversalRouterSwap(
                    call,
                    wrappedNative,
                    contract.universalRouterVersion,
                )
            }
            case 'wrapped-native': {
                return decodeWrappedNativeAction(call)
            }
            case 'aave-v3-pool': {
                return decodeAavePoolAction(call)
            }
            case 'aave-v3-gateway': {
                return decodeAaveGatewayAction(call)
            }
            case 'uniswap-v3-position-manager': {
                return decodeUniswapV3PositionAction(call, wrappedNative)
            }
            case 'uniswap-v4-position-manager': {
                return decodeUniswapV4PositionAction(call)
            }
            case 'across-spoke-pool': {
                return decodeAcrossDeposit(call, wrappedNative, eip155ChainId)
            }
            case 'uniswap-permit2':
            case 'aave-v3-rewards':
            case 'aave-v3-adapter': {
                return undefined
            }
        }
    } catch {
        return undefined
    }
}

/**
 * A Permit2 `approve`, or undefined unless the calldata re-encodes to exactly
 * it and the call sends no ether. `amount` is in base units of `token`. Never
 * throws. Review reads only a zero one, as a revoke (`permit2RevocationOf`).
 */
export const decodePermit2Approval = (call: {
    data: Hex
    value: bigint
}): Optional<{ token: Address; spender: Address; amount: bigint }> => {
    if (call.value !== 0n) return undefined
    try {
        const read = readFunction(PERMIT2_FUNCTIONS, call.data)
        if (!read) return undefined
        const [token, spender, amount] = read.args as [Address, Address, bigint]
        return {
            token: getAddress(token),
            spender: getAddress(spender),
            amount,
        }
    } catch {
        return undefined
    }
}

/** What a Permit2 `approve` lets in, whatever its encoding or ether: for warning and screening only. */
export const readPermit2Approval = (data: Hex): Optional<EvmPermit2Grant> =>
    size(data) >= 4 &&
    slice(data, 0, 4).toLowerCase() === toFunctionSelector(PERMIT2_FUNCTIONS[0])
        ? {
              contract: addressArgumentOf(data, 0),
              spender: addressArgumentOf(data, 1),
              value: toDecimal(BigInt(argumentWordOf(data, 2))),
          }
        : undefined

/** The review and history title for an action: `transactions.list_item.<kind>`. */
export const contractActionTitleKeyOf = (action: EvmContractAction): I18nKey =>
    TITLE_KEYS[action.kind]

/**
 * Whether a decoded action stands in for the unknown-contract notice. A swap
 * that pays a third party out of its output doesn't: the notice stays beside
 * the fee, so a fee can never be what silences it. Neither does an increase of
 * an existing position: the manager doesn't check who owns it, so the calldata
 * can't show the deposit is the signer's.
 */
export const hidesUnknownContractNotice = (
    action: Optional<EvmContractAction>,
): boolean => {
    if (!action) return false
    if (action.kind === 'swap') return action.fees.length === 0
    return !(
        action.kind === 'add-liquidity' && action.position.kind === 'existing'
    )
}

/** A contract call's summary, titled for what its calldata proves it does. */
export const contractActionSummary = (
    action: EvmContractAction,
    call: { from: Address; to?: Address; data: Hex; value: bigint },
    chain: EvmChain,
): TransactionSummary => ({
    kind: action.kind === 'swap' ? 'swap' : 'contract-call',
    title: { key: contractActionTitleKeyOf(action) },
    direction: call.value > 0n ? 'out' : 'none',
    ...(call.to && { counterparty: call.to }),
    ...(call.value > 0n && {
        amount: {
            assetRef: chain.descriptor.nativeAsset.ref,
            value: toDecimal(call.value),
        },
    }),
    icon: action.kind === 'swap' ? 'swap' : CONTRACT_CALL_ICON,
})
