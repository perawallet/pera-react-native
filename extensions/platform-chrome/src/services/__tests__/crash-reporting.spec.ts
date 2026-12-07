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

import { afterEach, describe, expect, it, vi } from 'vitest'

const { sentryInitMock, captureExceptionMock } = vi.hoisted(() => ({
    sentryInitMock: vi.fn(),
    captureExceptionMock: vi.fn(),
}))
vi.mock('@sentry/browser', () => ({
    init: sentryInitMock,
    captureException: captureExceptionMock,
}))

const configMock = vi.hoisted(() => ({
    config: {
        sentryDsn: '',
        appEnvironment: 'development' as const,
        releaseTag: '',
    },
    isDebug: true,
}))
vi.mock('@perawallet/wallet-core-config', () => configMock)

import { ChromeCrashReportingService } from '../crash-reporting'

describe('ChromeCrashReportingService', () => {
    afterEach(() => {
        vi.clearAllMocks()
        configMock.config.sentryDsn = ''
        configMock.config.appEnvironment = 'development'
        configMock.isDebug = true
    })

    it('does not initialize Sentry in a debug build', () => {
        configMock.isDebug = true
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        new ChromeCrashReportingService().initializeCrashReporting()
        expect(sentryInitMock).not.toHaveBeenCalled()
    })

    it('does not initialize Sentry when sentryDsn is unset', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = ''
        new ChromeCrashReportingService().initializeCrashReporting()
        expect(sentryInitMock).not.toHaveBeenCalled()
    })

    it('initializes Sentry on a signed build with a DSN configured', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        configMock.config.appEnvironment = 'production'
        new ChromeCrashReportingService().initializeCrashReporting()

        expect(sentryInitMock).toHaveBeenCalledWith(
            expect.objectContaining({
                dsn: 'https://key@o0.ingest.sentry.io/0',
                environment: 'production',
            }),
        )
    })

    it('forwards errors to Sentry once initialized', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        const service = new ChromeCrashReportingService()
        service.initializeCrashReporting()

        const error = new TypeError('boom')
        service.recordNonFatalError(error)

        const reported = captureExceptionMock.mock.calls[0][0] as Error
        expect(reported.name).toBe('TypeError')
        expect(reported.message).toBe('boom')
        expect(reported.stack).toBe(error.stack)
    })

    it('reports the error without its logged context when it has one', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        const service = new ChromeCrashReportingService()
        service.initializeCrashReporting()
        const original = new Error('Database not initialized')

        service.recordNonFatalError(
            new Error('Query failed | context: {"queryKey":["a"]}'),
            'Query failed',
            original,
        )

        const reported = captureExceptionMock.mock.calls[0][0] as Error
        expect(reported.message).toBe('Database not initialized')
        expect(reported.stack).toBe(original.stack)
    })

    // ky's HTTPError carries the stringified request body on `options`.
    it('sends none of the error own fields', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        const service = new ChromeCrashReportingService()
        service.initializeCrashReporting()
        const httpError = Object.assign(new Error('Request failed'), {
            name: 'HTTPError',
            options: { body: '{"password":"hunter2"}' },
            data: { detail: 'nope' },
        })

        service.recordNonFatalError(httpError)

        const reported = captureExceptionMock.mock.calls[0][0] as Error
        expect(reported.name).toBe('HTTPError')
        expect(reported).not.toHaveProperty('options')
        expect(reported).not.toHaveProperty('data')
    })

    describe('grouping HTTP failures', () => {
        const report = (error: Error) => {
            configMock.isDebug = false
            configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
            const service = new ChromeCrashReportingService()
            service.initializeCrashReporting()
            service.recordNonFatalError(error)
            return captureExceptionMock.mock.calls[0][1] as
                | { fingerprint?: string[] }
                | undefined
        }

        // Every HTTPError is built inside ky, so the stack can't separate
        // endpoints; the fingerprint does, without the query.
        it('fingerprints an HTTPError by its scrubbed status, method and URL', () => {
            const httpError = Object.assign(
                new Error(
                    'Request failed with status code 500 Internal Server Error: GET https://h.example/v1/assets/price-chart/?asset_id=123',
                ),
                { name: 'HTTPError' },
            )

            expect(report(httpError)?.fingerprint).toEqual([
                'http-failure',
                'Request failed with status code 500 Internal Server Error: GET https://h.example/v1/assets/price-chart/',
            ])
        })

        it('fingerprints a PeraNetworkError by its message, whatever its minified name', () => {
            const networkError = Object.assign(
                new Error(
                    '[network:client] 403 Request failed with status code 403 Forbidden: GET https://h.example/v1/ramp/regions/',
                ),
                { name: 't' },
            )

            expect(report(networkError)?.fingerprint).toEqual([
                'http-failure',
                'Request failed with status code 403 Forbidden: GET https://h.example/v1/ramp/regions/',
            ])
        })

        // The request hook reports the HTTPError and the query cache the
        // PeraNetworkError wrapping it: one failure, one issue.
        it('gives both reports of one failure the same fingerprint', () => {
            const httpError = Object.assign(
                new Error(
                    'Request failed with status code 400 Bad Request: GET https://h.example/v1/x/?q=1',
                ),
                { name: 'HTTPError' },
            )
            const networkError = new Error(
                '[network:client] 400 Request failed with status code 400 Bad Request: GET https://h.example/v1/x/?q=1',
            )

            const fromHook = report(httpError)?.fingerprint
            captureExceptionMock.mockClear()
            const fromCache = report(networkError)?.fingerprint

            expect(fromCache).toEqual(fromHook)
        })

        it('leaves any other error to the default grouping', () => {
            expect(report(new TypeError('boom'))).toBeUndefined()
        })

        it('still reports an error whose message is not a string', () => {
            const odd = Object.assign(new Error('x'), { message: 42 })

            expect(report(odd as unknown as Error)).toBeUndefined()
            expect(captureExceptionMock).toHaveBeenCalledTimes(1)
        })
    })

    it('wraps non-Error values before forwarding', () => {
        configMock.isDebug = false
        configMock.config.sentryDsn = 'https://key@o0.ingest.sentry.io/0'
        const service = new ChromeCrashReportingService()
        service.initializeCrashReporting()

        service.recordNonFatalError('a string error')
        expect(captureExceptionMock).toHaveBeenCalledWith(
            expect.objectContaining({ message: 'a string error' }),
        )
    })

    it('never throws when uninitialized (falls back to console.error)', () => {
        const service = new ChromeCrashReportingService()
        expect(() => service.recordNonFatalError(new Error('x'))).not.toThrow()
        expect(captureExceptionMock).not.toHaveBeenCalled()
    })
})

