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

import { describe, test, expect } from 'vitest'
import { AppError, ErrorCategory, ErrorSeverity } from '../base'
import { isExpectedError } from '../expected'

const appErrorWith = (expected?: boolean) =>
    new AppError('boom', {
        severity: ErrorSeverity.MEDIUM,
        category: ErrorCategory.NETWORK,
        expected,
    })

const appErrorWithOriginal = (originalError: Error) =>
    new AppError(
        'wrapper',
        { severity: ErrorSeverity.MEDIUM, category: ErrorCategory.NETWORK },
        originalError,
    )

describe('isExpectedError', () => {
    test('is true for an AppError explicitly flagged expected', () => {
        expect(isExpectedError(appErrorWith(true))).toBe(true)
    })

    test('is false for an AppError with no flag', () => {
        expect(isExpectedError(appErrorWith())).toBe(false)
    })

    test('is false for an AppError flagged false', () => {
        expect(isExpectedError(appErrorWith(false))).toBe(false)
    })

    test.each(['TimeoutError', 'AbortError', 'ScopeChangedError'])(
        'is true for a raw %s',
        name => {
            const error = new Error('aborted')
            error.name = name
            expect(isExpectedError(error)).toBe(true)
        },
    )

    test.each([
        'fetch failed',
        'Network request failed',
        'Unable to resolve host "example.com"',
        'java.net.UnknownHostException: example.com',
    ])('is true for the platform network message %s', message => {
        expect(isExpectedError(new Error(message))).toBe(true)
    })

    test.each([
        'Failed to fetch',
        'Failed to fetch (example.com)',
        'NetworkError when attempting to fetch resource.',
        'Load failed',
        'The Internet connection appears to be offline.',
    ])('is true for the browser fetch TypeError %s', message => {
        expect(isExpectedError(new TypeError(message))).toBe(true)
    })

    test.each(['Load failed to parse (x)', 'Load failed (x', 'Load failedx'])(
        'is false for the near-miss browser message %s',
        message => {
            expect(isExpectedError(new TypeError(message))).toBe(false)
        },
    )

    test('is false for a browser fetch message on a non-TypeError', () => {
        expect(isExpectedError(new Error('Load failed'))).toBe(false)
    })

    test.each([500, 502, 503, 429])(
        'is true for an error carrying response status %i',
        status => {
            expect(isExpectedError({ response: { status } })).toBe(true)
        },
    )

    test.each([400, 401, 404, 422])(
        'is false for an error carrying response status %i',
        status => {
            expect(isExpectedError({ response: { status } })).toBe(false)
        },
    )

    describe('an AppError carrying an HTTP status', () => {
        class StatusError extends AppError {
            constructor(
                public readonly status: number,
                originalError?: Error,
            ) {
                super(
                    'status',
                    {
                        severity: ErrorSeverity.MEDIUM,
                        category: ErrorCategory.NETWORK,
                        expected: false,
                    },
                    originalError,
                )
            }
        }
        const kyShaped = (status: number) =>
            Object.assign(new Error('http'), { response: { status } })

        test.each([429, 503])(
            'is true for its own status %i despite expected: false',
            status => {
                expect(isExpectedError(new StatusError(status))).toBe(true)
            },
        )

        test.each([404, 422])('is false for its own status %i', status => {
            expect(isExpectedError(new StatusError(status))).toBe(false)
        })

        test('is true when the wrapped original error has a 5xx response', () => {
            const wrapped = appErrorWithOriginal(kyShaped(503))
            expect(isExpectedError(wrapped)).toBe(true)
        })

        test('is true through a chain of AppErrors ending in a 429', () => {
            const chain = appErrorWithOriginal(
                appErrorWithOriginal(kyShaped(429)),
            )
            expect(isExpectedError(chain)).toBe(true)
        })

        test('is false when the wrapped original error has a 4xx response', () => {
            expect(isExpectedError(appErrorWithOriginal(kyShaped(422)))).toBe(
                false,
            )
        })
    })

    test('is false for a plain error', () => {
        expect(isExpectedError(new Error('something broke'))).toBe(false)
    })

    test('is false for null and undefined', () => {
        expect(isExpectedError(null)).toBe(false)
        expect(isExpectedError(undefined)).toBe(false)
    })

    test('does not throw on an Error with a throwing name accessor', () => {
        // Must be a real Error: a plain object short-circuits at the
        // `instanceof Error` check and never reaches the guarded read.
        const hostile = new Error('hostile')
        Object.defineProperty(hostile, 'name', {
            get() {
                throw new Error('boom')
            },
        })
        expect(() => isExpectedError(hostile)).not.toThrow()
        expect(isExpectedError(hostile)).toBe(false)
    })
})
