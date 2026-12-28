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
    bytesToHex,
    getAddress,
    getTypesForEIP712Domain,
    hexToBytes,
    isAddress,
    isHex,
    recoverAddress,
    serializeSignature,
    toHex,
    validateTypedData,
} from 'viem'
import type { Hex, TypedDataDefinition, TypedDataParameter } from 'viem'
import {
    chainAccountOf,
    isHardwareWalletAccount,
    signingKeyOn,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    i18nKey,
    isSameSigningScheme,
    spendSigningCutoffOf,
    type ChainScope,
    type MessageRequest,
    type MessageSummary,
    type MessageTreeNode,
    type SignInSummary,
    type Signature,
    type SignedMessage,
    type SigningRequest,
} from '@perawallet/wallet-core-chain-contract'
import {
    decodePrintableUtf8,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    CannotSignError,
    type MessagePlanContext,
    type MessageSignKind,
    type MessageSignerChainAdapter,
    type ReviewedAddress,
    type ReviewedAddressRole,
} from '@perawallet/wallet-core-signing'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import {
    eip155ChainIdOf,
    eip155ChainIdOfNetwork,
} from '../blockchain/utils/caip19'
import { evmChainOfEip155Id } from '../chains/table'
import type { EvmChain } from '../chains/types'
import { EVM_SIGNING_SCHEME } from '../signing-schemes'
import { ETHEREUM_WC_V2_METHOD } from '../connect/walletConnect'
import {
    encodeEthereumLedgerMessage,
    typedDataLedgerMessage,
    type EthereumLedgerMessageBody,
} from '../ledger/messagePayload'
import { isRecord } from './adapter'
import {
    personalMessageDigest,
    typedDataDigest,
    type EvmDigestKind,
} from './digests'
import {
    isPermitTypedData,
    isUnboundPermitTypedData,
    spendApprovalOf,
} from './permits'
import { toViemSignature } from './sign'
import { decodeRecap, isRecapUri } from './recap'
import { parseSiweMessage } from './siwe'
import { hasUnreadableTypedDataValue } from './typedDataValues'

/** The `MessageRequest.payload` for `personal_sign`. */
export type EthereumPersonalSignPayload = {
    /** The exact bytes signed, before the EIP-191 prefix. */
    message: Hex
}

/** The `MessageRequest.payload` for `eth_signTypedData_v4`. */
export type EthereumTypedDataPayload = {
    /** The EIP-712 v4 object as the dApp sent it, JSON-parsed. */
    typedData: TypedDataDefinition
}

const PERSONAL_SIGN = ETHEREUM_WC_V2_METHOD.personalSign
const SIGN_TYPED_DATA_V4 = ETHEREUM_WC_V2_METHOD.signTypedDataV4
const TITLE_KEY = i18nKey('signing.arbitrary_data_view.body')
const SIGN_IN_TITLE_KEY = i18nKey('signing.sign_in.title')

export const personalSignMessageRequest = (
    scope: ChainScope,
    signer: string,
    message: Hex,
): MessageRequest => ({
    scope,
    method: PERSONAL_SIGN,
    signer,
    payload: { message } satisfies EthereumPersonalSignPayload,
})

export const typedDataMessageRequest = (
    scope: ChainScope,
    signer: string,
    typedData: unknown,
): MessageRequest => ({
    scope,
    method: SIGN_TYPED_DATA_V4,
    signer,
    payload: { typedData },
})

const supports = (method: string): boolean =>
    method === PERSONAL_SIGN || method === SIGN_TYPED_DATA_V4

const isSignableKind = (kind: MessageSignKind): boolean =>
    kind === 'message' || kind === 'typedData'

// `payload` is `unknown` and may come from a dApp, so these readers are the
// trust boundary for `describe`, `plan` and `assemble`.
const readPersonalSign = (payload: unknown): EthereumPersonalSignPayload => {
    if (
        !isRecord(payload) ||
        typeof payload.message !== 'string' ||
        !isHex(payload.message, { strict: true }) ||
        payload.message.length % 2 !== 0
    ) {
        throw new Error('The personal_sign message payload is malformed')
    }
    return { message: payload.message }
}

const MALFORMED_TYPED_DATA = 'The typed-data message payload is malformed'

