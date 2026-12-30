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

import type {
    AssembleSignedMultisigParams,
    AssembleSignedMultisigResult,
    MultisigChainAdapter,
    MultisigParameters,
} from '@perawallet/wallet-core-multisig'
import {
    i18nKey,
    isSameSigningScheme,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

/** A raw fixturehex transaction: this, as JSON. */
type RawTransaction = { signer: string; body: string }

const readRaw = (bytes: Uint8Array): RawTransaction =>
    JSON.parse(new TextDecoder().decode(bytes))

const fromBase64 = (value: string): Uint8Array =>
    Uint8Array.from(atob(value), char => char.charCodeAt(0))

// Not a real hash: it only has to commit to every parameter, order included.
const digest = (input: string): Uint8Array => {
    const out = new Uint8Array(20)
    let state = 0
    for (let index = 0; index < input.length * out.length; index += 1) {
        const slot = index % out.length
        state = (state * 31 + input.charCodeAt(index % input.length)) % 65_521
        out[slot] = (out[slot] + state + slot) % 256
    }
    return out
}

const deriveAddress = ({
    version,
    threshold,
    addresses,
}: MultisigParameters): string => {
    if (!addresses.every(address => fixtureCodec.isValid(address))) {
        throw new Error('Malformed fixturehex participant address')
    }
    return fixtureCodec.fromPublicKey(
        digest(`${version}|${threshold}|${addresses.join(',')}`),
        { scheme: TEST_SIGNING_SCHEMES.ed25519, networkId: 'mainnet' },
    )
}

const assembleSignedTransactions = async ({
    rawTransactionsBase64,
    participantAddresses,
    threshold,
    responses,
}: AssembleSignedMultisigParams): Promise<AssembleSignedMultisigResult> => {
    const signed = responses.filter(
        ({ address, response }) =>
            response === 'signed' && participantAddresses.includes(address),
    )
    const signedTransactionsBytes: Uint8Array[] = []
    for (const [txIndex, raw] of rawTransactionsBase64.entries()) {
        const signatures = signed.flatMap(
            ({ signatures: own }) => own?.[txIndex] ?? [],
        )
        if (signatures.length < threshold) {
            return {
                kind: 'insufficient-signatures',
                txIndex,
                validCount: signatures.length,
                threshold,
            }
        }
        signedTransactionsBytes.push(
            new TextEncoder().encode(
                JSON.stringify({ ...readRaw(fromBase64(raw)), signatures }),
            ),
        )
    }
    return { kind: 'success', signedTransactionsBytes }
}

export const fixtureMultisigAdapter: Complete<MultisigChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    deriveAddress,
    assembleSignedTransactions,
    validateSignRequest: (request, authorizedSenders) => {
        const { address, version, threshold, participantAddresses } =
            request.multisigAccount
        const derived = deriveAddress({
            version,
            threshold,
            addresses: participantAddresses,
        })
        if (derived !== address) return { kind: 'address-mismatch' }

        const transactions = request.transactionLists[0]?.rawTransactions ?? []
        if (transactions.length === 0) return { kind: 'no-transactions' }

        const txIndex = transactions.findIndex(
            raw => !authorizedSenders.has(readRaw(fromBase64(raw)).signer),
        )
        return txIndex === -1
            ? { kind: 'valid' }
            : { kind: 'unauthorized-sender', txIndex }
    },
    decodeTransaction: (bytes, scope, { addresses }) => {
        assertFixtureScope(scope)
        const [signer, ...cosigners] = addresses
        return {
            scope,
            payload: { signer, body: readRaw(bytes).body, cosigners },
            summary: {
                kind: 'transfer',
                title: { key: i18nKey('errors.general.title') },
                direction: 'out',
                icon: 'send',
            },
            chainData: { family: 'fixture' },
        }
    },
    acceptsParticipantScheme: scheme =>
        isSameSigningScheme(scheme, TEST_SIGNING_SCHEMES.ed25519),
    acceptsParticipantAddress: address => fixtureCodec.isValid(address),
}
