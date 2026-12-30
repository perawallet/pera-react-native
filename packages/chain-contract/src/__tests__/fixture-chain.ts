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
import type { AddressCodec, ParsedPaymentUri } from '../contracts/address-codec'
import {
    assertFirstHdPath,
    type KeyDerivation,
} from '../contracts/key-derivation'
import type { TransactionPlanner } from '../contracts/transaction-planner'
import type {
    ReviewedTransaction,
    ReviewWarning,
    TransactionReviewer,
} from '../contracts/transaction-reviewer'
import {
    isSameSigningScheme,
    signingSchemeKey,
    type DeriveOpts,
    type SignedTransaction,
    type TransactionSummary,
    type UnsignedTransaction,
} from '../models/domain'
import { i18nKey } from '../models/i18n'
import type { ChainId, NetworkId } from '../models/identity'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

// A second chain that exists only to pressure-test the contracts: base-16
// addresses with a per-network prefix, the way bech32 chains vary theirs.
// `Required`, so a new optional contract member stops these compiling.
export const FIXTURE_CHAIN_ID = 'fixturehex' as ChainId

const PREFIXES: Record<NetworkId, string> = { mainnet: 'fx', testnet: 'tfx' }
const ADDRESS = /^(fx|tfx)[0-9a-f]{40}$/
const ADDRESS_START = /^t?fx[0-9a-z]{8,}$/i
const NEAR_FULL_BODY_LENGTH = 38
const SCHEME = 'fixturehex:'

const toHex = (bytes: Uint8Array): string =>
    Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

export const fixtureCodec: Required<AddressCodec> = {
    chainId: FIXTURE_CHAIN_ID,
    fromPublicKey: (publicKey, opts) =>
        `${PREFIXES[opts.networkId]}${toHex(publicKey.subarray(0, 20))}`,
    isValid: (address, networkId) => {
        const match = ADDRESS.exec(address.toLowerCase())
        return (
            match !== null &&
            (networkId === undefined || match[1] === PREFIXES[networkId])
        )
    },
    addressShape: input => {
        if (!ADDRESS_START.test(input)) return 'none'
        return input.replace(/^t?fx/i, '').length >= NEAR_FULL_BODY_LENGTH
            ? 'complete'
            : 'partial'
    },
    normalize: address =>
        ADDRESS.test(address.toLowerCase()) ? address.toLowerCase() : address,
    areEqual: (a, b) => a.toLowerCase() === b.toLowerCase(),
    truncate: address => `${address.slice(0, 6)}...${address.slice(-4)}`,
    resembles: (a, b) => {
        const [left, right] = [a.toLowerCase(), b.toLowerCase()]
        return (
            left !== right &&
            left.slice(0, 5) === right.slice(0, 5) &&
            left.slice(-3) === right.slice(-3)
        )
    },
    toPaymentUri: (address, opts) => {
        const query = new URLSearchParams()
        if (opts?.amount) query.set('amount', opts.amount.toString())
        if (opts?.assetRef) query.set('asset', opts.assetRef.assetId)
        if (opts?.label) query.set('label', opts.label)
        if (opts?.note) query.set('note', opts.note)
        const search = query.toString()
        return `${SCHEME}${address.toLowerCase()}${search ? `?${search}` : ''}`
    },
    parsePaymentUri: uri => {
        if (!uri.startsWith(SCHEME)) return undefined
        const [address, search = ''] = uri.slice(SCHEME.length).split('?')
        if (!fixtureCodec.isValid(address)) return undefined
        const query = new URLSearchParams(search)
        const parsed: ParsedPaymentUri = { address }
        const amount = query.get('amount')
        const asset = query.get('asset')
        const label = query.get('label')
        const note = query.get('note')
        if (amount) parsed.amount = new Decimal(amount)
        if (asset)
            parsed.assetRef = { chainId: FIXTURE_CHAIN_ID, assetId: asset }
        if (label) parsed.label = label
        if (note) parsed.note = note
        return parsed
    },
}

const assertScheme = (opts: DeriveOpts): void => {
    if (!isSameSigningScheme(opts.scheme, TEST_SIGNING_SCHEMES.ed25519)) {
        throw new Error(
            `fixturehex cannot derive ${signingSchemeKey(opts.scheme)}`,
        )
    }
}

export const fixtureDerivation: Required<KeyDerivation> = {
    chainId: FIXTURE_CHAIN_ID,
    deriveAccount: async (kms, seedRef, account, keyIndex, opts) => {
        assertFirstHdPath(FIXTURE_CHAIN_ID, opts)
        assertScheme(opts)
        const key = await kms.deriveFromSeed(
            seedRef,
            {
                scheme: opts.scheme,
                path: `m/44'/9999'/${account}'/0/${keyIndex}`,
                id: `${seedRef}-fx-${account}-${keyIndex}`,
            },
            'fixturehex',
        )
        return {
            ...key,
            address: fixtureCodec.fromPublicKey(key.publicKey, opts),
        }
    },
    importRawKey: async (kms, bytes, opts) => {
        assertScheme(opts)
        const key = await kms.importRawKey(
            bytes,
            { scheme: opts.scheme, id: `raw-${toHex(bytes.subarray(0, 8))}` },
            'fixturehex',
        )
        return {
            keyPairId: key.keyPairId,
            address: fixtureCodec.fromPublicKey(key.publicKey, opts),
        }
    },
}

/**
 * The fixture chain's payload: who signs (`signer`, then `cosigners`), the text
 * each signs, and the signatures it already carries, one entry per signer.
 */
export type FixturePayload = {
    signer: string
    body: string
    cosigners?: string[]
    signatures?: (number[] | null)[]
}

