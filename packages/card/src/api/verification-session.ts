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
    AppError,
    ErrorCategory,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { CardTransportResponse } from './transport'

const HTTP_ACCEPTED = 202

/** Baanx asks callers to give up this long after the first 202. */
export const VERIFICATION_SESSION_WAIT_LIMIT_MS = 5 * 60_000

/**
 * Baanx's `Retry-After` is a 1-second minimum; asking that often for minutes
 * buys nothing, so this is the floor when the caller sets none.
 */
const DEFAULT_MIN_RETRY_MS = 2000

/** Baanx kept answering 202 for the whole wait: the KYC link never arrived. */
export class CardVerificationSessionNotReadyError extends AppError {
    constructor(message = 'The verification link is not ready yet.') {
        // The screen tells the user to try later; nothing to report.
        super(message, { category: ErrorCategory.ACCOUNTS, expected: true })
        this.name = 'CardVerificationSessionNotReadyError'
    }
}

/**
 * Baanx refused to start a KYC session (`GET /v1/user/verification` 409): the
 * account is already verified or under review, or it can't be verified as it
 * stands. `message` is Baanx's own reason when it sent one.
 */
export class CardVerificationUnavailableError extends AppError {
    public readonly reason: Optional<string>

    constructor(reason?: string) {
        super(reason ?? 'Verification cannot be started for this account.', {
            category: ErrorCategory.ACCOUNTS,
            expected: true,
        })
        this.name = 'CardVerificationUnavailableError'
        this.reason = reason
    }
}

export type AwaitVerificationSessionParams = {
    /** One request to the session endpoint. */
    send: () => Promise<CardTransportResponse<unknown>>
    /** Floor for the wait between requests, for an endpoint with a low rate limit. */
    minRetryMs?: number
    signal?: AbortSignal
    /** Called once, on the first 202. */
    onPending?: () => void
}

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
        const toAbortError = () =>
            signal?.reason instanceof Error
                ? signal.reason
                : new Error('Verification session request aborted')
        if (signal?.aborted) {
            reject(toAbortError())
            return
        }
        const onAbort = () => {
            clearTimeout(timer)
            reject(toAbortError())
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
    })

/**
 * Baanx answers 202 while it is still preparing the hosted KYC link. Repeats
 * the request after each `Retry-After` until an answer that is not a 202, and
 * returns that answer for the caller to parse.
 */
export const awaitVerificationSessionResponse = async ({
    send,
    minRetryMs = DEFAULT_MIN_RETRY_MS,
    signal,
    onPending,
}: AwaitVerificationSessionParams): Promise<CardTransportResponse<unknown>> => {
    let deadline: Optional<number>
    for (;;) {
        const response = await send()
        if (response.status !== HTTP_ACCEPTED) return response
        if (deadline === undefined) {
            deadline = Date.now() + VERIFICATION_SESSION_WAIT_LIMIT_MS
            onPending?.()
        }
        const delayMs = Math.max(response.retryAfterMs ?? 0, minRetryMs)
        if (Date.now() + delayMs > deadline) {
            throw new CardVerificationSessionNotReadyError()
        }
        await wait(delayMs, signal)
    }
}
