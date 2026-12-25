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

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { BAANX_CORRELATION_ID_HEADER } from './transport/baanx-headers'

/** Normalized view of a card/Baanx API failure, used to attribute it to a field. */
export type CardApiError = {
    /** HTTP status code, when the failure carried an HTTP response. */
    status?: number
    /** Machine-readable error code parsed from the response body, if present. */
    code?: string
    /** Human-readable message parsed from the response body, if present. */
    message?: string
    /** Baanx's login 400 says when it only lacks the 2FA code. */
    isOtpRequired?: boolean
    /** Baanx's `x-correlation-id`, the id its support traces a call by. */
    correlationId?: string
}

type BodyReadable = {
    text?: () => Promise<string>
    json?: () => Promise<unknown>
}

type JsonReadable = BodyReadable & {
    clone?: () => BodyReadable
    status?: unknown
    headers?: { get?: (name: string) => Nullable<string> }
}

/** Safely pulls the `response` object off an unknown thrown value. */
const getResponse = (error: unknown): Optional<JsonReadable> => {
    if (typeof error !== 'object' || error === null) return undefined
    const response = (error as { response?: unknown }).response
    return typeof response === 'object' && response !== null
        ? (response as JsonReadable)
        : undefined
}

/** Inlined rather than imported so this normalizer stays self-contained. */
const getStatus = (error: unknown): Optional<number> => {
    const status = getResponse(error)?.status
    return typeof status === 'number' ? status : undefined
}

const getCorrelationId = (error: unknown): Optional<string> => {
    try {
        const id = getResponse(error)?.headers?.get?.(
            BAANX_CORRELATION_ID_HEADER,
        )
        return typeof id === 'string' && id.length > 0 ? id : undefined
    } catch {
        return undefined
    }
}

/**
 * Clones first so the original stream is never consumed, and swallows failures —
 * the body shape is undocumented, so callers must not depend on it. Prefers
 * `text()` + `JSON.parse` (most robust across runtimes), falling back to
 * `json()` for sources that only expose that.
 */
const readJsonBody = async (response: JsonReadable): Promise<unknown> => {
    try {
        const source =
            typeof response.clone === 'function' ? response.clone() : response
        if (typeof source.text === 'function') {
            const text = await source.text()
            return text ? JSON.parse(text) : undefined
        }
        if (typeof source.json === 'function') return await source.json()
        return undefined
    } catch {
        return undefined
    }
}

const firstString = (
    body: Record<string, unknown>,
    keys: string[],
): Optional<string> => {
    for (const key of keys) {
        const value = body[key]
        if (typeof value === 'string' && value.length > 0) return value
    }
    return undefined
}

type NestedError = { status?: number; code?: string; message?: string }

/**
 * Baanx nests its real error as a JSON *string* inside `message`, e.g.
 * `{"message":"{\"error\":\"Duplicate onboardingId\"}"}`. Returns undefined
 * when `value` isn't a JSON-object string (the common case), so the caller keeps
 * the original message untouched.
 */
const unwrapNestedError = (value: Optional<string>): Optional<NestedError> => {
    if (!value || !value.trimStart().startsWith('{')) return undefined
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return undefined
    }
    if (typeof parsed !== 'object' || parsed === null) return undefined

    const inner = (parsed as { error?: unknown }).error
    const details = (parsed as { details?: unknown }).details
    const firstDetail =
        Array.isArray(details) && typeof details[0] === 'string'
            ? details[0]
            : undefined

    // `error` as an object: { status, message, errorCode }.
    if (typeof inner === 'object' && inner !== null) {
        const record = inner as Record<string, unknown>
        return {
            status:
                typeof record.status === 'number' ? record.status : undefined,
            code:
                typeof record.errorCode === 'string'
                    ? record.errorCode
                    : undefined,
            message:
                typeof record.message === 'string'
                    ? record.message
                    : firstDetail,
        }
    }
    // `error` as a string: "Duplicate onboardingId" (+ `details`).
    if (typeof inner === 'string') {
        return { code: inner, message: firstDetail ?? inner }
    }
    return firstDetail ? { message: firstDetail } : undefined
}

/**
 * ky pre-parses and CONSUMES the body into `error.data`, so
 * `error.response.json()` no longer works — that's the canonical source. Falls
 * back to the response directly for non-ky errors and test mocks.
 */
const resolveErrorBody = async (error: unknown): Promise<unknown> => {
    if (typeof error === 'object' && error !== null) {
        const data = (error as { data?: unknown }).data
        if (data !== undefined && data !== null) return data
    }
    const response = getResponse(error)
    return response ? await readJsonBody(response) : undefined
}

/**
 * Always resolves, never throws, so callers can branch inside a `catch`. The
 * body is parsed best-effort — Baanx's exact shape is undocumented.
 */
export const getCardApiError = async (
    error: unknown,
): Promise<CardApiError> => {
    const apiError = await parseCardApiError(error)
    const correlationId = getCorrelationId(error)
    return correlationId ? { ...apiError, correlationId } : apiError
}

const parseCardApiError = async (error: unknown): Promise<CardApiError> => {
    const status = getStatus(error)
    return toCardApiError(status, await resolveErrorBody(error))
}