const parseDomainChainId = (chainId: unknown): Optional<bigint> => {
    if (chainId === undefined) return undefined
    if (
        typeof chainId !== 'number' &&
        typeof chainId !== 'bigint' &&
        typeof chainId !== 'string'
    ) {
        throw new Error(MALFORMED_TYPED_DATA)
    }
    try {
        return BigInt(chainId)
    } catch (error) {
        throw new Error(MALFORMED_TYPED_DATA, { cause: error })
    }
}

/**
 * How a typed-data domain's `chainId` reaches the signed hash. `bound.chainId`
 * is the EIP-155 chain the hashed domain carries. `none` means the domain names
 * no chainId. `unsigned` means `domain.chainId` is given but a declared
 * `EIP712Domain` leaves it out of the hash, so it binds nothing.
 */
export type DomainChainBinding =
    | { kind: 'bound'; chainId: bigint }
    | { kind: 'none' }
    | { kind: 'unsigned' }

// A non-integer `chainId` field (e.g. `string`) hashes as keccak256 of its text,
// which is the same on every chain, so only an integer type binds a chain.
const INTEGER_TYPE = /^u?int\d*$/

const declaresChainId = (declared: unknown): boolean =>
    Array.isArray(declared) &&
    declared.some(
        field =>
            isRecord(field) &&
            field.name === 'chainId' &&
            typeof field.type === 'string' &&
            INTEGER_TYPE.test(field.type),
    )

// viem hashes only the fields a declared `EIP712Domain` lists, whatever the
// domain's values hold, so the value alone can't say which chain is signed.
// Throws only for a `bound` chainId that is not a number, bigint or integer string.
export const domainChainBindingOf = (
    typedData: unknown,
): DomainChainBinding => {
    if (!isRecord(typedData) || !isRecord(typedData.domain)) {
        return { kind: 'none' }
    }
    const { chainId } = typedData.domain
    if (chainId === undefined) return { kind: 'none' }
    const declared = isRecord(typedData.types)
        ? typedData.types.EIP712Domain
        : undefined
    if (declared !== undefined && !declaresChainId(declared)) {
        return { kind: 'unsigned' }
    }
    return { kind: 'bound', chainId: parseDomainChainId(chainId) as bigint }
}

// When the dApp declares no `EIP712Domain`, viem derives the domain's types
// from its values and silently drops a string `chainId`, which would sign a
// domain bound to no chain. As a bigint it is typed as the uint256 the dApp
// meant. A declared `EIP712Domain` is hashed as declared, so it is left alone.
const readTypedData = (payload: unknown): TypedDataDefinition => {
    const typedData = isRecord(payload) ? payload.typedData : undefined
    if (
        !isRecord(typedData) ||
        !isRecord(typedData.types) ||
        typeof typedData.primaryType !== 'string' ||
        !isRecord(typedData.message) ||
        (typedData.domain !== undefined && !isRecord(typedData.domain))
    ) {
        throw new Error(MALFORMED_TYPED_DATA)
    }
    // A domain-only signature hashes no message, so a review of `message`
    // would show content the signature never binds.
    if (typedData.primaryType === 'EIP712Domain') {
        throw new Error(MALFORMED_TYPED_DATA)
    }
    const { domain, types } = typedData
    const chainId = parseDomainChainId(domain?.chainId)
    const definition = (domain &&
    chainId !== undefined &&
    types.EIP712Domain === undefined
        ? { ...typedData, domain: { ...domain, chainId } }
        : typedData) as unknown as TypedDataDefinition
    try {
        validateTypedData(definition)
    } catch (error) {
        throw new Error(MALFORMED_TYPED_DATA, { cause: error })
    }
    // viem hashes `[x]`, `true` and `''` as integers that the review can't read.
    if (hasUnreadableTypedDataValue(definition)) {
        throw new Error(MALFORMED_TYPED_DATA)
    }
    return definition
}

const ARRAY_TYPE = /^(.+)\[\d*\]$/

// Labels and string leaves are the dApp's text: shown as hex unless printable,
// so bidi or zero-width characters can't disguise a field in the review.
const screened = (text: string): string =>
    text === ''
        ? text
        : (decodePrintableUtf8(new TextEncoder().encode(text)) ?? toHex(text))

const leafOf = (value: unknown): string => {
    if (typeof value === 'string') return screened(value)
    if (value instanceof Uint8Array) return bytesToHex(value)
    return String(value)
}

