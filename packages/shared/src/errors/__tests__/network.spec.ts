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

import { describe, expect, it, vi } from 'vitest'
import { HTTPError, NetworkError, TimeoutError } from 'ky'
import { AppError, ErrorCategory, ErrorSeverity } from '../base'
import { isExpectedError } from '../expected'
import {
    NoConnectionError,
    PeraNetworkError,
    getNetworkErrorMessageKeys,
    isChainRefusedError,
    isConnectivityError,
    isDeviceAttestationRefusedError,
    isNotFoundError,
    isPeraNetworkError,
} from '../network'
import { IntegrityRequiredError } from '../integrity'
import { PeraServiceUnavailableError } from '../pera-service'

// Minimal ky HTTPError builder — ky's isHTTPError checks `instanceof HTTPError`.
const makeHttpError = (status: number): HTTPError => {
    const response = { status } as Response
    const request = {} as Request
    return new HTTPError(response, request, {} as never)
}

// ky's isNetworkError checks `instanceof NetworkError` (this ky version wraps
// fetch/DNS/connection failures in its own `NetworkError` class before the
// request layer sees them — a bare fetch `TypeError` does not satisfy the
// predicate here, since `isErrorType` matches on `instanceof` or `name`).
const makeNetworkError = (): NetworkError => new NetworkError({} as Request)

// ky's isTimeoutError checks `instanceof TimeoutError`.
const makeTimeoutError = (): TimeoutError => new TimeoutError({} as Request)

// Verbatim shapes React Native's fetch rejects with. Plain `Error`, name
// "Error" — none of them satisfy any of ky's runtime heuristics, so they arrive
// at the request layer unwrapped.
const RAW_PLATFORM_NETWORK_MESSAGES = [
    'fetch failed: java.net.UnknownHostException: Unable to resolve host "mainnet.api.perawallet.app": No address associated with hostname',
    'Network request failed',
    'fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:80',
]

// Same HTTPError shape as makeHttpError, but with a real Response carrying a
// body so `.clone().json()` (or `.text()`) resolves against real content.
const makeHttpErrorWithBody = (status: number, body: unknown): HTTPError => {
    const response = new Response(JSON.stringify(body), { status })
    const request = {} as Request
    return new HTTPError(response as never, request, {} as never)
}

describe('PeraNetworkError.fromKyError', () => {
    it('classifies a fetch network TypeError as offline (retryable)', () => {
        const err = PeraNetworkError.fromKyError(makeNetworkError())
        expect(err.kind).toBe('offline')
        expect(err.metadata.retryable).toBe(true)
        expect(err.metadata.category).toBe(ErrorCategory.NETWORK)
    })

    it('classifies a TimeoutError as timeout (retryable)', () => {
        const err = PeraNetworkError.fromKyError(makeTimeoutError())
        expect(err.kind).toBe('timeout')
        expect(err.metadata.retryable).toBe(true)
    })

    it('classifies HTTP 404 as client with status preserved (not retryable)', () => {
        const err = PeraNetworkError.fromKyError(makeHttpError(404))
        expect(err.kind).toBe('client')
        expect(err.status).toBe(404)
        expect(err.metadata.retryable).toBe(false)
    })

    it('classifies HTTP 429 as client with status preserved', () => {
        const err = PeraNetworkError.fromKyError(makeHttpError(429))
        expect(err.kind).toBe('client')
        expect(err.status).toBe(429)
    })

    it('reads Retry-After as delta-seconds or an HTTP date', () => {
        const withRetryAfter = (value: string) =>
            new HTTPError(
                new Response(null, {
                    status: 429,
                    headers: { 'Retry-After': value },
                }) as never,
                {} as Request,
                {} as never,
            )
        vi.useFakeTimers({ now: Date.parse('2026-11-18T10:00:00Z') })

        expect(
            PeraNetworkError.fromKyError(withRetryAfter('7')).retryAfterMs,
        ).toBe(7000)
        expect(
            PeraNetworkError.fromKyError(
                withRetryAfter('Wed, 18 Nov 2026 10:00:30 GMT'),
            ).retryAfterMs,
        ).toBe(30_000)
        expect(
            PeraNetworkError.fromKyError(withRetryAfter('soon')).retryAfterMs,
        ).toBeUndefined()
        expect(
            PeraNetworkError.fromKyError(makeHttpError(429)).retryAfterMs,
        ).toBeUndefined()
        vi.useRealTimers()
    })

    it('classifies HTTP 500 as server with status preserved (retryable)', () => {
        const err = PeraNetworkError.fromKyError(makeHttpError(500))
        expect(err.kind).toBe('server')
        expect(err.status).toBe(500)
        expect(err.metadata.retryable).toBe(true)
    })

    it('classifies an arbitrary throwable as unknown (not retryable)', () => {
        const err = PeraNetworkError.fromKyError(new Error('boom'))
        expect(err.kind).toBe('unknown')
        expect(err.metadata.retryable).toBe(false)
    })

    // RN's fetch never produces the `TypeError` + exact-message shape ky's
    // heuristics require, so ky hands these through unwrapped as plain `Error`s.
    it.each(RAW_PLATFORM_NETWORK_MESSAGES)(
        'classifies an unwrapped platform network error as offline: %s',
        message => {
            const err = PeraNetworkError.fromKyError(new Error(message))
            expect(err.kind).toBe('offline')
            expect(err.metadata.retryable).toBe(true)
        },
    )

    it('is idempotent for an existing PeraNetworkError', () => {
        const original = PeraNetworkError.fromKyError(makeHttpError(404))
        expect(PeraNetworkError.fromKyError(original)).toBe(original)
    })

    it('preserves the original error and is an AppError instance', () => {
        const cause = makeHttpError(500)
        const err = PeraNetworkError.fromKyError(cause)
        expect(err.originalError).toBe(cause)
        expect(err instanceof AppError).toBe(true)
        expect(err instanceof Error).toBe(true)
    })

    it('isPeraNetworkError narrows correctly', () => {
        expect(
            isPeraNetworkError(
                PeraNetworkError.fromKyError(makeHttpError(404)),
            ),
        ).toBe(true)
        expect(isPeraNetworkError(new Error('x'))).toBe(false)
    })
})