const readFixturePayload = (transaction: UnsignedTransaction) => {
    const { scope, payload } = transaction
    if (scope.chainId !== FIXTURE_CHAIN_ID) {
        throw new Error(`Not a fixturehex transaction: ${scope.chainId}`)
    }
    const {
        signer,
        body,
        cosigners = [],
        signatures,
    } = (payload ?? {}) as Partial<FixturePayload>
    if (
        typeof signer !== 'string' ||
        typeof body !== 'string' ||
        (signatures !== undefined && signatures.length !== cosigners.length + 1)
    ) {
        throw new Error('The fixturehex payload is malformed')
    }
    const signers = [signer, ...cosigners]
    return {
        signer,
        body,
        cosigners,
        signers,
        signatures: signatures ?? signers.map(() => null),
    }
}

/** The slots still to sign, in the order `plan` numbers them. */
const openSlots = (signatures: (number[] | null)[]): number[] =>
    signatures.flatMap((signature, slot) => (signature ? [] : [slot]))

/** Reads back what `fixturePlanner.assemble` wrote. */
export const readFixtureSigned = (
    signed: SignedTransaction,
): FixturePayload & { signatures: (number[] | null)[] } =>
    JSON.parse(new TextDecoder().decode(signed.bytes))

// Every signer signs the body's bytes. The first signer's signature is the id.
export const fixturePlanner: Required<TransactionPlanner> = {
    chainId: FIXTURE_CHAIN_ID,
    plan: transaction => {
        const { body, signers, signatures } = readFixturePayload(transaction)
        return openSlots(signatures).map((slot, requestIndex) => ({
            requestIndex,
            signer: signers[slot],
            scheme: TEST_SIGNING_SCHEMES.ed25519,
            payload: new TextEncoder().encode(body),
            devicePayload: new TextEncoder().encode(body),
        }))
    },
    assemble: (transaction, added) => {
        const { signer, body, cosigners, signers, signatures } =
            readFixturePayload(transaction)
        if (added.length === 0) {
            throw new Error('A fixturehex transaction needs a signature')
        }
        const open = openSlots(signatures)
        const filled = [...signatures]
        for (const signature of added) {
            const slot = open[signature.requestIndex]
            if (
                slot === undefined ||
                filled[slot] !== null ||
                !isSameSigningScheme(
                    signature.scheme,
                    TEST_SIGNING_SCHEMES.ed25519,
                ) ||
                !fixtureCodec.areEqual(signature.signer, signers[slot])
            ) {
                throw new Error(
                    'A fixturehex signature fills one empty slot, from its signer',
                )
            }
            filled[slot] = Array.from(signature.bytes)
        }
        const payload: FixturePayload = {
            signer,
            body,
            cosigners,
            signatures: filled,
        }
        return {
            scope: transaction.scope,
            id: toHex(new Uint8Array(filled[0] ?? [])),
            bytes: new TextEncoder().encode(JSON.stringify(payload)),
            ...(filled.includes(null) && { isPartiallySigned: true }),
        }
    },
}

// A body starting `call` is a contract call the fixture can't read; anything
// else is a transfer. Each transaction a held address signs costs one unit.
const CALL_PREFIX = 'call'

const fixtureSummary = (body: string): TransactionSummary =>
    body.startsWith(CALL_PREFIX)
        ? {
              kind: 'contract-call',
              title: { key: i18nKey('fixture.contract_call') },
              direction: 'none',
              icon: 'contract-call',
          }
        : {
              kind: 'transfer',
              title: { key: i18nKey('fixture.transfer') },
              direction: 'out',
              icon: 'send',
          }

// An allowlist, so a kind a future recogniser adds stays behind review until it opts in.
const isAutoApproved = (transaction: ReviewedTransaction): boolean =>
    transaction.summary.kind === 'transfer' ||
    transaction.summary.kind === 'token-transfer'

export const fixtureReviewer: Required<TransactionReviewer> = {
    chainId: FIXTURE_CHAIN_ID,
    decoder: {
        decode: async (transactions, context) => {
            const signable = new Set<string>()
            let totalFees = new Decimal(0)
            const reviewed = transactions.map(
                (transaction): ReviewedTransaction => {
                    const { signer, body } = readFixturePayload(transaction)
                    if (
                        transaction.scope.networkId !== context.scope.networkId
                    ) {
                        throw new Error(
                            `The transaction is for ${transaction.scope.networkId}, not ${context.scope.networkId}`,
                        )
                    }
                    const held = context.heldAddresses.find(address =>
                        fixtureCodec.areEqual(address, signer),
                    )
                    if (held) {
                        signable.add(held)
                        totalFees = totalFees.plus(1)
                    }
                    return {
                        summary: fixtureSummary(body),
                        native: {
                            family: transaction.chainData.family,
                            transaction: { signer, body },
                        },
                    }
                },
            )
            return {
                totalFees,
                signableAddresses: [...signable],
                transactions: reviewed,
            }
        },
    } satisfies Required<TransactionReviewer['decoder']>,
    warnings: {
        detect: (_transactions, decoded) =>
            decoded.signableAddresses.length === 0
                ? []
                : decoded.transactions
                      .filter(t => !isAutoApproved(t))
                      .map((): ReviewWarning => ({
                          type: 'unknown-contract',
                          severity: 'warning',
                          message: 'The fixture cannot read this call.',
                      })),
    } satisfies Required<TransactionReviewer['warnings']>,
    policy: {
        autoApproveLocal: review => review.transactions.every(isAutoApproved),
        matchesApprovedPreview: (transaction, preview) => {
            const signed = readFixturePayload(transaction)
            const approved = readFixturePayload(preview)
            return (
                signed.signer === approved.signer &&
                signed.body === approved.body
            )
        },
    } satisfies Required<TransactionReviewer['policy']>,
}