// Walked by the schema rather than the object, so the tree shows exactly the
// fields that are hashed: a key the dApp adds outside `types` is never signed.
const fieldNode = (
    types: Record<string, readonly TypedDataParameter[]>,
    name: string,
    type: string,
    value: unknown,
): MessageTreeNode => {
    const label = screened(name)
    const element = ARRAY_TYPE.exec(type)?.[1]
    if (element !== undefined) {
        const items = Array.isArray(value) ? value : []
        return {
            label,
            children: items.map((item, index) =>
                fieldNode(types, String(index), element, item),
            ),
        }
    }
    if (types[type]) {
        return { label, children: structFields(types, type, value) }
    }
    return { label, value: leafOf(value) }
}

const structFields = (
    types: Record<string, readonly TypedDataParameter[]>,
    type: string,
    value: unknown,
): MessageTreeNode[] => {
    const record = isRecord(value) ? value : {}
    return (types[type] ?? []).map(field =>
        fieldNode(types, field.name, field.type, record[field.name]),
    )
}

const typedDataTree = (typedData: TypedDataDefinition): MessageTreeNode[] => {
    const domain = typedData.domain ?? {}
    // A dApp-supplied `EIP712Domain` wins, as it does in viem's `hashTypedData`.
    const types = {
        EIP712Domain: getTypesForEIP712Domain({ domain }),
        ...(typedData.types as Record<string, readonly TypedDataParameter[]>),
    }
    return [
        {
            label: 'domain',
            children: structFields(types, 'EIP712Domain', domain),
        },
        {
            label: 'message',
            children: structFields(
                types,
                typedData.primaryType as string,
                typedData.message,
            ),
        },
    ]
}

// A Map, not an object: field names are the dApp's, and `constructor` or
// `toString` would otherwise resolve to an inherited member.
const ROLE_BY_FIELD_NAME: ReadonlyMap<string, ReviewedAddressRole> = new Map([
    ['spender', 'spender'],
    ['operator', 'operator'],
    ['verifyingContract', 'target'],
])

// Read by the schema like the tree, so a permit that yields no spend approval
// (a DAI permit that revokes, a Permit2 with no readable deadline)
// still has its spender checked.
const schemaAddresses = (
    types: Record<string, readonly TypedDataParameter[]>,
    name: string,
    type: string,
    value: unknown,
): ReviewedAddress[] => {
    const element = ARRAY_TYPE.exec(type)?.[1]
    if (element !== undefined) {
        const items = Array.isArray(value) ? value : []
        return items.flatMap(item =>
            schemaAddresses(types, name, element, item),
        )
    }
    if (types[type]) {
        const record = isRecord(value) ? value : {}
        return (types[type] ?? []).flatMap(field =>
            schemaAddresses(types, field.name, field.type, record[field.name]),
        )
    }
    if (type !== 'address') return []
    if (typeof value !== 'string' || !isAddress(value, { strict: false })) {
        return []
    }
    return [
        {
            address: value,
            role: ROLE_BY_FIELD_NAME.get(name) ?? 'referenced-account',
        },
    ]
}

const typedDataAddresses = (payload: unknown): ReviewedAddress[] => {
    let typedData: TypedDataDefinition
    try {
        typedData = readTypedData(payload)
    } catch {
        return []
    }
    const domain = typedData.domain ?? {}
    const types = {
        EIP712Domain: getTypesForEIP712Domain({ domain }),
        ...(typedData.types as Record<string, readonly TypedDataParameter[]>),
    }
    return [
        ...schemaAddresses(types, 'domain', 'EIP712Domain', domain),
        ...schemaAddresses(
            types,
            'message',
            typedData.primaryType as string,
            typedData.message,
        ),
    ]
}

const signInSummaryOf = (
    text: string,
    request: MessageRequest,
    chain: EvmChain,
): Optional<SignInSummary> => {
    const parsed = parseSiweMessage(text)
    if (!parsed) return undefined
    const { message, isMalformed } = parsed
    const messageChainId = /^\d+$/.test(message.chainId)
        ? BigInt(message.chainId)
        : undefined
    const named =
        messageChainId === undefined
            ? undefined
            : evmChainOfEip155Id(Number(messageChainId))
    const decoded = (message.resources ?? [])
        .filter(isRecapUri)
        .map(decodeRecap)
    // Only a registered chain can be shown by name; the review falls back to the bare id.
    const messageScope: Optional<ChainScope> =
        named && addressCodecs.has(named.chain.row.id)
            ? { chainId: named.chain.row.id, networkId: named.networkId }
            : undefined
    const requestChainId = eip155ChainIdOfNetwork(
        chain,
        request.scope.networkId,
    )
    return {
        message,
        ...(messageScope && { messageScope }),
        isOtherAddress: !areEvmAddressesEqual(message.address, request.signer),
        isOtherChain:
            requestChainId === undefined ||
            messageChainId !== BigInt(requestChainId),
        grants: decoded.flatMap(grants => grants ?? []),
        hasUnreadableGrants: decoded.includes(undefined),
        isMalformed,
    }
}