// Nothing logs key material today, so these guard the invariant rather than a
// known leak: one careless console.log or a signing error whose message quotes
// its payload would otherwise ship a secret to a third party.
describe('event scrubbing before send', () => {
    const initAndGetOptions = (): {
        beforeSend: (event: Record<string, unknown>) => Record<string, unknown>
        integrations: (
            defaults: Array<{ name: string }>,
        ) => Array<{ name: string }>
        dataCollection: Record<string, unknown>
    } => {
        configMock.config.sentryDsn = 'https://key@example.ingest.sentry.io/1'
        configMock.isDebug = false
        new ChromeCrashReportingService().initializeCrashReporting()
        return sentryInitMock.mock.calls[0][0]
    }

    afterEach(() => {
        configMock.isDebug = true
    })

    it('drops the free-form containers entirely', () => {
        const { beforeSend } = initAndGetOptions()

        const scrubbed = beforeSend({
            extra: { seed: 'anything' },
            contexts: { device: {} },
            breadcrumbs: [{ message: 'console output' }],
            request: { url: 'https://x' },
            user: { id: 'abc' },
        })

        expect(scrubbed.extra).toBeUndefined()
        expect(scrubbed.contexts).toBeUndefined()
        expect(scrubbed.breadcrumbs).toBeUndefined()
        expect(scrubbed.request).toBeUndefined()
        expect(scrubbed.user).toBeUndefined()
    })

    it('redacts a mnemonic that reached an exception message', () => {
        const { beforeSend } = initAndGetOptions()
        const phrase =
            'abandon ability able about above absent absorb abstract absurd abuse access accident'

        const scrubbed = beforeSend({
            exception: { values: [{ value: `failed to import ${phrase}` }] },
        }) as { exception: { values: Array<{ value: string }> } }

        expect(scrubbed.exception.values[0].value).not.toContain('abandon')
        expect(scrubbed.exception.values[0].value).toContain(
            '[redacted-phrase]',
        )
    })

    it.each([
        ['base64 key', 'c2VjcmV0'.repeat(8)],
        ['hex seed', 'a1b2c3d4'.repeat(9)],
    ])('redacts a %s in the message', (_label, secret) => {
        const { beforeSend } = initAndGetOptions()

        const scrubbed = beforeSend({ message: `boom ${secret}` }) as {
            message: string
        }

        expect(scrubbed.message).not.toContain(secret)
        expect(scrubbed.message).toContain('boom')
    })

    it('drops URL query strings, so one endpoint stays one issue', () => {
        const { beforeSend } = initAndGetOptions()

        const scrubbed = beforeSend({
            exception: {
                values: [
                    {
                        value: 'Request failed with status code 500 Internal Server Error: GET https://mainnet.api.perawallet.app/v1/assets/price-chart/?asset_id=123&period=one-day',
                    },
                ],
            },
        }) as { exception: { values: Array<{ value: string }> } }

        expect(scrubbed.exception.values[0].value).toBe(
            'Request failed with status code 500 Internal Server Error: GET https://mainnet.api.perawallet.app/v1/assets/price-chart/',
        )
    })

    it('keeps the quote or bracket around a URL when dropping its query', () => {
        const { beforeSend } = initAndGetOptions()

        const scrubbed = beforeSend({
            message:
                'Failed "https://h.example/p?x=1" (https://h.example/q?y=2)',
        }) as { message: string }

        expect(scrubbed.message).toBe(
            'Failed "https://h.example/p" (https://h.example/q)',
        )
    })

    it('leaves ordinary diagnostics readable', () => {
        const { beforeSend } = initAndGetOptions()

        const scrubbed = beforeSend({
            message: 'Offscreen database host unavailable after 15s',
        }) as { message: string }

        expect(scrubbed.message).toBe(
            'Offscreen database host unavailable after 15s',
        )
    })

    it('keeps only the error-capture integrations from the real defaults', async () => {
        const { integrations } = initAndGetOptions()
        const actual =
            await vi.importActual<typeof import('@sentry/browser')>(
                '@sentry/browser',
            )

        const kept = integrations(actual.getDefaultIntegrations({})).map(
            i => i.name,
        )

        expect(kept).not.toContain('Console')
        expect(kept).not.toContain('Breadcrumbs')
        expect(kept).not.toContain('BrowserApiErrors')
        expect(kept).toEqual(
            expect.arrayContaining(['GlobalHandlers', 'LinkedErrors']),
        )
    })

    it('turns off user info and request data collection', () => {
        const { dataCollection } = initAndGetOptions()

        expect(dataCollection).toMatchObject({
            userInfo: false,
            cookies: false,
            httpHeaders: false,
            httpBodies: [],
            urlQueryParams: false,
        })
    })
})
