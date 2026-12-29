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

import ky, {
    type KyInstance,
    type BeforeRequestState,
    type SearchParamsOption,
} from 'ky'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getPeraServicesConfig } from '@perawallet/wallet-core-config'
import { hasSecret, withSecret } from '@perawallet/wallet-core-kms'
import { readableCardSessionSlot } from '../../session/session-slots'
import type { CardTransportRequest, CardTransportResponse } from './types'
import { parseResponse, toKyPath } from './http-helpers'
import { logBaanxRequestError } from './baanx-error-log'

// One ky instance per scope (Algorand mainnet → Baanx prod, testnet →
// Baanx sandbox). Only the static `x-client-key` is attached at the client
// level; the per-user Bearer is read from the keystore per request below.
const clients = new Map<string, KyInstance>()

const textDecoder = new TextDecoder()

const attachClientHeaders =
    (clientKey: string) =>
    ({ request }: BeforeRequestState) => {
        request.headers.set('Content-Type', 'application/json')
        if (clientKey) {
            request.headers.set('x-client-key', clientKey)
        }
    }

const getClient = (scope: ChainScope): KyInstance => {
    const key = toScopeKey(scope)
    const existing = clients.get(key)
    if (existing) return existing

    const { baanxBaseUrl, baanxClientKey } = getPeraServicesConfig(scope)
    const client = ky.create({
        prefix: baanxBaseUrl,
        hooks: {
            beforeRequest: [attachClientHeaders(baanxClientKey)],
            beforeError: [logBaanxRequestError],
        },
    })
    clients.set(key, client)
    return client
}

/**
 * Performs a direct call to Baanx. When the request is marked `authenticated`
 * the per-user access token is read from the encrypted keystore on demand via
 * `withSecret` — the decoded value lives only inside the handler (its bytes are
 * zeroed afterwards) and the request is made there, so the token is never
 * cached in app memory. Pre-auth calls (the default: registration, login,
 * settings, onboarding consent) run with `x-client-key` only, never a Bearer —
 * a stale token must not leak into them ("Missing User Data"). Non-2xx
 * responses reject with ky's `HTTPError`.
 */
export const baanxDirectRequest = async <TData, TVars = unknown>(
    req: CardTransportRequest<TVars>,
): Promise<CardTransportResponse<TData>> => {
    const client = getClient(req.scope)

    const send = (authHeader?: string): Promise<Response> =>
        client(toKyPath(req.path), {
            method: req.method,
            searchParams: req.params as SearchParamsOption,
            ...(req.data !== undefined ? { json: req.data } : {}),
            signal: req.signal,
            ...(req.timeoutMs !== undefined ? { timeout: req.timeoutMs } : {}),
            headers: {
                ...req.headers,
                ...(authHeader ? { Authorization: authHeader } : {}),
            },
        })

    const slot = req.authenticated ? readableCardSessionSlot(req.scope) : null
    if (slot && hasSecret(slot.accessTokenId)) {
        const result = await withSecret(slot.accessTokenId, bytes =>
            // lanekeep-ignore-next-line pera/no-secret-strings reason: the Baanx Authorization header is a string
            send(`Bearer ${textDecoder.decode(bytes)}`).then(response =>
                parseResponse<TData>(response, req.responseType),
            ),
        )
        if (result) return result
    }

    return parseResponse<TData>(await send(), req.responseType)
}

/** Test-only: drops memoized clients so a new scope config is picked up. */
export const resetBaanxClients = (): void => {
    clients.clear()
}