describe('PeraNetworkError.fromKyErrorWithBody', () => {
    it('extracts the backend error type from the response body', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(400, { type: 'device_already_exists' }),
        )
        expect(error.kind).toBe('client')
        expect(error.status).toBe(400)
        expect(error.backendType).toBe('device_already_exists')
    })

    it('tolerates a non-JSON body', async () => {
        const response = new Response('nope', { status: 500 })
        const request = {} as Request
        const error = new HTTPError(response as never, request, {} as never)
        const result = await PeraNetworkError.fromKyErrorWithBody(error)
        expect(result.kind).toBe('server')
        expect(result.backendType).toBeUndefined()
    })

    it('leaves backendType unset for a JSON body without a type field', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(400, { message: 'bad request' }),
        )
        expect(error.kind).toBe('client')
        expect(error.backendType).toBeUndefined()
    })

    it('leaves backendType unset for a non-string type field', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(400, { type: 42 }),
        )
        expect(error.kind).toBe('client')
        expect(error.backendType).toBeUndefined()
    })

    it('extracts the backend error code from an { error, code } body', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(422, {
                error: 'Unknown chain',
                code: 'unknown_chain',
            }),
        )
        expect(error.status).toBe(422)
        expect(error.backendCode).toBe('unknown_chain')
        expect(error.backendType).toBeUndefined()
    })

    it('reads the body ky already parsed into data', async () => {
        const error = makeHttpErrorWithBody(422, {})
        error.data = { code: 'chain_not_enabled' }
        await error.response.text()

        const result = await PeraNetworkError.fromKyErrorWithBody(error)

        expect(result.backendCode).toBe('chain_not_enabled')
    })

    it('marks a listed backend code expected and keeps it readable', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(422, { code: 'some_refusal' }),
            ['some_refusal'],
        )

        expect(error.metadata.expected).toBe(true)
        expect(isExpectedError(error)).toBe(true)
        expect(error.backendCode).toBe('some_refusal')
    })

    it('keeps an unlisted backend code reportable', async () => {
        const body = { code: 'some_refusal' }

        const unlisted = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(422, body),
            ['amount_too_low'],
        )
        const noList = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(422, body),
        )

        expect(isExpectedError(unlisted)).toBe(false)
        expect(isExpectedError(noList)).toBe(false)
    })

    it('leaves backendCode unset for a non-string code field', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(422, { code: 7 }),
        )
        expect(error.backendCode).toBeUndefined()
    })

    it('reads the code nested under details', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(403, {
                status: 403,
                error: 'Forbidden',
                details: { code: 'device_secret_mismatch' },
            }),
            ['device_secret_mismatch'],
        )

        expect(error.backendCode).toBe('device_secret_mismatch')
        expect(error.metadata.expected).toBe(true)
    })

    it('prefers a top-level code to one under details', async () => {
        const error = await PeraNetworkError.fromKyErrorWithBody(
            makeHttpErrorWithBody(403, {
                code: 'top_level',
                details: { code: 'nested' },
            }),
        )

        expect(error.backendCode).toBe('top_level')
    })

    it.each([null, 'text', ['item'], { code: 7 }])(
        'leaves backendCode unset for details of %j',
        async details => {
            const error = await PeraNetworkError.fromKyErrorWithBody(
                makeHttpErrorWithBody(400, { error: 'Bad request', details }),
            )

            expect(error.kind).toBe('client')
            expect(error.backendCode).toBeUndefined()
        },
    )
})

