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

import { Decimal } from 'decimal.js'
import { isAddress, isHex } from 'viem'
import type { Address, Hex } from 'viem'
import { FEE_PRESETS } from '@perawallet/wallet-core-chain-contract'
import type {
    FeePreset,
    KnownSpender,
    TransactionNative,
} from '@perawallet/wallet-core-chain-contract'
import type { EvmNftStandard } from '../blockchain/utils/caip19'
import { isRecord } from './adapter'
import type {
    EvmContractAction,
    EvmContractLabel,
    EvmPermit2Grant,
} from './contract-action-types'
import type { EvmStandardCall } from './standard-call-types'

/** An Ethereum transaction as review and detail screens read it. */
export type EthereumTransactionView = EthereumTransactionViewBase &
    (EthereumPricedView | EthereumPreviewView | EthereumMinedView)

/** The nonce, gas and fees the signature commits to. */
export type EthereumPricedView = {
    isPreview?: false
    nonce: number
    gas: bigint
    /** A dApp's request whose gas limit and fees authorise over twice what the wallet pays at its Fast preset. */
    hasHighFee?: true
    /**
     * Wei. What the transaction is expected to cost at request time, at the
     * tier its tip reaches, with any OP-stack surcharge; display-only, and
     * absent when the request carried no estimate.
     */
    feeEstimate?: { preset: FeePreset; amount: Decimal }
    /**
     * The node's gas estimate reverted and the call was queued with a fallback
     * gas limit, so the review warns it will likely fail. `reason` is the
     * contract's own text.
     */
    revertedEstimate?: { reason?: string }
    /**
     * Wei. `maxFee` is `gas * maxFeePerGas`, the most the signature authorises,
     * plus an OP-stack surcharge with the headroom the Send quote gives it.
     */
    fee: {
        maxFeePerGas: Decimal
        maxPriorityFeePerGas: Decimal
        maxFee: Decimal
    }
}

/**
 * A later transaction of a batch, reviewed before it can be priced: its nonce,
 * gas and fees are set only once the one before it has landed.
 */
export type EthereumPreviewView = {
    isPreview: true
    /**
     * Wei. The most the call can cost once reached: its gas cap at the batch's
     * fee ceiling, plus any OP-stack surcharge with its headroom. Absent when
     * its gas couldn't be estimated at review.
     */
    maxFee?: Decimal
}

/**
 * Wei per gas. The nonce, gas limit and per-gas prices the node reports for a
 * mined transaction: a type-2 one caps its fees, an older one names a single
 * gas price.
 */
export type EthereumOnChainPricing = {
    nonce: number
    gas: bigint
    maxFeePerGas?: Decimal
    maxPriorityFeePerGas?: Decimal
    gasPrice?: Decimal
}

/** A transaction already on chain, read for a detail screen: nothing was signed from it. */
export type EthereumMinedView = {
    isMined: true
    /** Wei the transaction cost in gas, whoever paid it; absent when the history gave none. */
    feePaid?: Decimal
    /** Absent when the transaction wasn't read from the node. */
    onChain?: EthereumOnChainPricing
}

type EthereumTransactionViewBase = {
    kind:
        | 'transfer'
        | 'token-transfer'
        | 'nft-transfer'
        | 'contract-call'
        | 'swap-call'
    from: Address
    /** Absent for a contract creation. */
    to?: Address
    /** Wei. */
    value: Decimal
    /** Calldata as sent; `'0x'` when empty. */
    data: Hex
    /** First four bytes of `data`; absent when `data` is shorter. */
    selector?: Hex
    /** Only on a verified token transfer; `amount` in the token's base units. */
    token?: { contract: Address; to: Address; amount: Decimal }
    /**
     * Only on a verified NFT transfer. `assetId` is the app's NFT id, `tokenId`
     * a decimal uint256 and `amount` the quantity in base units, which an NFT's
     * zero decimals make its display units too.
     */
    nft?: {
        assetId: string
        contract: Address
        tokenId: string
        standard: EvmNftStandard
        to: Address
        amount: Decimal
    }
    /**
     * Only on a contract call whose calldata is a standard token function, or
     * a grant to sign in any encoding a token contract may accept. It
     * is a fact about the bytes, so it is set whatever the chain's
     * capabilities. The review shows an approval unless the wallet built the
     * call, and a transfer only while `contractDecoding` is on; the
     * address-safety check reads it regardless.
     */
    call?: EvmStandardCall
    /**
     * Only on a contract call to a contract in the chain's well-known registry.
     * Like `call`, a fact about the bytes: the review shows it only while
     * `contractDecoding` is on.
     */
    knownContract?: EvmContractLabel
    /** Only with a `permit2Grant`, or an `approve` or `increase-allowance` `call`, whose spender is in the registry. */
    knownSpender?: KnownSpender
    /**
     * Only with an `approve` `call` whose token the local asset store holds as
     * an NFT and not as a fungible token: the NFT asset id it grants, so its
     * value is a token id, not an allowance.
     */
    nftApproval?: string
    /**
     * Only on a non-zero `approve` sent to Permit2. Not a `call`: the allowance
     * has an expiration no standard call can show, so the review warns of it
     * beside the unknown-call notice instead of explaining it.
     */
    permit2Grant?: EvmPermit2Grant
    /** Only with `knownContract`: what the calldata proves the call does. */
    action?: EvmContractAction
}