const describePersonalSign = (
    request: MessageRequest,
    chain: EvmChain,
): MessageSummary => {
    const title = { key: TITLE_KEY }
    let message: Hex
    try {
        ;({ message } = readPersonalSign(request.payload))
    } catch {
        return { kind: 'raw', title }
    }
    const text = decodePrintableUtf8(hexToBytes(message))
    if (text === undefined) return { kind: 'raw', title, preview: message }
    const signIn = signInSummaryOf(text, request, chain)
    return signIn
        ? {
              kind: 'text',
              title: {
                  key: SIGN_IN_TITLE_KEY,
                  params: { domain: signIn.message.domain },
              },
              preview: text,
              signIn,
          }
        : { kind: 'text', title, preview: text }
}

const describeTypedData = (
    payload: unknown,
    chain: EvmChain,
    eip155ChainId?: number,
): MessageSummary => {
    const title = { key: TITLE_KEY }
    let typedData: TypedDataDefinition
    let tree: MessageTreeNode[]
    try {
        typedData = readTypedData(payload)
        tree = typedDataTree(typedData)
    } catch {
        return { kind: 'raw', title }
    }
    const spendApproval = spendApprovalOf(
        typedData,
        Date.now(),
        chain,
        eip155ChainId,
    )
    return {
        kind: 'typed-data',
        title,
        preview: screened(typedData.primaryType as string),
        tree,
        ...(spendApproval && { spendApproval }),
    }
}

const describeWith =
    (chain: EvmChain) =>
    (request: MessageRequest): MessageSummary => {
        if (request.method === PERSONAL_SIGN) {
            return describePersonalSign(request, chain)
        }
        if (request.method === SIGN_TYPED_DATA_V4) {
            return describeTypedData(
                request.payload,
                chain,
                eip155ChainIdOfNetwork(chain, request.scope.networkId),
            )
        }
        throw new Error(`Unsupported message method ${request.method}`)
    }

type PlannedMessage = {
    digest: Uint8Array
    kind: EvmDigestKind
    /** Only for a Ledger, which takes the message rather than its digest. */
    device?: EthereumLedgerMessageBody
}

const planTypedData = (
    request: MessageRequest,
    chain: EvmChain,
    forDevice: boolean,
): PlannedMessage => {
    const typedData = readTypedData(request.payload)
    const binding = domainChainBindingOf(typedData)
    if (binding.kind === 'unsigned') {
        throw new Error(
            "The typed data's domain chainId is not in its EIP712Domain type, so the signature binds no chain",
        )
    }
    // A signature over another chain's domain would be valid there. The message
    // echoes domain.chainId as hashed (raw under a declared EIP712Domain), not binding.chainId.
    if (
        binding.kind === 'bound' &&
        binding.chainId !== BigInt(eip155ChainIdOf(request.scope, chain))
    ) {
        throw new Error(
            `The typed data is for EIP-155 chain ${typedData.domain?.chainId}, not ${request.scope.networkId}`,
        )
    }
    // Signed without a chain, a permit is valid on every chain whose token
    // leaves the chain out of its domain separator.
    if (binding.kind === 'none' && isPermitTypedData(typedData)) {
        throw new Error(
            "The permit's domain binds no chain, so its signature would be valid on every chain",
        )
    }
    // Valid on every token whose domain has no verifyingContract, so the
    // review could name none of them.
    if (isUnboundPermitTypedData(typedData)) {
        throw new Error(
            "The permit's domain binds no verifyingContract, so its signature names no token",
        )
    }
    try {
        return {
            digest: typedDataDigest(typedData),
            kind: 'eip712',
            ...(forDevice && { device: typedDataLedgerMessage(typedData) }),
        }
    } catch (error) {
        throw new Error(MALFORMED_TYPED_DATA, { cause: error })
    }
}

