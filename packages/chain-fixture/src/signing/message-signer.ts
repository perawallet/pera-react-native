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

import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    InvalidSignableDataError,
    type AuthDataPayload,
    type MessageSignerChainAdapter,
} from '@perawallet/wallet-core-signing'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    i18nKey,
    type MessageRequest,
    type SiwxMessage,
} from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import { toBase64 } from './bytes'

const ARBITRARY_DATA = 'arbitrary-data'
const AUTH_DATA = 'auth-data'
const AUTH_DATA_SCOPE = 1
const ENCODING = 'base64'
const DEFAULT_TTL_MS = 30 * 60 * 1000

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

const supports = (method: string): boolean =>
    method === ARBITRARY_DATA || method === AUTH_DATA

/** The base64 the request asks to sign, whichever method carries it. */
const readData = ({ method, payload }: MessageRequest): string => {
    const source =
        method === AUTH_DATA
            ? (payload as Nullable<Partial<AuthDataPayload>>)?.authData
            : (payload as Nullable<{ data?: unknown }>)
    if (typeof source?.data !== 'string') {
        throw new InvalidSignableDataError('the message carries no data')
    }
    return source.data
}

const canSignWith = (account: WalletAccount): boolean =>
    account.custody.kind === 'local' &&
    !!account.chains[FIXTURE_CHAIN_ID]?.keyPairId

const isAuthDataWirePayload = (params: unknown): boolean => {
    const wire = params as Nullable<Record<string, unknown>>
    return (
        typeof wire?.data === 'string' &&
        typeof wire.signer === 'string' &&
        typeof wire.domain === 'string'
    )
}

const authDataPayload = (
    data: string,
    signer: string,
    domain: string,
): AuthDataPayload => ({
    authData: {
        data,
        signer,
        domain,
        authenticatorData: encode(domain),
        requestId: undefined,
        hdPath: undefined,
    },
    metadata: { scope: AUTH_DATA_SCOPE, encoding: ENCODING },
})

const authData: Complete<NonNullable<MessageSignerChainAdapter['authData']>> = {
    validateAuthData: (request, metadata, accounts) => {
        const isHeld = accounts.some(
            account =>
                account.chains[FIXTURE_CHAIN_ID]?.address === request.signer,
        )
        if (!isHeld || metadata.encoding !== ENCODING) {
            throw new InvalidSignableDataError('the sign-in cannot be signed')
        }
        return { decodedData: encode(atob(request.data)) }
    },
    parseAuthDataForDisplay: data => {
        try {
            const siwx = JSON.parse(atob(data)) as SiwxMessage
            if (siwx.domain && siwx.address) return { type: 'siwx', siwx }
        } catch {
            // Falls through to the same answer as a message missing its fields.
        }
        return { type: 'error', message: 'Not a fixturehex sign-in message' }
    },
    isAuthDataWirePayload,
    parseAuthDataWireRequest: rawParams => {
        if (!isAuthDataWirePayload(rawParams)) {
            throw new InvalidSignableDataError('not a sign-in request')
        }
        const { data, signer, domain } = rawParams as Record<string, string>
        return authDataPayload(data, signer, domain)
    },
    buildSiwxAuthData: ({
        domain,
        address,
        uri,
        nonce,
        statement,
        ttlMs = DEFAULT_TTL_MS,
        now = new Date(),
    }) => {
        const siwx: SiwxMessage = {
            domain,
            address,
            uri,
            version: '1',
            chainId: FIXTURE_CHAIN_ID,
            statement,
            nonce,
            issuedAt: now.toISOString(),
            expirationTime: new Date(now.getTime() + ttlMs).toISOString(),
        }
        return authDataPayload(
            toBase64(encode(JSON.stringify(siwx))),
            address,
            domain,
        )
    },
}

export const fixtureMessageSignerAdapter: Complete<MessageSignerChainAdapter> =
    {
        chainId: FIXTURE_CHAIN_ID,
        canSign: canSignWith,
        signsVerifiably: canSignWith,
        supports,
        describe: request => {
            const title = { key: i18nKey('errors.general.title') }
            try {
                const preview = atob(readData(request))
                return { kind: 'text', title, preview }
            } catch {
                return { kind: 'raw', title }
            }
        },
        reviewedAddresses: request => {
            try {
                const text = atob(readData(request))
                return fixtureCodec.isValid(text)
                    ? [{ address: text, role: 'recipient' }]
                    : []
            } catch {
                return []
            }
        },
        plan: (request, { account }) => {
            const address = account.chains[FIXTURE_CHAIN_ID]?.address
            if (!supports(request.method)) {
                throw new InvalidSignableDataError(
                    `fixturehex does not sign ${request.method}`,
                )
            }
            if (!address || request.signer !== address) {
                throw new InvalidSignableDataError(
                    'the signer is not the account',
                )
            }
            return [
                {
                    requestIndex: 0,
                    signer: address,
                    scheme: TEST_SIGNING_SCHEMES.ed25519,
                    payload: encode(`FX${readData(request)}`),
                },
            ]
        },
        assemble: (request, signatures) => {
            const [signature] = signatures
            if (
                signatures.length !== 1 ||
                signature.signer !== request.signer
            ) {
                throw new InvalidSignableDataError(
                    'one signature is needed, from the signer',
                )
            }
            return { scope: request.scope, signature }
        },
        authData,
    }