const KINDS: readonly string[] = [
    'transfer',
    'token-transfer',
    'nft-transfer',
    'contract-call',
    'swap-call',
]

const isAddressValue = (value: unknown): value is Address =>
    typeof value === 'string' && isAddress(value)

const isHexValue = (value: unknown): value is Hex =>
    typeof value === 'string' && isHex(value)

const isOptional = <T>(
    value: unknown,
    check: (value: unknown) => value is T,
): boolean => value === undefined || check(value)

const isToken = (value: unknown): boolean =>
    isRecord(value) &&
    isAddressValue(value.contract) &&
    isAddressValue(value.to) &&
    Decimal.isDecimal(value.amount)

const isNft = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.assetId === 'string' &&
    isAddressValue(value.contract) &&
    typeof value.tokenId === 'string' &&
    /^\d+$/.test(value.tokenId) &&
    (value.standard === 'erc721' || value.standard === 'erc1155') &&
    isAddressValue(value.to) &&
    Decimal.isDecimal(value.amount)

const isDigits = (value: unknown): boolean =>
    typeof value === 'string' && /^\d+$/.test(value)

const isNftItem = (value: unknown): boolean =>
    isRecord(value) &&
    isDigits(value.tokenId) &&
    Decimal.isDecimal(value.amount)

const isTransferParties = (value: Record<string, unknown>): boolean =>
    isAddressValue(value.from) && isAddressValue(value.to)

const isStandardCall = (value: unknown): boolean => {
    if (!isRecord(value) || !isAddressValue(value.contract)) return false
    switch (value.kind) {
        case 'transfer':
        case 'transfer-from': {
            return isTransferParties(value) && Decimal.isDecimal(value.value)
        }
        case 'erc721-safe-transfer': {
            return isTransferParties(value) && isDigits(value.tokenId)
        }
        case 'erc1155-transfer': {
            return (
                isTransferParties(value) &&
                Array.isArray(value.items) &&
                value.items.length > 0 &&
                value.items.every(isNftItem)
            )
        }
        case 'approve':
        case 'increase-allowance': {
            return (
                isAddressValue(value.spender) && Decimal.isDecimal(value.value)
            )
        }
        case 'set-approval-for-all': {
            return (
                isAddressValue(value.operator) &&
                typeof value.isApproved === 'boolean'
            )
        }
        default: {
            return false
        }
    }
}

const isPermit2Grant = (value: unknown): boolean =>
    isRecord(value) &&
    isAddressValue(value.contract) &&
    isAddressValue(value.spender) &&
    Decimal.isDecimal(value.value)

const KNOWN_CONTRACT_KINDS: readonly unknown[] = [
    'uniswap-universal-router',
    'uniswap-permit2',
    'wrapped-native',
    'aave-v3-pool',
    'aave-v3-gateway',
    'aave-v3-rewards',
    'aave-v3-adapter',
    'uniswap-v3-position-manager',
    'uniswap-v4-position-manager',
    'across-spoke-pool',
]

const isKnownContract = (value: unknown): boolean =>
    isRecord(value) &&
    KNOWN_CONTRACT_KINDS.includes(value.kind) &&
    typeof value.name === 'string' &&
    isOptional(
        value.projectDomain,
        (domain): domain is string => typeof domain === 'string',
    )

const isKnownSpender = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.name === 'string' &&
    isOptional(
        value.projectDomain,
        (domain): domain is string => typeof domain === 'string',
    )

const isActionAsset = (value: unknown): boolean =>
    isRecord(value) &&
    (value.kind === 'native' ||
        (value.kind === 'token' && isAddressValue(value.contract)))

const isSwapLeg = (value: unknown): boolean =>
    isRecord(value) &&
    isActionAsset(value.asset) &&
    Decimal.isDecimal(value.amount) &&
    (value.bound === 'exact' ||
        value.bound === 'at-most' ||
        value.bound === 'at-least')

const isSwapFee = (value: unknown): boolean =>
    isRecord(value) &&
    isAddressValue(value.token) &&
    isAddressValue(value.recipient) &&
    isRecord(value.size) &&
    ((value.size.kind === 'bips' &&
        Number.isInteger(value.size.bips) &&
        (value.size.bips as number) > 0 &&
        (value.size.bips as number) <= 10_000) ||
        (value.size.kind === 'amount' && Decimal.isDecimal(value.size.amount)))

const isLiquidityDeposit = (value: unknown): boolean =>
    isRecord(value) &&
    isActionAsset(value.asset) &&
    Decimal.isDecimal(value.maxAmount)

const isLiquidityPosition = (value: unknown): boolean =>
    isRecord(value) &&
    (value.kind === 'new' ||
        (value.kind === 'existing' && isDigits(value.tokenId)))

