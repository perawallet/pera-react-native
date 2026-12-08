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

import { buildIntegrityHeadersWhenReady } from '@perawallet/wallet-core-app-integrity'
import {
    isPeraNetworkError,
    logger,
    queryClient,
} from '@perawallet/wallet-core-shared'

import {
    feeDelegationResponseSchema,
    type FeeDelegationApiResponse,
    type FeeDelegationRequest,
} from './schema'
import { type AlgorandNetworkId, algorandScope } from '../../network-id'
import { FeeDelegationUnavailableError } from '../errors'

// Refusals where the sponsor itself can't pay, as opposed to a bad request.
const SPONSOR_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
    'FEE_DELEGATION_UNCONFIGURED',
    'FEE_DELEGATOR_INSUFFICIENT_FUNDS',
    'ALGOD_UNAVAILABLE',
])

/**
 * Logs the backend's `{ error, code }` body for a sponsorship refusal, so
 * the report names the cause; each is fixed somewhere different:
 * FEE_DELEGATION_UNCONFIGURED (deployment env),
 * FEE_DELEGATOR_INSUFFICIENT_FUNDS (top up the sponsor) and
 * ALGOD_UNAVAILABLE (infra).
 *
 * Reads ky's pre-parsed `data`: ky consumes the response body to populate it,
 * so `response.json()` no longer works. The thrown value is normally a
 * `PeraNetworkError`, which exposes the ky error as `originalError`, so this
 * checks both that and the raw error (for a direct throw).
 */
const logFeeDelegationFailure = (error: unknown): void => {
    const candidates = [
        error,
        (error as { originalError?: unknown })?.originalError,
    ]
    for (const candidate of candidates) {
        const body = (candidate as { data?: unknown })?.data
        if (body === undefined || body === null) continue
        logger.error('Fee delegation refused by the backend', {
            status: (candidate as { response?: { status?: number } })?.response
                ?.status,
            body,
        })
        return
    }
    logger.error('Fee delegation request failed', { error })
}

/**
 * Asks the backend to sponsor the fees (and, with `includeAssetOptInMbr`,
 * the account's MBR shortfall) for an unsigned transaction group. The backend prepends a
 * sponsor payment, RE-GROUPS the whole payload (new group id), signs only the
 * sponsor slot, and returns the ARC-0001 group for the wallet to sign its own
 * slots. The route sits behind the app-integrity guard.
 */
export const requestFeeDelegation = async (
    request: FeeDelegationRequest,
    network: AlgorandNetworkId,
    signal?: AbortSignal,
): Promise<FeeDelegationApiResponse> => {
    let response
    try {
        response = await queryClient<unknown>({
            backend: 'pera',
            scope: algorandScope(network),
            method: 'POST',
            url: '/api/v3/fee-delegation',
            data: request,
            headers: await buildIntegrityHeadersWhenReady(),
            signal,
        })
    } catch (error) {
        logFeeDelegationFailure(error)
        if (
            isPeraNetworkError(error) &&
            error.backendCode !== undefined &&
            SPONSOR_UNAVAILABLE_CODES.has(error.backendCode)
        ) {
            throw new FeeDelegationUnavailableError(error)
        }
        throw error
    }

    return feeDelegationResponseSchema.parse(response.data)
}
