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
import {
    encodeFunctionData,
    erc20Abi,
    getAddress,
    isAddress,
    isHex,
    maxUint256,
    size,
    slice,
} from 'viem'
import type { Address, Hex } from 'viem'
import {
    toScopeKey,
    type ChainScope,
    type DecodedTransactions,
    type ReviewContext,
    type ReviewedTransaction,
    type ReviewWarning,
    type TransactionReviewer,
    type TransactionSummary,
    type UnsignedTransaction,
    i18nKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    toBigInt,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import {
    eip155ChainIdOfNetwork,
    parseEvmNftAssetId,
    type EvmNftStandard,
} from '../blockchain/utils/caip19'
import type { EvmChain } from '../chains/types'
import { SURCHARGE_HEADROOM } from '../transfer/fees'
import {
    encodeEvmNftTransfer,
    readEvmNftTransferAsset,
} from '../transfer/nft-transfer'
import {
    nftSendSubtitle,
    sendSummary,
    spendApprovalSummary,
    swapSummary,
} from '../transfer/summary'
import { readEvmReviewTransaction, readEvmTransaction } from './adapter'
import {
    contractActionSummary,
    decodeEvmContractAction,
    decodePermit2Approval,
    hidesUnknownContractNotice,
    readPermit2Approval,
} from './contract-actions'
import {
    findKnownEvmContract,
    knownSpenderOf,
    wrappedNativeOf,
} from './known-contracts'
import type {
    EthereumPayloadFeeEstimate,
    EthereumRevertedEstimate,
} from './adapter'
import { nftApprovalIdOf, readNftApprovalIds } from './nft-approvals'
import type { EvmPermit2Grant } from './contract-action-types'
import type { EvmStandardCall } from './standard-call-types'
import {
    approvalWarningOf,
    decodeEvmStandardCall,
    isEvmApprovalCall,
    isEvmRevocationCall,
    readEvmApprovalCall,
    standardCallSummary,
} from './standard-calls'
import {
    readEthereumNative,
    toEthereumNative,
    type EthereumMinedView,
    type EthereumOnChainPricing,
    type EthereumPreviewView,
    type EthereumPricedView,
    type EthereumTransactionView,
} from './transaction-view'
import { toDecimal } from './to-decimal'

const CONTRACT_CALL_TITLE_KEY = i18nKey('transactions.list_item.contract_call')

/** Explains a contract call from its calldata; undefined when it can't. */
export type CallRecogniser = (call: {
    to?: Address
    data: Hex
    value: bigint
}) => Optional<TransactionSummary>

const NO_RECOGNITION: CallRecogniser = () => undefined

const SELECTOR_SIZE = 4

/**
 * How far a batch call's max fee per gas may rise over the first call's, as
 * the review priced it, before it is refused rather than signed.
 */
export const BATCH_FEE_CEILING_MULTIPLIER = 2n

/**
 * How far a batch call's gas may rise over its padded estimate at review
 * before it is refused rather than signed: the calls before it change the
 * state it runs against.
 */
export const BATCH_GAS_CEILING_MULTIPLIER = 2n

/**
 * The built call goes where the approved review showed it going, from the same
 * account, with the same value and calldata, and costs no more per gas, nor
 * uses more gas, than the review allowed; only the nonce, gas and fees it
 * gained may differ. What was shown is the pipeline's own record of the
 * review: a preview with its fee and gas ceilings, or the first call as it
 * was priced then.
 */
const matchesPreview = (
    transaction: UnsignedTransaction,
    preview: UnsignedTransaction,
    chain: EvmChain,
): boolean => {
    try {
        if (toScopeKey(transaction.scope) !== toScopeKey(preview.scope)) {
            return false
        }
        const built = readEvmTransaction(transaction, chain)
        const shown = readEvmReviewTransaction(preview, chain)
        const [builtTo, shownTo] = [built.transaction.to, shown.transaction.to]
        const shownFee = shown.transaction.maxFeePerGas
        const ceilingOf = () => {
            if (shown.isPreview) return shown.maxFeePerGasCeiling
            if (shownFee === undefined) return undefined
            return shownFee * BATCH_FEE_CEILING_MULTIPLIER
        }
        const ceiling = ceilingOf()
        const builtFee = built.transaction.maxFeePerGas
        const gasCeiling = shown.isPreview ? shown.gasCeiling : undefined
        return (
            ceiling !== undefined &&
            builtFee !== undefined &&
            builtFee <= ceiling &&
            (gasCeiling === undefined || built.transaction.gas <= gasCeiling) &&
            areEvmAddressesEqual(built.from, shown.from) &&
            typeof builtTo === 'string' &&
            typeof shownTo === 'string' &&
            areEvmAddressesEqual(builtTo, shownTo) &&
            (built.transaction.value ?? 0n) ===
                (shown.transaction.value ?? 0n) &&
            (built.transaction.data ?? '0x').toLowerCase() ===
                (shown.transaction.data ?? '0x').toLowerCase() &&
            (built.transaction.accessList ?? []).length === 0
        )
    } catch {
        return false
    }
}

// An allowlist, so a kind a future recogniser adds stays behind review until it opts in.
const AUTO_APPROVED_KINDS: ReadonlySet<TransactionSummary['kind']> = new Set([
    'transfer',
    'token-transfer',
    'nft-transfer',
    'swap',
    'approval',
])

const viewOfNative = (
    transaction: ReviewedTransaction,
): Optional<EthereumTransactionView> => {
    try {
        return readEthereumNative(transaction.native)
    } catch {
        return undefined
    }
}

// A dApp's call recognised from its calldata keeps a contract-call view, so
// recognition never lets it sign without review; a view that can't be read
// never does either.
const isAutoApproved = (transaction: ReviewedTransaction): boolean => {
    const view = viewOfNative(transaction)
    return (
        AUTO_APPROVED_KINDS.has(transaction.summary.kind) &&
        view !== undefined &&
        view.kind !== 'contract-call' &&
        // A call the node says reverts is never signed unreviewed.
        !('revertedEstimate' in view && view.revertedEstimate)
    )
}

// The wallet's own calls are explained by the proofs their summaries pass.
const recognisedCallOf = (
    call: Optional<EvmStandardCall>,
    context: ReviewContext,
): Optional<EvmStandardCall> =>
    call &&
    !context.isWalletBuilt &&
    (context.capabilities.contractDecoding || isEvmApprovalCall(call))
        ? call
        : undefined

const UNKNOWN_CONTRACT_WARNING: ReviewWarning = {
    type: 'unknown-contract',
    severity: 'warning',
    message:
        "Pera can't tell what this contract call does. Only approve it if you trust the site.",
}

type Pricing = {
    nonce: number
    gas: bigint
    /** Wei. */
    maxFeePerGas: bigint
    /** Wei. */
    maxPriorityFeePerGas: bigint
    hasHighFee?: true
    feeEstimate?: EthereumPayloadFeeEstimate
    revertedEstimate?: EthereumRevertedEstimate
    /** Wei. */
    surcharge?: bigint
}

type Call = {
    from: Address
    to?: Address
    /** Wei. */
    value: bigint
    data: Hex
    /** Absent on a batch preview, which is priced only once it is reached. */
    pricing?: Pricing
    /** Wei. On a batch preview with a gas cap: the most it can cost once reached. */
    previewMaxFee?: bigint
    /** A transaction already on chain: it carries what it cost, not what a signature commits to. */
    mined?: { feePaid?: Decimal; onChain?: EthereumOnChainPricing }
}

// As the Send quote prices its maximum: the surcharge isn't capped by the
// signed gas fields and is priced again at inclusion, so it carries headroom.
const maxFeeOf = ({
    gas,
    maxFeePerGas,
    surcharge = 0n,
}: Pick<Pricing, 'gas' | 'maxFeePerGas' | 'surcharge'>): bigint =>
    gas * maxFeePerGas + SURCHARGE_HEADROOM * surcharge

// The fee shown is the most the signature authorises, so review needs a gas
// limit and a max fee, as signing does.
const readCall = (
    unsigned: UnsignedTransaction,
    chain: EvmChain,
    context?: ReviewContext,
): Call => {
    const {
        from,
        transaction,
        isPreview,
        hasHighFee,
        feeEstimate,
        revertedEstimate,
        surcharge,
        maxFeePerGasCeiling,
        gasCeiling,
        isSurchargeUnknown,
    } = readEvmReviewTransaction(unsigned, chain)
    if (context && toScopeKey(unsigned.scope) !== toScopeKey(context.scope)) {
        throw new Error(
            `The transaction is for ${toScopeKey(unsigned.scope)}, not ${toScopeKey(context.scope)}`,
        )
    }
    const {
        to,
        value = 0n,
        data = '0x',
        nonce = 0,
        gas,
        maxFeePerGas,
        maxPriorityFeePerGas = 0n,
    } = transaction
    if (
        !isPreview &&
        (typeof gas !== 'bigint' || typeof maxFeePerGas !== 'bigint')
    ) {
        throw new Error(
            'The EVM transaction needs a gas limit and a max fee per gas to be reviewed',
        )
    }
    if (
        typeof value !== 'bigint' ||
        !isHex(data) ||
        // viem left-pads odd hex when serialising, so the bytes shown would differ from those signed.
        data.length % 2 !== 0 ||
        (to != null && !isAddress(to)) ||
        (!isPreview &&
            (typeof maxPriorityFeePerGas !== 'bigint' ||
                typeof nonce !== 'number'))
    ) {
        throw new Error('The EVM transaction payload is malformed')
    }
    return {
        from,
        to: to == null ? undefined : getAddress(to),
        value,
        data,
        ...(isPreview &&
            gasCeiling !== undefined &&
            maxFeePerGasCeiling !== undefined &&
            !isSurchargeUnknown && {
                previewMaxFee: maxFeeOf({
                    gas: gasCeiling,
                    maxFeePerGas: maxFeePerGasCeiling,
                    surcharge,
                }),
            }),
        ...(!isPreview && {
            pricing: {
                nonce,
                gas: gas as bigint,
                maxFeePerGas: maxFeePerGas as bigint,
                maxPriorityFeePerGas,
                ...(hasHighFee && { hasHighFee }),
                ...(feeEstimate && { feeEstimate }),
                ...(revertedEstimate && { revertedEstimate }),
                ...(surcharge && { surcharge }),
            },
        }),
    }
}

const pricingOf = (
    call: Call,
):
    | Pick<
          EthereumPricedView,
          'nonce' | 'gas' | 'fee' | 'feeEstimate' | 'revertedEstimate'
      >
    | EthereumPreviewView
    | EthereumMinedView => {
    if (call.pricing) {
        return {
            nonce: call.pricing.nonce,
            gas: call.pricing.gas,
            ...(call.pricing.hasHighFee && { hasHighFee: true as const }),
            ...(call.pricing.revertedEstimate && {
                revertedEstimate: call.pricing.revertedEstimate,
            }),
            ...(call.pricing.feeEstimate && {
                feeEstimate: {
                    preset: call.pricing.feeEstimate.preset,
                    amount: toDecimal(
                        call.pricing.feeEstimate.amount +
                            (call.pricing.surcharge ?? 0n),
                    ),
                },
            }),
            fee: {
                maxFeePerGas: toDecimal(call.pricing.maxFeePerGas),
                maxPriorityFeePerGas: toDecimal(
                    call.pricing.maxPriorityFeePerGas,
                ),
                maxFee: toDecimal(maxFeeOf(call.pricing)),
            },
        }
    }
    if (call.mined) {
        return {
            isMined: true,
            ...(call.mined.feePaid && { feePaid: call.mined.feePaid }),
            ...(call.mined.onChain && { onChain: call.mined.onChain }),
        }
    }
    return {
        isPreview: true,
        ...(call.previewMaxFee !== undefined && {
            maxFee: toDecimal(call.previewMaxFee),
        }),
    }
}

const viewOf = (
    call: Call,
    kind: EthereumTransactionView['kind'],
    {
        token,
        nft,
        call: standard,
        knownContract,
        knownSpender,
        permit2Grant,
        action,
    }: Pick<
        EthereumTransactionView,
        | 'token'
        | 'nft'
        | 'call'
        | 'knownContract'
        | 'knownSpender'
        | 'permit2Grant'
        | 'action'
    > = {},
): EthereumTransactionView => ({
    kind,
    from: call.from,
    ...(call.to && { to: call.to }),
    value: toDecimal(call.value),
    data: call.data,
    ...(size(call.data) >= SELECTOR_SIZE && {
        selector: slice(call.data, 0, SELECTOR_SIZE),
    }),
    ...pricingOf(call),
    ...(token && { token }),
    ...(nft && { nft }),
    ...(standard && { call: standard }),
    ...(knownContract && { knownContract }),
    ...(knownSpender && { knownSpender }),
    ...(permit2Grant && { permit2Grant }),
    ...(action && { action }),
})

// A zero Permit2 `approve` withdraws the spender's allowance whatever its
// expiration, so it reads as the token's own zero `approve`. A non-zero one
// stays a plain contract call, its grant kept apart for warning about it: its
// expiration has no place in an allowance.
const permit2RevocationOf = (call: Call): Optional<EvmStandardCall> => {
    const permit2 = decodePermit2Approval(call)
    return permit2?.amount === 0n
        ? {
              kind: 'approve',
              contract: permit2.token,
              spender: permit2.spender,
              value: new Decimal(0),
          }
        : undefined
}

// Permit2 refuses ether, so a call sending any grants nothing.
const permit2GrantOf = (call: Call): Optional<EvmPermit2Grant> => {
    const permit2 =
        call.value === 0n ? readPermit2Approval(call.data) : undefined
    return permit2?.value.isZero() ? undefined : permit2
}

// A loose encoding proves nothing, so it may add a warning but never drop the
// unknown-call one: a revocation, by either token standard's reading, stays
// unknown, as does a call sending ether, which an approval's review doesn't show.
const looseGrantOf = (call: Call): Optional<EvmStandardCall> => {
    const approval = call.value === 0n ? readEvmApprovalCall(call) : undefined
    return approval &&
        !isEvmRevocationCall(approval) &&
        !isEvmRevocationCall(approval, true)
        ? approval
        : undefined
}

// `eip155ChainId` is unset where the network is unknown: with no chain there is
// no registry to look the target up in.
const contractCallView = (
    call: Call,
    eip155ChainId?: number,
): EthereumTransactionView => {
    const { to } = call
    const known =
        eip155ChainId !== undefined && to
            ? findKnownEvmContract(eip155ChainId, to)
            : undefined
    const standard =
        decodeEvmStandardCall(call) ??
        (call.mined ? undefined : looseGrantOf(call)) ??
        (known?.kind === 'uniswap-permit2'
            ? permit2RevocationOf(call)
            : undefined)
    const permit2Grant =
        !standard && known?.kind === 'uniswap-permit2'
            ? permit2GrantOf(call)
            : undefined
    const allowance =
        standard?.kind === 'approve' || standard?.kind === 'increase-allowance'
            ? standard
            : permit2Grant
    const spender =
        allowance && knownSpenderOf(eip155ChainId, allowance.spender)
    if (eip155ChainId === undefined || !to || !known) {
        return viewOf(call, 'contract-call', {
            ...(standard && { call: standard }),
            ...(spender && { knownSpender: spender }),
        })
    }
    // A standard token call keeps its own review, even to a known contract.
    const action = standard
        ? undefined
        : decodeEvmContractAction(
              { ...call, to },
              known,
              wrappedNativeOf(eip155ChainId),
              eip155ChainId,
          )
    return viewOf(call, 'contract-call', {
        ...(standard && { call: standard }),
        ...(spender && { knownSpender: spender }),
        knownContract: {
            kind: known.kind,
            name: known.name,
            ...(known.projectDomain && { projectDomain: known.projectDomain }),
        },
        ...(permit2Grant && { permit2Grant }),
        ...(action && { action }),
    })
}

const nativeAmount = (chain: EvmChain, value: bigint) => ({
    assetRef: chain.descriptor.nativeAsset.ref,
    value: toDecimal(value),
})

type CallFacts = Pick<Call, 'from' | 'to' | 'value' | 'data'>

const contractCallSummary = (
    call: CallFacts,
    chain: EvmChain,
): TransactionSummary => ({
    kind: 'contract-call',
    title: { key: CONTRACT_CALL_TITLE_KEY },
    direction: call.value > 0n ? 'out' : 'none',
    ...(call.to && { counterparty: call.to }),
    ...(call.value > 0n && { amount: nativeAmount(chain, call.value) }),
    icon: 'contract-call',
})

// A summary is the request's own claim, so only a token transfer the payload
// proves is honoured: re-encoding the claim with the same ERC-20 encoder the
// wallet builds with must give exactly the calldata. This decodes nothing, so
// it is no bundled-ABI recognition and `contractDecoding` doesn't gate it.
const verifiedTokenTransfer = (
    summary: Optional<TransactionSummary>,
    call: Call,
): EthereumTransactionView['token'] => {
    if (summary?.kind !== 'token-transfer' || !call.to || call.value !== 0n) {
        return undefined
    }
    const { amount, counterparty } = summary
    if (
        !amount ||
        typeof amount.assetRef?.assetId !== 'string' ||
        !isAddress(amount.assetRef.assetId) ||
        !areEvmAddressesEqual(call.to, amount.assetRef.assetId) ||
        typeof counterparty !== 'string' ||
        !isAddress(counterparty) ||
        !Decimal.isDecimal(amount.value) ||
        !amount.value.isInteger() ||
        amount.value.isNegative() ||
        amount.value.greaterThan(maxUint256.toString())
    ) {
        return undefined
    }
    const to = getAddress(counterparty)
    const units = toBigInt(amount.value)
    const expected = encodeFunctionData({
        abi: erc20Abi,
        functionName: 'transfer',
        args: [to, units],
    })
    if (expected.toLowerCase() !== call.data.toLowerCase()) return undefined
    return { contract: call.to, to, amount: toDecimal(units) }
}

const NFT_STANDARDS: readonly EvmNftStandard[] = ['erc721', 'erc1155']

// The same proof as a token transfer, with `from` read from the payload: a
// claim naming another holder must not match. The standard is whichever
// encoding gives exactly the calldata; an ERC-721 only ever moves one.
const verifiedNftTransfer = (
    summary: Optional<TransactionSummary>,
    call: Call,
): EthereumTransactionView['nft'] => {
    if (summary?.kind !== 'nft-transfer' || !call.to || call.value !== 0n) {
        return undefined
    }
    const { amount, counterparty } = summary
    const nft =
        typeof amount?.assetRef?.assetId === 'string'
            ? parseEvmNftAssetId(amount.assetRef.assetId)
            : null
    if (
        !amount ||
        !nft ||
        !areEvmAddressesEqual(call.to, nft.contract) ||
        typeof counterparty !== 'string' ||
        !isAddress(counterparty) ||
        !Decimal.isDecimal(amount.value) ||
        !amount.value.isInteger() ||
        amount.value.lte(0) ||
        amount.value.greaterThan(maxUint256.toString())
    ) {
        return undefined
    }
    const to = getAddress(counterparty)
    const units = toBigInt(amount.value)
    const standard = NFT_STANDARDS.find(
        candidate =>
            (candidate !== 'erc721' || units === 1n) &&
            encodeEvmNftTransfer({
                standard: candidate,
                from: call.from,
                to,
                tokenId: nft.tokenId,
                amount: units,
            }).toLowerCase() === call.data.toLowerCase(),
    )
    if (!standard) return undefined
    return {
        assetId: amount.assetRef.assetId,
        contract: nft.contract,
        tokenId: nft.tokenId,
        standard,
        to,
        amount: toDecimal(units),
    }
}

// A swap's own calls: its confirmation sheet showed them and the swap flow
// checked them against the request, so nothing here re-reads the route. An
// approval still has to be one, since its summary is only a claim.
const walletSwapSummary = (
    summary: Optional<TransactionSummary>,
    call: Call,
    chain: EvmChain,
): Optional<TransactionSummary> => {
    if (!call.to || !summary?.amount) return undefined
    if (summary.kind === 'swap') {
        return swapSummary(call.from, call.to, summary.amount)
    }
    const standard = decodeEvmStandardCall(call)
    return summary.kind === 'approval' && standard?.kind === 'approve'
        ? spendApprovalSummary(call.from, standard.spender, {
              assetRef: { chainId: chain.row.id, assetId: standard.contract },
              value: standard.value,
          })
        : undefined
}

/** The view a review screen reads, or null for a payload review would refuse. Never a verified token or NFT transfer: that needs the request's summary. */
export const ethereumViewOf = (
    unsigned: UnsignedTransaction,
    chain: EvmChain,
): Nullable<EthereumTransactionView> => {
    try {
        const call = readCall(unsigned, chain)
        return call.to && size(call.data) === 0
            ? viewOf(call, 'transfer')
            : contractCallView(
                  call,
                  eip155ChainIdOfNetwork(chain, unsigned.scope.networkId),
              )
    } catch {
        return null
    }
}

/**
 * A transaction already on chain, read as a detail screen shows it: a native
 * transfer when there is a `to` and no calldata, else a contract call with
 * the standard call its calldata decodes to exactly, if any, and the known
 * contract and spender it names on `eip155ChainId`. `feePaid` is wei.
 */
export const ethereumMinedViewOf = (
    call: { from: Address; to?: Address; data: Hex; value: bigint },
    feePaid?: Decimal,
    onChain?: EthereumOnChainPricing,
    eip155ChainId?: number,
): EthereumTransactionView => {
    const mined = { ...call, mined: { feePaid, onChain } }
    return call.to && size(call.data) === 0
        ? viewOf(mined, 'transfer')
        : contractCallView(mined, eip155ChainId)
}

/** A native transfer when there is a `to` and no calldata, else a contract call. */
export const ethereumCallSummary = (
    call: CallFacts,
    chain: EvmChain,
): TransactionSummary =>
    call.to && size(call.data) === 0
        ? sendSummary(
              'transfer',
              call.from,
              call.to,
              nativeAmount(chain, call.value),
          )
        : contractCallSummary(call, chain)

// `approve` shares its selector between ERC-20 and ERC-721; the local asset
// store tells which, as the app's presentation reads it.
const withNftApproval = async (
    view: EthereumTransactionView,
    scope: ChainScope,
): Promise<EthereumTransactionView> => {
    if (view.call?.kind !== 'approve') return view
    const nftApproval = nftApprovalIdOf(
        view.call,
        await readNftApprovalIds([view.call], scope),
    )
    return nftApproval ? { ...view, nftApproval } : view
}

const reviewCall = async (
    chain: EvmChain,
    call: Call,
    unsigned: UnsignedTransaction,
    context: ReviewContext,
    recogniseCall: CallRecogniser,
): Promise<ReviewedTransaction> => {
    if (call.to && size(call.data) === 0) {
        return {
            summary: ethereumCallSummary(call, chain),
            native: toEthereumNative(viewOf(call, 'transfer')),
        }
    }
    const { summary } = unsigned
    const token = context.isWalletBuilt
        ? verifiedTokenTransfer(summary, call)
        : undefined
    if (token) {
        return {
            summary: sendSummary('token-transfer', call.from, token.to, {
                assetRef: {
                    chainId: chain.row.id,
                    assetId: token.contract,
                },
                value: token.amount,
            }),
            native: toEthereumNative(viewOf(call, 'token-transfer', { token })),
        }
    }
    const nft = context.isWalletBuilt
        ? verifiedNftTransfer(summary, call)
        : undefined
    if (nft) {
        // A label only: the bytes above already proved the contract and token
        // id, so a failed store read falls back to the contract, never fails review.
        const stored = await readEvmNftTransferAsset(
            unsigned.scope,
            nft.assetId,
        ).catch(() => null)
        return {
            summary: sendSummary(
                'nft-transfer',
                call.from,
                nft.to,
                {
                    assetRef: { chainId: chain.row.id, assetId: nft.assetId },
                    value: nft.amount,
                },
                nftSendSubtitle(
                    stored?.collectionName ?? nft.contract,
                    nft.tokenId,
                ),
            ),
            native: toEthereumNative(viewOf(call, 'nft-transfer', { nft })),
        }
    }
    const walletSwap = context.isWalletBuilt
        ? walletSwapSummary(summary, call, chain)
        : undefined
    if (walletSwap) {
        return {
            summary: walletSwap,
            native: toEthereumNative(viewOf(call, 'swap-call')),
        }
    }
    const view = await withNftApproval(
        contractCallView(
            call,
            eip155ChainIdOfNetwork(chain, unsigned.scope.networkId),
        ),
        unsigned.scope,
    )
    const native = toEthereumNative(view)
    const standard = recognisedCallOf(view.call, context)
    if (standard) {
        return {
            summary: standardCallSummary(standard, chain, !!view.nftApproval),
            native,
        }
    }
    if (context.capabilities.contractDecoding && view.action) {
        return {
            summary: contractActionSummary(view.action, call, chain),
            native,
        }
    }
    const recognised = context.capabilities.contractDecoding
        ? recogniseCall({ to: call.to, data: call.data, value: call.value })
        : undefined
    return {
        summary: recognised ?? ethereumCallSummary(call, chain),
        native,
    }
}

/**
 * Native transfers and the wallet's own token and NFT transfers are explained
 * by their proofs. A dApp's standard token approvals are read from their
 * calldata whatever the chain's capabilities. While `contractDecoding` is on,
 * its standard token transfers are read too, and any other call is
 * unrecognised unless `recogniseCall` reads it.
 */
export const createEthereumReviewer = ({
    chain,
    recogniseCall = NO_RECOGNITION,
}: {
    chain: EvmChain
    recogniseCall?: CallRecogniser
}): TransactionReviewer => ({
    chainId: chain.row.id,
    decoder: {
        decode: async (transactions, context): Promise<DecodedTransactions> => {
            const signable = new Set<string>()
            let totalFees = 0n
            const reviewed = await Promise.all(
                transactions.map(unsigned => {
                    const call = readCall(unsigned, chain, context)
                    // Decoding is for signing, and a preview is never signed.
                    if (!call.pricing) {
                        throw new Error('A batch preview is never signed')
                    }
                    const held = context.heldAddresses.find(address =>
                        areEvmAddressesEqual(address, call.from),
                    )
                    if (held !== undefined) {
                        signable.add(held)
                        totalFees += maxFeeOf(call.pricing)
                    }
                    return reviewCall(
                        chain,
                        call,
                        unsigned,
                        context,
                        recogniseCall,
                    )
                }),
            )
            return {
                totalFees: toDecimal(totalFees),
                signableAddresses: [...signable],
                transactions: reviewed,
            }
        },
    },
    warnings: {
        detect: (_transactions, decoded, context) =>
            decoded.signableAddresses.length === 0
                ? []
                : decoded.transactions
                      .filter(t => !isAutoApproved(t))
                      .flatMap(t => {
                          const view = viewOfNative(t)
                          const standard = recognisedCallOf(view?.call, context)
                          if (!standard) {
                              const grantWarning =
                                  view?.permit2Grant &&
                                  approvalWarningOf({
                                      kind: 'approve',
                                      ...view.permit2Grant,
                                  })
                              if (grantWarning) {
                                  return [
                                      grantWarning,
                                      { ...UNKNOWN_CONTRACT_WARNING },
                                  ]
                              }
                              return context.capabilities.contractDecoding &&
                                  hidesUnknownContractNotice(view?.action)
                                  ? []
                                  : [{ ...UNKNOWN_CONTRACT_WARNING }]
                          }
                          const warning = approvalWarningOf(
                              standard,
                              !!view?.nftApproval,
                          )
                          return warning ? [warning] : []
                      }),
    },
    policy: {
        autoApproveLocal: review => review.transactions.every(isAutoApproved),
        matchesApprovedPreview: (transaction, preview) =>
            matchesPreview(transaction, preview, chain),
    },
})