const isContractAction = (value: unknown): boolean => {
    if (!isRecord(value)) return false
    switch (value.kind) {
        case 'swap': {
            return (
                isSwapLeg(value.input) &&
                isSwapLeg(value.output) &&
                Array.isArray(value.fees) &&
                value.fees.every(isSwapFee)
            )
        }
        case 'wrap':
        case 'unwrap': {
            return Decimal.isDecimal(value.amount)
        }
        case 'supply':
        case 'withdraw':
        case 'borrow':
        case 'repay': {
            return (
                isActionAsset(value.asset) &&
                Decimal.isDecimal(value.amount) &&
                typeof value.isEntireBalance === 'boolean'
            )
        }
        case 'bridge': {
            return (
                isActionAsset(value.asset) &&
                Decimal.isDecimal(value.amount) &&
                Number.isSafeInteger(value.destinationChainId) &&
                (value.destinationChainId as number) > 0
            )
        }
        case 'add-liquidity': {
            return (
                Array.isArray(value.deposits) &&
                value.deposits.length <= 2 &&
                value.deposits.every(isLiquidityDeposit) &&
                isLiquidityPosition(value.position)
            )
        }
        case 'remove-liquidity': {
            return (
                isDigits(value.tokenId) && typeof value.isClosing === 'boolean'
            )
        }
        case 'collect-fees': {
            return isDigits(value.tokenId)
        }
        default: {
            return false
        }
    }
}

const isFee = (value: unknown): boolean =>
    isRecord(value) &&
    Decimal.isDecimal(value.maxFeePerGas) &&
    Decimal.isDecimal(value.maxPriorityFeePerGas) &&
    Decimal.isDecimal(value.maxFee)

const isRevertedEstimate = (value: unknown): boolean =>
    isRecord(value) &&
    (value.reason === undefined || typeof value.reason === 'string')

const isFeeEstimate = (value: unknown): boolean =>
    isRecord(value) &&
    FEE_PRESETS.some(preset => preset === value.preset) &&
    Decimal.isDecimal(value.amount)

const isOptionalDecimal = (value: unknown): boolean =>
    value === undefined || Decimal.isDecimal(value)

const isOnChainPricing = (value: unknown): boolean =>
    isRecord(value) &&
    typeof value.nonce === 'number' &&
    typeof value.gas === 'bigint' &&
    isOptionalDecimal(value.maxFeePerGas) &&
    isOptionalDecimal(value.maxPriorityFeePerGas) &&
    isOptionalDecimal(value.gasPrice)

const isView = (value: unknown): value is EthereumTransactionView =>
    isRecord(value) &&
    typeof value.kind === 'string' &&
    KINDS.includes(value.kind) &&
    isAddressValue(value.from) &&
    isOptional(value.to, isAddressValue) &&
    Decimal.isDecimal(value.value) &&
    isHexValue(value.data) &&
    isOptional(value.selector, isHexValue) &&
    ((value.isPreview === true && isOptionalDecimal(value.maxFee)) ||
        (value.isMined === true &&
            (value.feePaid === undefined || Decimal.isDecimal(value.feePaid)) &&
            (value.onChain === undefined || isOnChainPricing(value.onChain))) ||
        ((value.isPreview === undefined || value.isPreview === false) &&
            typeof value.nonce === 'number' &&
            typeof value.gas === 'bigint' &&
            (value.hasHighFee === undefined || value.hasHighFee === true) &&
            (value.feeEstimate === undefined ||
                isFeeEstimate(value.feeEstimate)) &&
            (value.revertedEstimate === undefined ||
                isRevertedEstimate(value.revertedEstimate)) &&
            isFee(value.fee))) &&
    (value.token === undefined || isToken(value.token)) &&
    (value.nft === undefined || isNft(value.nft)) &&
    (value.call === undefined ||
        (value.kind === 'contract-call' && isStandardCall(value.call))) &&
    (value.knownContract === undefined ||
        (value.kind === 'contract-call' &&
            isKnownContract(value.knownContract))) &&
    (value.knownSpender === undefined ||
        (value.kind === 'contract-call' &&
            isKnownSpender(value.knownSpender))) &&
    (value.nftApproval === undefined ||
        (value.kind === 'contract-call' &&
            typeof value.nftApproval === 'string' &&
            isRecord(value.call) &&
            value.call.kind === 'approve')) &&
    (value.permit2Grant === undefined ||
        (value.kind === 'contract-call' &&
            isPermit2Grant(value.permit2Grant))) &&
    (value.action === undefined ||
        (value.kind === 'contract-call' &&
            value.knownContract !== undefined &&
            isContractAction(value.action)))

export const toEthereumNative = (
    view: EthereumTransactionView,
): TransactionNative => ({ family: 'evm', transaction: view })

/** @throws unless `native` is an Ethereum transaction view. */
export const readEthereumNative = (
    native: TransactionNative,
): EthereumTransactionView => {
    if (native.family !== 'evm') {
        throw new Error(`Not an Ethereum transaction view: ${native.family}`)
    }
    if (!isView(native.transaction)) {
        throw new Error('The Ethereum transaction view is malformed')
    }
    return native.transaction
}