const planMessage = (
    request: MessageRequest,
    chain: EvmChain,
    forDevice: boolean,
): PlannedMessage => {
    if (request.method !== PERSONAL_SIGN) {
        return planTypedData(request, chain, forDevice)
    }
    const { message } = readPersonalSign(request.payload)
    return {
        digest: personalMessageDigest({ raw: message }),
        kind: 'eip191-message',
        ...(forDevice && { device: { kind: 'personal', message } }),
    }
}

// Every signing path plans first, so a permit that lapses during review is never signed.
const isPastSubmitDeadline = (
    request: MessageRequest,
    chain: EvmChain,
): boolean => {
    if (request.method !== SIGN_TYPED_DATA_V4) return false
    const now = Date.now()
    const approval = spendApprovalOf(readTypedData(request.payload), now, chain)
    const cutoff = approval && spendSigningCutoffOf(approval)
    return cutoff !== undefined && now >= cutoff
}

const planWith =
    (chain: EvmChain) =>
    (
        request: MessageRequest,
        { account }: MessagePlanContext,
    ): SigningRequest[] => {
        const ownAddress = chainAccountOf(account, chain.row.id)?.address
        const refuse = (reason: string) =>
            new CannotSignError(ownAddress ?? request.signer, reason)
        if (request.scope.chainId !== chain.row.id) {
            throw refuse(
                `not a message request for ${chain.row.displayName}: ${request.scope.chainId}`,
            )
        }
        if (!supports(request.method)) {
            throw refuse(`unsupported message method ${request.method}`)
        }
        if (!ownAddress) {
            throw refuse(`the account has no ${chain.row.displayName} address`)
        }
        if (!areEvmAddressesEqual(request.signer, ownAddress)) {
            throw refuse(`the request names ${request.signer} as its signer`)
        }
        const { digest, device } = planMessage(
            request,
            chain,
            isHardwareWalletAccount(account),
        )
        // Here rather than in planMessage: assemble re-plans, and must not drop
        // a signature made just before the deadline.
        if (isPastSubmitDeadline(request, chain)) {
            throw refuse("the permit's signature deadline has passed")
        }
        return [
            {
                requestIndex: 0,
                signer: ownAddress,
                scheme: EVM_SIGNING_SCHEME,
                payload: digest,
                ...(device && {
                    devicePayload: encodeEthereumLedgerMessage({
                        ...device,
                        signer: getAddress(ownAddress),
                    }),
                }),
            },
        ]
    }

const assembleWith =
    (chain: EvmChain) =>
    async (
        request: MessageRequest,
        signatures: Signature[],
    ): Promise<SignedMessage> => {
        const [signature] = signatures
        if (
            !supports(request.method) ||
            signatures.length !== 1 ||
            signature.requestIndex !== 0 ||
            !isSameSigningScheme(signature.scheme, EVM_SIGNING_SCHEME) ||
            !areEvmAddressesEqual(signature.signer, request.signer)
        ) {
            throw new Error(
                'An EVM message takes exactly one secp256k1 signature, from its signer',
            )
        }
        const { digest, kind } = planMessage(request, chain, false)
        const viemSignature = toViemSignature(signature.bytes, kind)
        // Signers label signatures with the address they were asked for, not
        // the key that signed, so only recovery proves whose signature this is.
        const recovered = await recoverAddress({
            hash: digest,
            signature: viemSignature,
        })
        if (!areEvmAddressesEqual(recovered, request.signer)) {
            throw new Error(
                `The signature recovers to ${recovered}, not the signer ${request.signer}`,
            )
        }
        return {
            scope: request.scope,
            signature: {
                ...signature,
                bytes: hexToBytes(serializeSignature(viemSignature)),
            },
        }
    }

export const createEvmMessageSignerAdapter = (
    chain: EvmChain,
): MessageSignerChainAdapter => ({
    chainId: chain.row.id,
    // A local key, or a Ledger that signs the plan's device payload.
    canSign: (account, kind) =>
        isSignableKind(kind) &&
        (signingKeyOn(account, chain.row.id) !== undefined ||
            (isHardwareWalletAccount(account) &&
                chainAccountOf(account, chain.row.id) !== undefined)),
    // Every EVM verifier recovers a secp256k1 signature.
    signsVerifiably: (_account, kind) => isSignableKind(kind),
    supports,
    describe: describeWith(chain),
    // personal_sign is free text, with no schema to say which part is an address.
    reviewedAddresses: request =>
        request.method === SIGN_TYPED_DATA_V4
            ? typedDataAddresses(request.payload)
            : [],
    plan: planWith(chain),
    assemble: assembleWith(chain),
})
