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

import type { NetworkId } from '@perawallet/wallet-core-chain-contract'
import type {
    DappRequestChainAdapter,
    WalletConnectV2ChainSupport,
    WalletOperationResult,
} from '@perawallet/wallet-core-connections'
import {
    encodeToBase64,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { MAX_TRANSACTION_SIGN_REQUESTS } from '@perawallet/wallet-core-signing/constants'
import { getAlgorandChainConfig } from '../chain-config'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import {
    arc60WireSchema,
    assertArc60RequestWithinLimits as assertArc60WireRequestWithinLimits,
} from '../signing/message/arc60-wire'
import { ALGORAND_NETWORK_IDS } from '../network-id'

/**
 * CAIP-2 chain ids, which only WalletConnect v2 speaks — v1 has no concept of
 * them.
 */
export const ALGORAND_CAIP2_NAMESPACE = 'algorand'

const CAIP2_REFERENCE_LENGTH = 32

/**
 * The namespace + the first 32 characters of the genesis hash in the *URL-safe*
 * base64 alphabet, so betanet's plain-base64 hash is not the id a dApp
 * presents. A blanked env override yields no id rather than a bare prefix.
 */
export const toCaip2ChainId = (genesisHash: string): Nullable<string> => {
    if (genesisHash.length < CAIP2_REFERENCE_LENGTH) return null
    const reference = genesisHash
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .slice(0, CAIP2_REFERENCE_LENGTH)
    return `${ALGORAND_CAIP2_NAMESPACE}:${reference}`
}

// Read from config, not the descriptor's baked `caip2`, so an env genesis
// override still decides which chain v2 sessions are checked against. `custom`
// has no id: its genesis is whatever node the developer pointed at.
const CAIP2_CHAIN_ID_BY_NETWORK: ReadonlyMap<
    NetworkId,
    Nullable<string>
> = new Map(
    ALGORAND_NETWORK_IDS.map(networkId => [
        networkId,
        networkId === 'custom'
            ? null
            : toCaip2ChainId(
                  getAlgorandChainConfig({
                      chainId: ALGORAND_CHAIN_ID,
                      networkId,
                  }).genesisHash,
              ),
    ]),
)

const NETWORK_BY_CAIP2_CHAIN_ID: ReadonlyMap<string, NetworkId> = new Map(
    [...CAIP2_CHAIN_ID_BY_NETWORK].flatMap(([networkId, caip2]) =>
        caip2 === null ? [] : [[caip2, networkId] as const],
    ),
)

const caip2ChainIdFor = (networkId: NetworkId): Nullable<string> =>
    CAIP2_CHAIN_ID_BY_NETWORK.get(networkId) ?? null

/** The network a chain id names, or null for one that names none of ours. */
const networkForCaip2ChainId = (caip2: string): Nullable<NetworkId> =>
    NETWORK_BY_CAIP2_CHAIN_ID.get(caip2) ?? null

/**
 * Mirrors `AlgorandWalletConnectChainId` in
 * `@perawallet/wallet-core-walletconnect`. Duplicated, not imported: this
 * package must never depend on walletconnect (the dependency runs the other
 * way, through the dApp request adapter), so the numbers are pinned together
 * instead by walletconnect's own `v1ChainIdParity.spec.ts`.
 */
const ALGORAND_WC_V1_CHAIN_ID = {
    mainnet: 416_001,
    testnet: 416_002,
    betanet: 416_003,
    all: 4160,
} as const

/**
 * `custom` borrows TestNet's id because a dApp needs some chain id to open a
 * session at all; the resolver's own genesis check still rejects a mismatch
 * at submit time, so this never decides what gets signed.
 */
const EXPECTED_V1_CHAIN_ID_BY_NETWORK: ReadonlyMap<NetworkId, number> = new Map(
    [
        ['mainnet', ALGORAND_WC_V1_CHAIN_ID.mainnet],
        ['testnet', ALGORAND_WC_V1_CHAIN_ID.testnet],
        ['betanet', ALGORAND_WC_V1_CHAIN_ID.betanet],
        ['custom', ALGORAND_WC_V1_CHAIN_ID.testnet],
    ],
)

const getExpectedV1ChainId = (networkId: NetworkId): Nullable<number> =>
    EXPECTED_V1_CHAIN_ID_BY_NETWORK.get(networkId) ?? null

/**
 * The 4160 wildcard ("any Algorand chain") is acceptable on any network we
 * have an id for; an explicit id must match exactly. A missing chain id, or a
 * network with no expected id, is rejected rather than guessed.
 */
const isV1ChainIdAcceptable = (
    chainId: Optional<number>,
    networkId: NetworkId,
): boolean => {
    if (chainId === undefined) return false
    const expected = getExpectedV1ChainId(networkId)
    if (expected === null) return false
    if (chainId === ALGORAND_WC_V1_CHAIN_ID.all) return true
    return chainId === expected
}

// The 4160 wildcard expands to every network, and TestNet's id also covers `custom`.
const v1NetworksFor = (chainId: number): NetworkId[] =>
    ALGORAND_NETWORK_IDS.filter(network =>
        isV1ChainIdAcceptable(chainId, network),
    )

type WalletTxnEntry = { txn?: unknown; signers?: unknown }

/**
 * Deliberately does not decode the msgpack `txn` for its sender: multisig,
 * authAddr and rekey make a naive `snd` read wrong, and that is ARC-0001
 * resolution's job. An empty result means "cannot tell", not "nobody".
 */
const namedSigners = (entries: WalletTxnEntry[]): string[] =>
    entries.flatMap(entry =>
        Array.isArray(entry.signers)
            ? entry.signers.filter(
                  (value): value is string => typeof value === 'string',
              )
            : [],
    )

const screenTransactionRequest = (
    params: unknown,
    knownAddresses: readonly string[],
): { ok: true } | { ok: false; reason: string } => {
    if (!Array.isArray(params) || params.length === 0) {
        return { ok: false, reason: 'empty or non-array transaction list' }
    }
    if (params.length > MAX_TRANSACTION_SIGN_REQUESTS) {
        return { ok: false, reason: 'too many transactions in one request' }
    }
    const entries = params as WalletTxnEntry[]
    if (entries.some(entry => typeof entry?.txn !== 'string')) {
        return { ok: false, reason: 'transaction entry without a txn string' }
    }
    // Conservative: only reject when the request names signers and none of
    // them is ours. Naming nothing is deferred to the pipeline.
    const named = namedSigners(entries)
    if (named.length > 0) {
        const known = new Set(knownAddresses)
        if (!named.some(address => known.has(address))) {
            return {
                ok: false,
                reason: 'no named signer belongs to this wallet',
            }
        }
    }
    return { ok: true }
}

const screenDataRequest = (
    params: unknown,
): { ok: true } | { ok: false; reason: string } => {
    try {
        assertArc60WireRequestWithinLimits(params)
    } catch (error) {
        return {
            ok: false,
            reason: `Invalid ARC-60 sign request payload — ${
                error instanceof Error ? error.message : 'size cap exceeded'
            }`,
        }
    }
    // Structural shape only; canonification and signer authorization stay in the pipeline.
    const parsed = arc60WireSchema.safeParse(params)
    if (!parsed.success) {
        // Names only: a value is the user's or the dApp's.
        const fields = new Set(
            parsed.error.issues.map(({ path }) => path.join('.') || '(root)'),
        )
        return {
            ok: false,
            reason: `ARC-60 payload failed schema: ${[...fields].join(', ')}`,
        }
    }
    return { ok: true }
}

/**
 * The JSON-RPC `result` an operation answers with. Both v1 and v2 put the
 * same value on the wire: ARC-0001's response is the slot-ordered
 * `Nullable<string>[]`, one entry per transaction the request named, and
 * ARC-60's is the signatures base64-encoded.
 */
const toWireResult = (result: WalletOperationResult): unknown => {
    switch (result.type) {
        case 'sign-transactions': {
            return result.signed
        }
        case 'sign-data': {
            return result.signatures.map(signature => encodeToBase64(signature))
        }
        default: {
            throw new Error(`Algorand routes no ${result.type} request`)
        }
    }
}

/**
 * Mirrors `AlgorandPermission` and `GET_EMPTY_SIGNATURES_METHOD` in
 * `@perawallet/wallet-core-walletconnect`, duplicated for the same reason as
 * the v1 chain ids above and pinned by walletconnect's `v2MethodParity.spec.ts`.
 */
export const ALGORAND_WC_V2_METHOD = {
    signTransactions: 'algo_signTxn',
    signData: 'algo_signData',
    getEmptySignatures: 'algo_getEmptySignatures',
} as const

/**
 * ARC-0001's transaction group arrives in the first positional slot. A
 * non-array reaches the validator as it arrived, so its refusal describes what
 * the dApp actually sent.
 */
const firstPositional = (params: unknown): unknown => {
    if (!Array.isArray(params)) return params
    const positional: unknown[] = params
    return positional[0]
}

/**
 * The spec sends `{ chainId }`, a v1 connector wraps it in an array; a request
 * naming another network's chain is refused because rekey state is only
 * tracked for the active one.
 */
const isEmptySignaturesRequestFor = (
    params: unknown,
    networkId: NetworkId,
): boolean => {
    const body = firstPositional(params)
    if (typeof body !== 'object' || body === null) return true
    const { chainId } = body as { chainId?: unknown }
    return chainId === undefined || chainId === caip2ChainIdFor(networkId)
}

export const createAlgorandWalletConnectV2Support = (
    emptySignaturesFor: (
        addresses: readonly string[],
    ) => Record<string, string>,
): WalletConnectV2ChainSupport => ({
    methods: [
        ALGORAND_WC_V2_METHOD.signTransactions,
        ALGORAND_WC_V2_METHOD.signData,
        ALGORAND_WC_V2_METHOD.getEmptySignatures,
    ],
    signingMethods: [
        ALGORAND_WC_V2_METHOD.signTransactions,
        ALGORAND_WC_V2_METHOD.signData,
    ],
    handleRequest: (method, params) => {
        switch (method) {
            case ALGORAND_WC_V2_METHOD.signTransactions: {
                return {
                    kind: 'operation',
                    type: 'sign-transactions',
                    params: firstPositional(params),
                }
            }
            case ALGORAND_WC_V2_METHOD.signData: {
                return { kind: 'operation', type: 'sign-data', params }
            }
            case ALGORAND_WC_V2_METHOD.getEmptySignatures: {
                return {
                    kind: 'public-data',
                    answer: (addresses, networkId) =>
                        isEmptySignaturesRequestFor(params, networkId)
                            ? emptySignaturesFor(addresses)
                            : null,
                }
            }
            default: {
                return { kind: 'unsupported' }
            }
        }
    },
})

/** Algorand's `DappRequestChainAdapter.walletConnect` member. */
export const algorandWalletConnectSupport: DappRequestChainAdapter['walletConnect'] =
    {
        namespace: ALGORAND_CAIP2_NAMESPACE,
        caip2ChainIdFor,
        networkForCaip2ChainId,
        toWireResult,
        v1: {
            isChainIdAcceptable: isV1ChainIdAcceptable,
            networksFor: v1NetworksFor,
            screenRequest: (type, params, knownAddresses) =>
                type === 'sign-transactions'
                    ? screenTransactionRequest(params, knownAddresses)
                    : screenDataRequest(params),
        },
    }