describe('getNetworkErrorMessageKeys', () => {
    const keysFor = (base: string) => ({
        titleKey: `${base}.title`,
        bodyKey: `${base}.body`,
    })

    it('maps an integrity refusal → errors.integrity.unavailable, ahead of the 403 branch', () => {
        expect(
            getNetworkErrorMessageKeys(
                new IntegrityRequiredError({
                    code: 'APP_INTEGRITY_TOKEN_REQUIRED',
                    status: 403,
                    hadToken: false,
                }),
            ),
        ).toEqual(keysFor('errors.integrity.unavailable'))
    })

    it('maps a device attestation refusal → errors.general, ahead of the 403 branch', () => {
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('client', {
                    status: 403,
                    backendCode: 'APP_INTEGRITY_TOKEN_REQUIRED',
                }),
            ),
        ).toEqual(keysFor('errors.general'))
    })

    it('maps offline → errors.network.no_connection', () => {
        expect(
            getNetworkErrorMessageKeys(new PeraNetworkError('offline')),
        ).toEqual(keysFor('errors.network.no_connection'))
    })

    // The user-visible half of the ky-classification gap: before the platform
    // shapes were recognized these normalized to `unknown` and an offline user
    // got a generic error instead of "no connection".
    it('maps a normalized platform network error → errors.network.no_connection', () => {
        const normalized = PeraNetworkError.fromKyError(
            new Error(RAW_PLATFORM_NETWORK_MESSAGES[0]),
        )
        expect(getNetworkErrorMessageKeys(normalized)).toEqual(
            keysFor('errors.network.no_connection'),
        )
    })

    it('maps timeout → errors.network.timeout', () => {
        expect(
            getNetworkErrorMessageKeys(new PeraNetworkError('timeout')),
        ).toEqual(keysFor('errors.network.timeout'))
    })

    it('maps server → errors.api.server_error', () => {
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('server', { status: 500 }),
            ),
        ).toEqual(keysFor('errors.api.server_error'))
    })

    it('maps client 404 → errors.api.not_found', () => {
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('client', { status: 404 }),
            ),
        ).toEqual(keysFor('errors.api.not_found'))
    })

    it('maps client 401 and 403 → errors.api.unauthorized', () => {
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('client', { status: 401 }),
            ),
        ).toEqual(keysFor('errors.api.unauthorized'))
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('client', { status: 403 }),
            ),
        ).toEqual(keysFor('errors.api.unauthorized'))
    })

    it('maps other client statuses → errors.api.generic', () => {
        expect(
            getNetworkErrorMessageKeys(
                new PeraNetworkError('client', { status: 400 }),
            ),
        ).toEqual(keysFor('errors.api.generic'))
    })

    it('maps unknown kind and non-PeraNetworkError → errors.general', () => {
        expect(
            getNetworkErrorMessageKeys(new PeraNetworkError('unknown')),
        ).toEqual(keysFor('errors.general'))
        expect(getNetworkErrorMessageKeys(new Error('x'))).toEqual(
            keysFor('errors.general'),
        )
    })

    it('maps a NoConnectionError → errors.network.no_connection', () => {
        expect(getNetworkErrorMessageKeys(new NoConnectionError())).toEqual(
            keysFor('errors.network.no_connection'),
        )
    })
})

describe('isChainRefusedError', () => {
    it.each(['unknown_chain', 'chain_not_enabled'])(
        'is true for a 422 with code %s',
        backendCode => {
            expect(
                isChainRefusedError(
                    new PeraNetworkError('client', {
                        status: 422,
                        backendCode,
                    }),
                ),
            ).toBe(true)
        },
    )

    it('is false for another 422 code, another status or a plain error', () => {
        expect(
            isChainRefusedError(
                new PeraNetworkError('client', {
                    status: 422,
                    backendCode: 'invalid_asset_id',
                }),
            ),
        ).toBe(false)
        expect(
            isChainRefusedError(
                new PeraNetworkError('client', {
                    status: 400,
                    backendCode: 'chain_not_enabled',
                }),
            ),
        ).toBe(false)
        expect(isChainRefusedError(new Error('chain_not_enabled'))).toBe(false)
    })

    it('is true for a service error raised for a refused chain, and false for any other', () => {
        const scope = { chainId: 'ethereum', networkId: 'mainnet' } as const

        expect(
            isChainRefusedError(
                new PeraServiceUnavailableError(scope, 'assets', {
                    isChainRefused: true,
                }),
            ),
        ).toBe(true)
        expect(
            isChainRefusedError(
                new PeraServiceUnavailableError(scope, 'assets', {
                    isSwitchedOff: true,
                }),
            ),
        ).toBe(false)
        expect(
            isChainRefusedError(new PeraServiceUnavailableError(scope)),
        ).toBe(false)
    })
})