const toCardApiError = (
    status: Optional<number>,
    body: unknown,
): CardApiError => {
    // A plain-text error body is itself the message, unless it is markup: an
    // Express 404 page is text/html and would otherwise be shown verbatim.
    if (typeof body === 'string') {
        const text = body.trim()
        const isMarkup = text.startsWith('<')
        return {
            status,
            message: text.length > 0 && !isMarkup ? body : undefined,
        }
    }
    if (typeof body !== 'object' || body === null) return { status }

    const record = body as Record<string, unknown>
    // `type`/`details`/`data.message` are the delegation service's error shape.
    const code = firstString(record, ['code', 'errorCode', 'error', 'type'])
    const data = record.data
    const message =
        firstString(record, [
            'message',
            'detail',
            'details',
            'error_description',
        ]) ??
        (typeof data === 'object' && data !== null
            ? firstString(data as Record<string, unknown>, ['message'])
            : undefined)

    // Baanx wraps the real error as a JSON string inside `message` — unwrap it so
    // callers see the actual status/code/message instead of an opaque blob.
    const otp = record.isOtpRequired === true ? { isOtpRequired: true } : {}
    const nested = unwrapNestedError(message)
    if (nested) {
        return {
            status: status ?? nested.status,
            code: nested.code ?? code,
            message: nested.message ?? message,
            ...otp,
        }
    }

    return { status, code, message, ...otp }
}

/**
 * {@link getCardApiError} for a caller that can't wait: reads only the body ky
 * already parsed, so a failure without one has just its status.
 */
export const getParsedCardApiError = (error: unknown): CardApiError =>
    toCardApiError(
        getStatus(error),
        (error as Optional<{ data?: unknown }>)?.data,
    )

/** HTTP statuses that mean "this value conflicts with an existing record". */
const CONFLICT_STATUSES = new Set([409, 422])

/** True when the failure looks like a duplicate/conflict (e.g. value taken). */
export const isConflictError = (apiError: CardApiError): boolean =>
    apiError.status !== undefined && CONFLICT_STATUSES.has(apiError.status)

/** True when the failure looks like a rejected/invalid submission (400/422). */
export const isInvalidInputError = (apiError: CardApiError): boolean =>
    apiError.status === 400 || apiError.status === 422

/**
 * Baanx documents a lock after repeated failed logins as a 403 whose message
 * carries the support address, so a bare 403 (e.g. from a WAF) doesn't count.
 * A 429 is a rate limit that passes, not a lock.
 */
export const isAccountLockedError = (apiError: CardApiError): boolean => {
    if (apiError.status === 423) return true
    if (apiError.status !== 403) return false
    const message = apiError.message ?? ''
    return /\blocked\b/i.test(message) || message.includes('@')
}

/**
 * GET /v1/auth/register stops answering for an onboarding id once Baanx has
 * turned the record into an account ("Invalid onboarding ID"). Matched on the
 * message, since a missing route's bare 404 is an outage, not a verdict.
 */
export const isOnboardingNotFoundError = (apiError: CardApiError): boolean => {
    const text =
        `${apiError.code ?? ''} ${apiError.message ?? ''}`.toLowerCase()
    // indexOf, not /onboarding.*not found/: the unbounded `.*` is quadratic
    // on a server message that repeats "onboarding".
    const onboardingAt = text.indexOf('onboarding')
    return (
        text.includes('invalid onboarding id') ||
        (onboardingAt !== -1 && text.includes('not found', onboardingAt))
    )
}

/**
 * A rejected email/password on login. Baanx documents 400 but its dev API
 * answers 404 "Invalid Login Details", and 401 has been seen too. The 404 is
 * matched on its message so a missing route still reads as an outage.
 */
export const isInvalidCredentialsError = (apiError: CardApiError): boolean =>
    apiError.status === 401 ||
    isInvalidInputError(apiError) ||
    (apiError.status === 404 && /invalid login/i.test(apiError.message ?? ''))

/**
 * Lets a retried non-idempotent submit count as success. Matched on message
 * text, since Baanx's status for this case is unconfirmed.
 */
export const isDuplicateError = (apiError: CardApiError): boolean =>
    /duplicate|already exists/i.test(
        `${apiError.code ?? ''} ${apiError.message ?? ''}`,
    )

/**
 * `POST /v1/card/order` for a user who already holds a card, such as a retry
 * after an order that timed out here but went through. Baanx sends only the
 * message ("User already have a card"), no code.
 */
export const isCardAlreadyOrderedError = (apiError: CardApiError): boolean =>
    /already ha(s|ve) a card/i.test(
        `${apiError.code ?? ''} ${apiError.message ?? ''}`,
    )

/**
 * A delegation post-approval re-run after a prior success (e.g. an app restart
 * between create and approve). Matched on text like {@link isDuplicateError},
 * since the rejection carries no stable code.
 */
export const isAlreadyCreatedError = (apiError: CardApiError): boolean =>
    /already (created|approved)/i.test(
        `${apiError.code ?? ''} ${apiError.message ?? ''}`,
    )

/**
 * Baanx's address step returns this generic message when
 * the user was already created by an earlier attempt whose response was lost
 * (seen live on the dev env: first call 500s after creating the user, every
 * retry then fails with this text). Matched on text like
 * {@link isDuplicateError}; kept separate because other steps use
 * `isDuplicateError` with different follow-up semantics.
 */
export const isUserAlreadyCreatedError = (apiError: CardApiError): boolean =>
    /create user failed/i.test(
        `${apiError.code ?? ''} ${apiError.message ?? ''}`,
    )

/**
 * KYC not yet VERIFIED. Matched on text like {@link isDuplicateError}: the
 * guides document a `USER_NOT_VERIFIED` code, but the live sandbox has been
 * seen returning only the message.
 */
export const isNotVerifiedError = (apiError: CardApiError): boolean =>
    /USER_NOT_VERIFIED|not (been )?verified/i.test(
        `${apiError.code ?? ''} ${apiError.message ?? ''}`,
    )
