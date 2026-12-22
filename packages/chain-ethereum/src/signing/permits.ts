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
import { getAddress, isAddress, maxUint256 } from 'viem'
import type { TypedDataDefinition, TypedDataParameter } from 'viem'
import type {
    SpendAllowance,
    SpendApproval,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import { toEvmNftAssetId } from '../blockchain/utils/caip19'
import type { EvmChain } from '../chains/types'
import { isRecord } from './adapter'
import { toAllowanceAmount } from './allowance'
import { knownSpenderOf } from './known-contracts'
import { readTypedDataInteger } from './typedDataValues'

const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3'

type Field = readonly [name: string, type: string]

// A schema that differs in any name, type or order hashes to a different
// typehash, so it can never be a signature the real contract accepts.
const EIP2612_PERMIT: readonly Field[] = [
    ['owner', 'address'],
    ['spender', 'address'],
    ['value', 'uint256'],
    ['nonce', 'uint256'],
    ['deadline', 'uint256'],
]
const DAI_PERMIT: readonly Field[] = [
    ['holder', 'address'],
    ['spender', 'address'],
    ['nonce', 'uint256'],
    ['expiry', 'uint256'],
    ['allowed', 'bool'],
]
const ERC721_PERMIT: readonly Field[] = [
    ['spender', 'address'],
    ['tokenId', 'uint256'],
    ['nonce', 'uint256'],
    ['deadline', 'uint256'],
]
const PERMIT_FOR_ALL: readonly Field[] = [
    ['operator', 'address'],
    ['approved', 'bool'],
    ['nonce', 'uint256'],
    ['deadline', 'uint256'],
]
const TRANSFER_AUTHORIZATION: readonly Field[] = [
    ['from', 'address'],
    ['to', 'address'],
    ['value', 'uint256'],
    ['validAfter', 'uint256'],
    ['validBefore', 'uint256'],
    ['nonce', 'bytes32'],
]
const STRUCTS: Record<string, readonly Field[]> = {
    PermitDetails: [
        ['token', 'address'],
        ['amount', 'uint160'],
        ['expiration', 'uint48'],
        ['nonce', 'uint48'],
    ],
    TokenPermissions: [
        ['token', 'address'],
        ['amount', 'uint256'],
    ],
}
const SIGNED_TAIL: readonly Field[] = [
    ['spender', 'address'],
    ['sigDeadline', 'uint256'],
]
const TRANSFER_TAIL: readonly Field[] = [
    ['spender', 'address'],
    ['nonce', 'uint256'],
    ['deadline', 'uint256'],
]

type Permit2Shape = {
    /** The message field holding the allowance struct(s). */
    key: 'details' | 'permitted'
    isBatch: boolean
    /** Permit2 appends one integrator-defined field, whose type is not checked. */
    hasWitness: boolean
}

const PERMIT2_SHAPES: Record<string, Permit2Shape> = {
    PermitSingle: { key: 'details', isBatch: false, hasWitness: false },
    PermitBatch: { key: 'details', isBatch: true, hasWitness: false },
    PermitTransferFrom: { key: 'permitted', isBatch: false, hasWitness: false },
    PermitBatchTransferFrom: {
        key: 'permitted',
        isBatch: true,
        hasWitness: false,
    },
    PermitWitnessTransferFrom: {
        key: 'permitted',
        isBatch: false,
        hasWitness: true,
    },
    PermitBatchWitnessTransferFrom: {
        key: 'permitted',
        isBatch: true,
        hasWitness: true,
    },
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000
// The largest time a JS Date holds; a later deadline is one that never lapses.
const MAX_DATE_MS = 8_640_000_000_000_000n

// Unix seconds to Unix ms; undefined past what a Date holds, a deadline that never lapses.
const toDeadlineMs = (seconds: bigint): Optional<number> => {
    const ms = seconds * 1000n
    return ms > MAX_DATE_MS ? undefined : Number(ms)
}

type Types = Record<string, readonly TypedDataParameter[]>

const matches = (
    actual: readonly TypedDataParameter[] | undefined,
    expected: readonly Field[],
    extra = 0,
): boolean =>
    !!actual &&
    actual.length === expected.length + extra &&
    expected.every(
        ([name, type], index) =>
            actual[index].name === name && actual[index].type === type,
    )

const toUint = (value: unknown): Optional<bigint> => {
    const uint = readTypedDataInteger(value)
    return uint === undefined || uint < 0n ? undefined : uint
}

const toAddress = (value: unknown): Optional<string> =>
    typeof value === 'string' && isAddress(value, { strict: false })
        ? getAddress(value)
        : undefined

// The token's chain is the request's, so the asset ref is completed by the caller.
type TokenAllowance = Omit<SpendAllowance, 'assetRef'> & { assetId: string }

const toAllowance = (
    token: unknown,
    amount: unknown,
): Optional<TokenAllowance> => {
    const assetId = toAddress(token)
    const base = toUint(amount)
    if (assetId === undefined || base === undefined) return undefined
    const allowance = toAllowanceAmount(base)
    return { assetId, ...(allowance && { amount: allowance }) }
}

const toNftAllowance = (
    contract: unknown,
    tokenId: unknown,
): Optional<TokenAllowance> => {
    const address = toAddress(contract)
    const id = toUint(tokenId)
    if (address === undefined || id === undefined || id > maxUint256) {
        return undefined
    }
    return {
        assetId: toEvmNftAssetId(address, id.toString()),
        amount: new Decimal(1),
        nft: { collection: address, tokenId: id.toString() },
    }
}

const toCollectionAllowance = (contract: unknown): Optional<TokenAllowance> => {
    const assetId = toAddress(contract)
    return assetId === undefined
        ? undefined
        : { assetId, isEntireCollection: true }
}

type Parsed = {
    spender: unknown
    isTransfer?: true
    allowances: Optional<TokenAllowance>[]
    /** Unix seconds the allowance lapses; undefined when it can't be read. */
    expiry: Optional<bigint>
    /**
     * Set for a permit whose allowance outlives its signature: Unix seconds the
     * signature can be submitted until, undefined when it can't be read.
     */
    signature?: { deadline: Optional<bigint> }
    /** The allowance stays until it is used or revoked, like an on-chain approve's. */
    isLasting?: true
}

const LASTING = { expiry: maxUint256, isLasting: true } as const

const parsePermit = (
    message: Record<string, unknown>,
    token: unknown,
): Parsed => ({
    spender: message.spender,
    allowances: [toAllowance(token, message.value)],
    ...LASTING,
    signature: { deadline: toUint(message.deadline) },
})

// DAI grants its whole balance when `allowed` is true and nothing otherwise;
// an expiry of 0 means the signature never lapses.
const parseDaiPermit = (
    message: Record<string, unknown>,
    token: unknown,
): Parsed => {
    const expiry = toUint(message.expiry)
    return {
        spender: message.spender,
        allowances:
            message.allowed === true ? [toAllowance(token, maxUint256)] : [],
        ...LASTING,
        signature: { deadline: expiry === 0n ? maxUint256 : expiry },
    }
}

const parseErc721Permit = (
    message: Record<string, unknown>,
    contract: unknown,
): Parsed => ({
    spender: message.spender,
    allowances: [toNftAllowance(contract, message.tokenId)],
    ...LASTING,
    signature: { deadline: toUint(message.deadline) },
})

// Uniswap v4's position manager: approves the operator for every position.
const parsePermitForAll = (
    message: Record<string, unknown>,
    contract: unknown,
): Parsed => ({
    spender: message.operator,
    allowances:
        message.approved === true ? [toCollectionAllowance(contract)] : [],
    ...LASTING,
    signature: { deadline: toUint(message.deadline) },
})

// EIP-3009: the exact amount moves once, so no amount reads as unlimited.
const parseTransferAuthorization = (
    message: Record<string, unknown>,
    token: unknown,
): Parsed => {
    const assetId = toAddress(token)
    const value = toUint(message.value)
    return {
        spender: message.to,
        isTransfer: true,
        allowances: [
            assetId === undefined || value === undefined
                ? undefined
                : { assetId, amount: new Decimal(value.toString()) },
        ],
        expiry: toUint(message.validBefore),
    }
}

type PermitShape = {
    primaryType: string
    fields: readonly Field[]
    parse: (
        message: Record<string, unknown>,
        verifyingContract: unknown,
    ) => Parsed
}

const PERMIT_SHAPES: readonly PermitShape[] = [
    { primaryType: 'Permit', fields: EIP2612_PERMIT, parse: parsePermit },
    { primaryType: 'Permit', fields: DAI_PERMIT, parse: parseDaiPermit },
    { primaryType: 'Permit', fields: ERC721_PERMIT, parse: parseErc721Permit },
    {
        primaryType: 'PermitForAll',
        fields: PERMIT_FOR_ALL,
        parse: parsePermitForAll,
    },
    {
        primaryType: 'TransferWithAuthorization',
        fields: TRANSFER_AUTHORIZATION,
        parse: parseTransferAuthorization,
    },
    {
        primaryType: 'ReceiveWithAuthorization',
        fields: TRANSFER_AUTHORIZATION,
        parse: parseTransferAuthorization,
    },
]

const parsePermit2 = (
    { key, isBatch }: Permit2Shape,
    message: Record<string, unknown>,
): Parsed => {
    const entries = (isBatch ? message[key] : [message[key]]) as unknown
    if (!Array.isArray(entries)) {
        return { spender: message.spender, allowances: [], expiry: undefined }
    }
    const records = entries.map(entry => (isRecord(entry) ? entry : {}))
    const deadline = toUint(
        message[key === 'details' ? 'sigDeadline' : 'deadline'],
    )
    // Permit2's `expiration` of 0 means "this block only", so only the
    // signature's own deadline bounds it.
    const expiries = records.map(entry => {
        if (key !== 'details') return deadline
        const expiration = toUint(entry.expiration)
        return expiration === 0n ? deadline : expiration
    })
    return {
        spender: message.spender,
        allowances: records.map(entry =>
            toAllowance(entry.token, entry.amount),
        ),
        expiry: expiries.reduce<Optional<bigint>>((latest, expiry) => {
            if (latest === undefined || expiry === undefined) {
                return undefined
            }
            return expiry > latest ? expiry : latest
        }, 0n),
        // A signature transfer is spent once, by its deadline; an allowance
        // permit leaves an allowance that runs to its own expiration.
        ...(key === 'details' && { signature: { deadline } }),
    }
}

// viem hashes only the fields a declared `EIP712Domain` lists, so a
// verifyingContract it leaves out, or types as other than an address, binds the
// signature to no token; undeclared, viem derives an address field from the value.
const boundVerifyingContractOf = (
    domain: Optional<Record<string, unknown>>,
    declared: Optional<readonly TypedDataParameter[]>,
): Optional<string> =>
    declared === undefined ||
    declared.some(
        ({ name, type }) => name === 'verifyingContract' && type === 'address',
    )
        ? toAddress(domain?.verifyingContract)
        : undefined

// An unbound permit is still a permit: the typehash is a real token's, and the
// signature is valid on any token whose domain has no verifyingContract.
type Recognised = { isBound: false } | { isBound: true; parsed: Parsed }

const recogniseTypedData = (
    typedData: TypedDataDefinition,
): Optional<Recognised> => {
    const { primaryType, message, domain } = typedData as {
        primaryType: string
        message: Record<string, unknown>
        domain?: Record<string, unknown>
    }
    const types = typedData.types as Types
    const verifyingContract = boundVerifyingContractOf(
        domain,
        types.EIP712Domain,
    )

    const permit = PERMIT_SHAPES.find(
        candidate =>
            candidate.primaryType === primaryType &&
            matches(types[primaryType], candidate.fields),
    )
    if (permit) {
        // The token is the contract that verifies the signature.
        return verifyingContract === undefined
            ? { isBound: false }
            : {
                  isBound: true,
                  parsed: permit.parse(message, verifyingContract),
              }
    }

    const shape = PERMIT2_SHAPES[primaryType]
    if (!shape) return undefined
    const struct =
        shape.key === 'details' ? 'PermitDetails' : 'TokenPermissions'
    const head: Field = [shape.key, shape.isBatch ? `${struct}[]` : struct]
    const tail = shape.key === 'details' ? SIGNED_TAIL : TRANSFER_TAIL
    if (
        !matches(
            types[primaryType],
            [head, ...tail],
            shape.hasWitness ? 1 : 0,
        ) ||
        !matches(types[struct], STRUCTS[struct])
    ) {
        return undefined
    }
    if (verifyingContract === undefined) return { isBound: false }
    return areEvmAddressesEqual(verifyingContract, PERMIT2_ADDRESS)
        ? { isBound: true, parsed: parsePermit2(shape, message) }
        : undefined
}

/** EIP-2612, DAI-style or ERC-721 `Permit`, `PermitForAll`, EIP-3009 transfer authorization or Permit2 typed data, complete or not, bound to a token or not. Never throws. */
export const isPermitTypedData = (typedData: unknown): boolean => {
    try {
        return (
            recogniseTypedData(typedData as TypedDataDefinition) !== undefined
        )
    } catch {
        return false
    }
}

/** A permit whose signed domain binds no verifyingContract, so no token it names is the one it spends. Never throws. */
export const isUnboundPermitTypedData = (typedData: unknown): boolean => {
    try {
        return (
            recogniseTypedData(typedData as TypedDataDefinition)?.isBound ===
            false
        )
    } catch {
        return false
    }
}

/**
 * Recognises EIP-2612, DAI-style or ERC-721 `Permit`, `PermitForAll`, EIP-3009
 * transfer authorization or Permit2 typed data that lets `spender` move, or be
 * paid, the signer's tokens or NFTs. `now` is Unix ms. Never throws;
 * anything it doesn't match exactly yields `undefined`.
 */
export const spendApprovalOf = (
    typedData: TypedDataDefinition,
    now: number,
    chain: EvmChain,
    eip155ChainId?: number,
): Optional<SpendApproval> => {
    try {
        const recognised = recogniseTypedData(typedData)
        const parsed = recognised?.isBound ? recognised.parsed : undefined
        const spender = parsed && toAddress(parsed.spender)
        if (
            !parsed ||
            spender === undefined ||
            parsed.allowances.length === 0 ||
            parsed.expiry === undefined ||
            (parsed.signature && parsed.signature.deadline === undefined) ||
            parsed.allowances.some(allowance => !allowance)
        ) {
            return undefined
        }
        const deadline = toDeadlineMs(parsed.expiry)
        const signatureDeadline =
            parsed.signature?.deadline !== undefined
                ? toDeadlineMs(parsed.signature.deadline)
                : undefined
        const isLongLasting = (ms: Optional<number>) =>
            ms === undefined || ms - now > YEAR_MS
        // A Permit2 expiration of 0 falls back to the signature's deadline, so a
        // second row would repeat the date.
        const hasOwnWindow =
            !!parsed.signature &&
            (parsed.isLasting || signatureDeadline !== deadline)
        const knownSpender = knownSpenderOf(eip155ChainId, spender)
        return {
            spender,
            ...(knownSpender && { knownSpender }),
            ...(parsed.isTransfer && { isTransfer: true }),
            allowances: (parsed.allowances as TokenAllowance[]).map(
                ({ assetId, ...allowance }) => ({
                    ...allowance,
                    assetRef: { chainId: chain.row.id, assetId },
                }),
            ),
            ...(deadline !== undefined && { deadline }),
            isLongLived: isLongLasting(deadline),
            ...(hasOwnWindow && {
                signature: {
                    ...(signatureDeadline !== undefined && {
                        deadline: signatureDeadline,
                    }),
                    isLongLived: isLongLasting(signatureDeadline),
                },
            }),
        }
    } catch {
        return undefined
    }
}
