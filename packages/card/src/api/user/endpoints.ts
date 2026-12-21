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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { HTTPError } from 'ky'
import { ZodError } from 'zod'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { getCardTransport } from '../transport'
import { getCardApiError } from '../errors'
import {
    awaitVerificationSessionResponse,
    CardVerificationUnavailableError,
} from '../verification-session'
import type { CardUser, KycSession, TaxIdInput } from '../../models'
import { userResponseSchema, verificationSessionResponseSchema } from './schema'
import { transformUser } from './transformers'

export type FetchUserParams = {
    scope: ChainScope
    signal?: AbortSignal
}

/** Returns `null` when there is no user record yet (404). */
export const fetchUser = async (
    params: FetchUserParams,
): Promise<Nullable<CardUser>> => {
    const { scope, signal } = params

    try {
        const response = await getCardTransport().request({
            scope,
            method: 'GET',
            path: '/v1/user',
            authenticated: true,
            signal,
        })
        return transformUser(userResponseSchema.parse(response.data))
    } catch (error) {
        if (error instanceof HTTPError && error.response.status === 404) {
            return null
        }
        if (error instanceof ZodError) {
            logger.warn('User response validation failed', {
                issues: error.issues,
            })
            return null
        }
        throw error
    }
}

export type FetchVerificationSessionParams = {
    scope: ChainScope
    signal?: AbortSignal
    /** Called once if Baanx is still preparing the link. */
    onPending?: () => void
}

/**
 * Starts/returns the KYC session via GET /v1/user/verification, waiting out
 * the 202s Baanx answers while the link is being prepared. The caller opens
 * the returned `sessionUrl`, then polls GET /v1/user for the
 * `verificationState` to transition. A 409 rejects with
 * {@link CardVerificationUnavailableError}.
 */
export const fetchVerificationSession = async (
    params: FetchVerificationSessionParams,
): Promise<KycSession> => {
    let response
    try {
        response = await awaitVerificationSessionResponse({
            send: () =>
                getCardTransport().request({
                    scope: params.scope,
                    method: 'GET',
                    path: '/v1/user/verification',
                    authenticated: true,
                    signal: params.signal,
                }),
            signal: params.signal,
            onPending: params.onPending,
        })
    } catch (error) {
        if (error instanceof HTTPError && error.response.status === 409) {
            const { message } = await getCardApiError(error)
            throw new CardVerificationUnavailableError(message)
        }
        throw error
    }
    const parsed = verificationSessionResponseSchema.parse(response.data)
    return { sessionUrl: parsed.sessionUrl }
}

export type SetUserTaxIdParams = {
    scope: ChainScope
    input: TaxIdInput
}

/**
 * Stores the user's tax ID via PATCH /v1/user/tax-id. Baanx keeps the first
 * value for good: a second call answers 400, and only its support can change it.
 */
export const setUserTaxId = async (
    params: SetUserTaxIdParams,
): Promise<void> => {
    await getCardTransport().request({
        scope: params.scope,
        method: 'PATCH',
        path: '/v1/user/tax-id',
        authenticated: true,
        data: params.input,
    })
}
