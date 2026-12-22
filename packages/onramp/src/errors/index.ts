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

import type { Decimal } from 'decimal.js'

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    AppError,
    ErrorCategory,
    ErrorSeverity,
    isConnectivityError,
    isPeraNetworkError,
    isTransientNetworkError,
    type Nullable,
    type Maybe,
} from '@perawallet/wallet-core-shared'
import {
    isSwapQuoteGoneError,
    resolveRouterErrorBody,
} from '@perawallet/wallet-core-swaps'

import { unwrapNetworkError } from './unwrap'

/**
 * Preparing the destination account needs a sponsored transaction, and the
 * sponsor requires a device attestation token that isn't available.
 */
export class RampAttestationRequiredError extends AppError {
    constructor() {
        super('Device verification is required to prepare the account.', {
            category: ErrorCategory.UNKNOWN,
            recoverable: false,
        })
        this.name = 'RampAttestationRequiredError'
    }
}

/** The sponsor that pays to prepare the destination account can't pay right now. */
export class RampSponsorUnavailableError extends AppError {
    constructor(originalError?: Error) {
        super(
            'The sponsor could not pay to prepare the account.',
            {
                severity: ErrorSeverity.MEDIUM,
                category: ErrorCategory.TRANSACTIONS,
                recoverable: true,
                retryable: true,
                expected: true,
                titleKey: i18nKey('errors.fee_delegation.unavailable.title'),
                messageKey: i18nKey('errors.fee_delegation.unavailable.body'),
            },
            originalError,
        )
        this.name = 'RampSponsorUnavailableError'
    }
}

/** A shared account must pay to prepare itself: no sponsor covers one. */
export class RampSharedAccountUnfundedError extends AppError {
    constructor(originalError?: Error) {
        super(
            'The shared account cannot pay to prepare itself.',
            {
                severity: ErrorSeverity.LOW,
                category: ErrorCategory.TRANSACTIONS,
                recoverable: true,
                expected: true,
                titleKey: i18nKey('errors.fee_delegation.shared_account.title'),
                messageKey: i18nKey(
                    'errors.fee_delegation.shared_account.body',
                ),
            },
            originalError,
        )
        this.name = 'RampSharedAccountUnfundedError'
    }
}

/**
 * Source-amount limits of a quote the router refused, in the source's display
 * units. Either bound may be absent.
 */
export type RampQuoteLimits = {
    min: Nullable<Decimal>
    max: Nullable<Decimal>
}

/** The router refused a quote because the amount is below its minimum or above its maximum. */
export class RampAmountOutOfRangeError extends AppError {
    readonly bound: 'min' | 'max'
    readonly limits: RampQuoteLimits

    constructor(
        bound: 'min' | 'max',
        limits: RampQuoteLimits,
        message: string,
    ) {
        // A refusal is a user-input outcome, and a MIN/MAX tap provokes one on
        // purpose to learn the limit, so it never reaches crash reporting.
        super(message, {
            category: ErrorCategory.VALIDATION,
            recoverable: true,
            expected: true,
        })
        this.name = 'RampAmountOutOfRangeError'
        this.bound = bound
        this.limits = limits
    }
}

// Shape of a Pera API exception response body, ported from the web
// onramp peraApi.exception.types.ts.
interface PeraApiException {
    type: string
    fallback_message: string
    detail: Record<string, unknown>
}

function isPeraApiException(value: unknown): value is PeraApiException {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as Record<string, unknown>).type === 'string' &&
        typeof (value as Record<string, unknown>).fallback_message ===
            'string' &&
        typeof (value as Record<string, unknown>).detail === 'object' &&
        (value as Record<string, unknown>).detail !== null
    )
}

// The shared ky client throws an HTTPError that carries the parsed Pera error
// body on `.data`. Resolve the exception from either the error itself (if it's
// already the body) or that `.data` wrapper.
function resolvePeraApiException(error: unknown): Nullable<PeraApiException> {
    if (isPeraApiException(error)) return error
    const data = (error as Maybe<{ data?: unknown }>)?.data
    return isPeraApiException(data) ? data : null
}

// `fallback_message` is not always prose: a serialised dict can land in it
// verbatim, and showing "{'message': ...}" to a user is worse than a generic
// apology.
function isDisplayableMessage(message: string): boolean {
    return message.trim() !== '' && !message.trimStart().startsWith('{')
}

/** Whether the error is the router refusing the amount as below its minimum. */
export function isSourceAmountTooLowError(error: unknown): boolean {
    const raw = unwrapNetworkError(error)
    return raw instanceof RampAmountOutOfRangeError && raw.bound === 'min'
}

/** Whether the error is the router refusing the amount as above its maximum. */
export function isSourceAmountTooHighError(error: unknown): boolean {
    const raw = unwrapNetworkError(error)
    return raw instanceof RampAmountOutOfRangeError && raw.bound === 'max'
}

/**
 * The limits a refused amount came with, so the UI can offer tap-to-fix. Null
 * for any other error, or when the router named neither bound.
 */
export function resolveRampQuoteLimits(
    error: unknown,
): Nullable<RampQuoteLimits> {
    const raw = unwrapNetworkError(error)
    if (!(raw instanceof RampAmountOutOfRangeError)) return null
    const { min, max } = raw.limits
    return min === null && max === null ? null : raw.limits
}

/** The order call refused the quote as expired or already used: re-quote rather than retry it. */
export const isRampQuoteGoneError = (error: unknown): boolean =>
    isSwapQuoteGoneError(error)

// The backend translates its own 4xx messages; a 5xx message, or an upstream's
// rate limit relayed as a 429, is an English diagnostic that can name the upstream.
function isUntranslatedError(error: unknown, raw: unknown): boolean {
    const code =
        resolveRouterErrorBody(raw)?.code ??
        (isPeraNetworkError(error) ? error.backendCode : undefined)
    if (code === 'upstream_rate_limited') return true
    if (isPeraNetworkError(error)) return error.kind === 'server'
    const status = (raw as Maybe<{ status?: unknown }>)?.status
    return typeof status === 'number' && status >= 500
}

/**
 * A failure a later retry may fix (offline, a timeout, a 5xx, an upstream's
 * rate limit), as opposed to the router refusing the request itself.
 */
export function isTransientRampError(error: unknown): boolean {
    return (
        isConnectivityError(error) ||
        isTransientNetworkError(error) ||
        isUntranslatedError(error, unwrapNetworkError(error))
    )
}

const ATTESTATION_REQUIRED_MESSAGE =
    'Device verification is required to fund this account.'

/**
 * The backend's own user-facing message for an error, or null when it sent
 * none fit to show (a 5xx, an unknown error): the caller shows its own
 * translated copy then.
 */
export function toOnrampUserMessage(error: unknown): Nullable<string> {
    const raw = unwrapNetworkError(error)

    if (raw instanceof RampAttestationRequiredError) {
        return ATTESTATION_REQUIRED_MESSAGE
    }

    if (raw instanceof RampAmountOutOfRangeError) {
        return raw.message
    }

    if (isUntranslatedError(error, raw)) return null

    const exception = resolvePeraApiException(raw)
    if (exception) {
        return isDisplayableMessage(exception.fallback_message)
            ? exception.fallback_message
            : null
    }

    const routerError = resolveRouterErrorBody(raw)
    if (routerError) {
        // The server can also reject a token it considers invalid/expired.
        if (routerError.code?.startsWith('APP_INTEGRITY_TOKEN')) {
            return ATTESTATION_REQUIRED_MESSAGE
        }
        return routerError.error
    }

    return null
}