describe('isDeviceAttestationRefusedError', () => {
    it.each([
        [403, 'APP_INTEGRITY_TOKEN_REQUIRED'],
        [401, 'APP_INTEGRITY_TOKEN_INVALID'],
    ])('is true for a %i with code %s', (status, backendCode) => {
        expect(
            isDeviceAttestationRefusedError(
                new PeraNetworkError('client', { status, backendCode }),
            ),
        ).toBe(true)
    })

    it.each([
        ['a codeless 403', new PeraNetworkError('client', { status: 403 })],
        [
            'a 403 for another reason',
            new PeraNetworkError('client', {
                status: 403,
                backendCode: 'pair_restricted_in_country',
            }),
        ],
        [
            'a 403 closed to the platform',
            new PeraNetworkError('client', {
                status: 403,
                backendCode: 'APP_INTEGRITY_PLATFORM_NOT_ALLOWED',
            }),
        ],
        [
            'a 422 chain refusal',
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'chain_not_enabled',
            }),
        ],
        [
            'a 500 carrying an integrity code',
            new PeraNetworkError('server', {
                status: 500,
                backendCode: 'APP_INTEGRITY_TOKEN_REQUIRED',
            }),
        ],
        [
            'the extension integrity error',
            new IntegrityRequiredError({
                code: 'APP_INTEGRITY_TOKEN_REQUIRED',
                status: 403,
                hadToken: false,
            }),
        ],
        ['a plain error', new Error('APP_INTEGRITY_TOKEN_REQUIRED')],
    ])('is false for %s', (_label, error) => {
        expect(isDeviceAttestationRefusedError(error)).toBe(false)
    })
})

describe('isConnectivityError', () => {
    it('is true for PeraNetworkError with kind offline', () => {
        expect(isConnectivityError(new PeraNetworkError('offline'))).toBe(true)
    })

    it('is true for NoConnectionError', () => {
        expect(isConnectivityError(new NoConnectionError())).toBe(true)
    })

    it('is true for a raw ky network error', () => {
        expect(isConnectivityError(makeNetworkError())).toBe(true)
    })

    it.each(RAW_PLATFORM_NETWORK_MESSAGES)(
        'is true for an unwrapped platform network error: %s',
        message => {
            expect(isConnectivityError(new Error(message))).toBe(true)
        },
    )

    it('is false for PeraNetworkError with kind server', () => {
        expect(
            isConnectivityError(
                new PeraNetworkError('server', { status: 500 }),
            ),
        ).toBe(false)
    })

    it('is false for a plain Error and non-errors', () => {
        expect(isConnectivityError(new Error('boom'))).toBe(false)
        expect(isConnectivityError(undefined)).toBe(false)
    })
})

describe('isNotFoundError', () => {
    it('is true for a PeraNetworkError with status 404', () => {
        expect(
            isNotFoundError(new PeraNetworkError('client', { status: 404 })),
        ).toBe(true)
    })

    it('is false for other PeraNetworkError statuses', () => {
        expect(
            isNotFoundError(new PeraNetworkError('client', { status: 400 })),
        ).toBe(false)
    })

    it('falls back to structural .response.status for raw errors', () => {
        expect(isNotFoundError({ response: { status: 404 } })).toBe(true)
        expect(isNotFoundError({ response: { status: 500 } })).toBe(false)
        expect(isNotFoundError(null)).toBe(false)
    })
})

describe('expected-error classification', () => {
    it.each(['offline', 'timeout', 'server'] as const)(
        '%s is expected',
        kind => {
            expect(isExpectedError(new PeraNetworkError(kind))).toBe(true)
        },
    )

    it.each(['client', 'unknown'] as const)('%s is not expected', kind => {
        expect(isExpectedError(new PeraNetworkError(kind))).toBe(false)
    })

    it('a throttled 429 client error is expected', () => {
        expect(
            isExpectedError(new PeraNetworkError('client', { status: 429 })),
        ).toBe(true)
    })

    it.each([404, 422])('a %i client error is not expected', status => {
        expect(
            isExpectedError(new PeraNetworkError('client', { status })),
        ).toBe(false)
    })
})

describe('NoConnectionError', () => {
    it('carries reportable, retryable network metadata', () => {
        const error = new NoConnectionError()

        expect(error).toBeInstanceOf(AppError)
        expect(error.message).toBe('No network connection found')
        expect(error.metadata).toMatchObject({
            severity: ErrorSeverity.HIGH,
            category: ErrorCategory.NETWORK,
            recoverable: true,
            retryable: true,
        })
        expect(isExpectedError(error)).toBe(false)
    })

    it('is not a PeraNetworkError, so typed-kind consumers skip it', () => {
        expect(isPeraNetworkError(new NoConnectionError())).toBe(false)
    })
})
