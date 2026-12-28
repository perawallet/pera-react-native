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
    describe,
    test,
    expect,
    vi,
    beforeEach,
    afterEach,
    type Mock,
} from 'vitest'
import { inspect } from 'node:util'
import {
    logger,
    LogLevel,
    redactSensitiveContext,
    redactSensitiveUrl,
    type LogContext,
} from '../logging'
import { AppError, ErrorCategory, ErrorSeverity } from '../../errors/base'

const ALGORAND_ADDRESS =
    'HTJGYF56HKP5YLV6MLBOWROMYPZUONKBFLY2P2LNS3AHG5FFLHUKY7DCDY'
const EVM_ADDRESS = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const SOLANA_ADDRESS = '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'
const BITCOIN_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'

describe('logging', () => {
    beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe('logger', () => {
        beforeEach(() => {
            // Reset level to DEBUG for tests to ensure all logs are captured
            logger.setLevel(LogLevel.DEBUG)
            logger.setErrorReporter(undefined)
        })

        test('debug logs when level is DEBUG', () => {
            logger.debug('test message')
            expect(console.log).toHaveBeenCalledWith('[DEBUG] test message')
        })

        test('info logs when level is DEBUG', () => {
            logger.info('test message')
            expect(console.log).toHaveBeenCalledWith('[INFO] test message')
        })

        test('warn logs when level is DEBUG', () => {
            logger.warn('test message')
            expect(console.warn).toHaveBeenCalledWith('[WARN] test message')
        })

        test('error logs with context', () => {
            // Not named `key`: that is a sensitive exact key (WC handshake
            // key param) and gets redacted by design.
            const context = { detail: 'val' }
            logger.error('test error', context)
            expect(console.error).toHaveBeenCalledWith(
                '[ERROR] test error',
                context,
            )
        })

        test('formats Error objects in context', () => {
            const error = new Error('something broke')
            logger.error('operation failed', { error })
            expect(console.error).toHaveBeenCalledWith(
                '[ERROR] operation failed',
                expect.objectContaining({
                    error: expect.objectContaining({
                        name: 'Error',
                        message: 'something broke',
                    }),
                }),
            )
        })

        test('omits stack from formatted Error context value when missing', () => {
            const error = new Error('no stack')
            error.stack = undefined
            logger.error('operation failed', { error })
            expect(console.error).toHaveBeenCalledWith(
                '[ERROR] operation failed',
                {
                    error: {
                        name: 'Error',
                        message: 'no stack',
                    },
                },
            )
        })

        test('passes non-Error context values through as-is', () => {
            logger.warn('something happened', { error: 'a string error' })
            expect(console.warn).toHaveBeenCalledWith(
                '[WARN] something happened',
                { error: 'a string error' },
            )
        })

        test('does not log debug when level is INFO', () => {
            logger.setLevel(LogLevel.INFO)
            logger.debug('should not show')
            expect(console.log).not.toHaveBeenCalled()
        })

        test('logs error even when level is ERROR', () => {
            logger.setLevel(LogLevel.ERROR)
            logger.error('critical')
            expect(console.error).toHaveBeenCalledWith('[ERROR] critical')
        })

        test('forwards errors to configured error reporter', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('error message', { source: 'test' })

            expect(errorReporter).toHaveBeenCalledTimes(1)
            expect(errorReporter).toHaveBeenCalledWith(
                expect.objectContaining({
                    severity: 'error',
                    error: expect.any(Error),
                }),
            )
            expect(
                (
                    errorReporter.mock.calls[0]?.[0] as {
                        error: Error
                    }
                ).error.message,
            ).toContain('error message')
        })

        test('forwards critical logs to configured error reporter', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.critical('critical message')

            expect(errorReporter).toHaveBeenCalledTimes(1)
            expect(errorReporter).toHaveBeenCalledWith(
                expect.objectContaining({
                    severity: 'critical',
                    error: expect.any(Error),
                }),
            )
            expect(
                (
                    errorReporter.mock.calls[0]?.[0] as {
                        error: Error
                    }
                ).error.message,
            ).toContain('critical message')
        })

        // Every logger.error(<string>, ctx) call synthesizes its Error inside
        // reportError, so all 80-odd such sites share an identical stack. A
        // reporter that fingerprints on the stack merges them into one issue;
        // groupingKey is what separates them.
        test('sets groupingKey to the bare message for a string log', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('Request error encountered', { status: 500 })

            expect(errorReporter).toHaveBeenCalledWith(
                expect.objectContaining({
                    groupingKey: 'Request error encountered',
                }),
            )
        })

        // Interpolated context would make every event a distinct issue, which
        // is the opposite failure to the one groupingKey fixes.
        test('keeps context out of groupingKey even though the message carries it', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('Sync step failed', { subject: 'ADDR1' })

            const payload = errorReporter.mock.calls[0]?.[0] as {
                error: Error
                groupingKey?: string
            }
            expect(payload.groupingKey).toBe('Sync step failed')
            expect(payload.error.message).toContain('ADDR1')
        })

        // An Error argument brings a real stack that already points at the
        // throw site; naming it too would prepend a shared frame above distinct
        // stacks and merge sites that the stack had correctly separated.
        test('omits groupingKey when given an Error, letting its stack group it', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error(new Error('boom'), { step: 'attest' })

            const payload = errorReporter.mock.calls[0]?.[0] as {
                groupingKey?: string
            }
            expect(payload.groupingKey).toBeUndefined()
        })

        describe('the report without its context', () => {
            const reportedWithoutContext = (errorReporter: Mock) =>
                (errorReporter.mock.calls[0]?.[0] as { withoutContext?: Error })
                    .withoutContext

            test('is the error the log was about, for a string log with an error in context', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error('Query failed', {
                    queryKey: ['a'],
                    error: new Error('Database not initialized'),
                })

                const report = reportedWithoutContext(errorReporter)
                expect(report?.message).toBe('Database not initialized')
            })

            test('is the logged error itself when it came with context', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(new TypeError('boom'), { step: 'attest' })

                const report = reportedWithoutContext(errorReporter)
                expect(report?.message).toBe('boom')
                expect(report?.name).toBe('TypeError')
            })

            test('carries only the message for a string log with no error in context', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error('Sync step failed', { subject: 'ADDR1' })

                expect(reportedWithoutContext(errorReporter)?.message).toBe(
                    'Sync step failed',
                )
            })

            test('is absent when the report has no context to leave out', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error('Sync step failed')

                expect(reportedWithoutContext(errorReporter)).toBeUndefined()
            })
        })

        describe('report-code grouping', () => {
            const reportedKeys = (
                errorReporter: ReturnType<typeof vi.fn>,
            ): Array<string | undefined> =>
                errorReporter.mock.calls.map(
                    call => (call[0] as { groupingKey?: string }).groupingKey,
                )

            test.each([
                ['without context', undefined],
                ['with context', { step: 'submit' }],
            ])('keys an Error by its declared code %s', (_label, context) => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(
                    new AppError('boom', { reportCode: 'test.x' }),
                    context,
                )

                expect(reportedKeys(errorReporter)).toEqual(['test.x'])
            })

            test('gives two codes two different keys', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(new AppError('same', { reportCode: 'test.a' }))
                logger.error(new AppError('same', { reportCode: 'test.b' }))

                expect(reportedKeys(errorReporter)).toEqual([
                    'test.a',
                    'test.b',
                ])
            })

            test('takes the wrapped error code when the wrapper declares none', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const inner = new AppError('inner', { reportCode: 'test.x' })

                logger.error(new AppError('outer', {}, inner))

                expect(reportedKeys(errorReporter)).toEqual(['test.x'])
            })

            test('keys a string log by the context error code, not the message', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const coded = new AppError('refused', { reportCode: 'test.x' })

                logger.error('Query failed', {
                    errorSummary: 'AppError',
                    error: coded,
                })

                expect(reportedKeys(errorReporter)).toEqual(['test.x'])
            })

            test('falls back to the context error code when a plain Error declares none', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const coded = new AppError('refused', { reportCode: 'test.x' })

                logger.error(new Error('plain'), { error: coded })

                expect(reportedKeys(errorReporter)).toEqual(['test.x'])
            })

            test('reports an expected coded error only as a breadcrumb under its code', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(
                    new AppError('offline', {
                        reportCode: 'test.x',
                        expected: true,
                    }),
                )

                expect(errorReporter).toHaveBeenCalledTimes(1)
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({
                        severity: 'expected',
                        groupingKey: 'test.x',
                    }),
                )
            })
        })

        test.each(['error', 'cause', 'reason'])(
            'adopts the stack of an Error passed in context.%s',
            key => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const cause = new Error('underlying')
                cause.stack =
                    'Error: underlying\n    at realOrigin (app.ts:1:1)'

                logger.error('wrapper message', { [key]: cause })

                const payload = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(payload.error.stack).toBe(cause.stack)
                // The message still carries the context, so the adopted stack
                // adds origin without losing detail.
                expect(payload.error.message).toContain('wrapper message')
            },
        )

        test('leaves the synthesized stack alone when context holds no Error', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('no cause here', { error: 'just a string' })

            const payload = errorReporter.mock.calls[0]?.[0] as { error: Error }
            expect(payload.error.stack).toBeDefined()
            expect(payload.error.message).toContain('no cause here')
        })

        test('does not forward warn logs to configured error reporter', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.warn('warn message')

            expect(errorReporter).not.toHaveBeenCalled()
        })

        test('does not throw when error reporter throws', () => {
            logger.setErrorReporter(() => {
                throw new Error('reporting failed')
            })

            expect(() => {
                logger.error('will still be logged')
            }).not.toThrow()
        })

        test('forwards the caught Error directly when no extra context is provided', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            const original = new Error('boom')
            logger.error(original)

            expect(errorReporter).toHaveBeenCalledWith(
                expect.objectContaining({
                    severity: 'error',
                    error: original,
                }),
            )
        })

        test('preserves the original name and stack when reporting an Error with context', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            const original = new TypeError('oh no')
            logger.error(original, { source: 'test' })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.name).toBe('TypeError')
            expect(reported.error.message).toContain('oh no')
            expect(reported.error.message).toContain('context:')
        })

        test('breaks circular references so the report still serializes', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            const circular: Record<string, unknown> = {}
            circular.self = circular

            logger.error('still goes out', circular as never)

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            // The redactor replaces the cycle with the truncation marker so
            // JSON.stringify never throws; the message is reportable rather
            // than dropped to the "[unserializable context]" fallback.
            expect(reported.error.message).toContain('still goes out')
            expect(reported.error.message).not.toContain(
                '[unserializable context]',
            )
        })

        test('does not crash when console.error throws (RN LogBox in dev)', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            // Simulate RN LogBox crashing inside console.error.
            ;(console.error as ReturnType<typeof vi.fn>).mockImplementation(
                () => {
                    throw new TypeError(
                        "Cannot read property 'log' of undefined",
                    )
                },
            )

            expect(() => logger.error('still reports')).not.toThrow()

            // Falls back to console.log so the dev still sees the message.
            expect(console.log).toHaveBeenCalledWith(
                '[ERROR] [ERROR] still reports',
            )

            // Error reporter (Sentry / etc.) still fires.
            expect(errorReporter).toHaveBeenCalledWith(
                expect.objectContaining({
                    severity: 'error',
                    error: expect.any(Error),
                }),
            )
        })

        test('does not crash when both console.error and console.log throw', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            ;(console.error as ReturnType<typeof vi.fn>).mockImplementation(
                () => {
                    throw new Error('LogBox blew up')
                },
            )
            ;(console.log as ReturnType<typeof vi.fn>).mockImplementation(
                () => {
                    throw new Error('also broken')
                },
            )

            expect(() => logger.error('still reports')).not.toThrow()
            expect(errorReporter).toHaveBeenCalled()
        })

        test.each([
            ['Algorand', ALGORAND_ADDRESS],
            ['EVM', EVM_ADDRESS],
            ['Solana', SOLANA_ADDRESS],
            ['Bitcoin', BITCOIN_ADDRESS],
        ])(
            'masks a %s address in the console line and the report',
            (_, address) => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const message = `account ${address} rejected`
                const context = {
                    detail: message,
                    payload: { accounts: [address] },
                    error: new Error('sync failed', {
                        cause: new Error(message),
                    }),
                }

                logger.error(new Error(message), context)
                logger.error(message, context)

                const consoleArgs = (console.error as Mock).mock.calls
                expect(inspect(consoleArgs, { depth: 12 })).toContain(
                    '[ERROR] account <address> rejected',
                )
                expect(inspect(consoleArgs, { depth: 12 })).not.toContain(
                    address,
                )
                const reported = errorReporter.mock.calls.flatMap(
                    ([report]) => {
                        const { error, withoutContext, groupingKey } =
                            report as {
                                error: Error
                                withoutContext?: Error
                                groupingKey?: string
                            }
                        return [
                            error.message,
                            error.stack,
                            withoutContext?.message,
                            withoutContext?.stack,
                            groupingKey,
                        ]
                    },
                )
                expect(reported.join('\n')).toContain('<address>')
                expect(reported.join('\n')).not.toContain(address)
            },
        )

        test('redacts a secret in the console line', () => {
            logger.error(
                'failed on perawallet://x?mnemonic=abandon+abandon+art',
            )

            expect(console.error).toHaveBeenCalledWith(
                '[ERROR] failed on perawallet://x?mnemonic=[REDACTED]',
            )
        })

        test('redacts a secret parameter that starts the message', () => {
            logger.error('mnemonic=abandon abandon art')

            expect(console.error).toHaveBeenCalledWith(
                '[ERROR] mnemonic=[REDACTED]',
            )
        })

        test('redacts mnemonic-bearing URLs in logger context', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('deeplink failed', {
                url: 'perawallet://app/recover-address/?mnemonic=word1+word2+word3+word4+word5',
            })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.message).not.toContain('word1+word2')
            expect(reported.error.message).toContain('[REDACTED]')
        })

        test('redacts sensitive keys at the top level of context', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('signing failed', {
                mnemonic: 'word1 word2 word3',
                userId: 'public-id',
            })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.message).not.toContain('word1 word2')
            expect(reported.error.message).toContain('[REDACTED]')
            expect(reported.error.message).toContain('public-id')
        })

        // Credential-shaped keys the sensitive list must cover: session/OAuth
        // tokens, PKCE material, card data, key material.
        test.each([
            ['accessToken', 'tok-abc123'],
            ['refresh_token', 'tok-refresh456'],
            ['pushToken', 'fcm-push789'],
            ['Authorization', 'Bearer tok-bearer'],
            ['bearerToken', 'tok-bearer2'],
            ['codeVerifier', 'pkce-verifier-xyz'],
            ['code_verifier', 'pkce-verifier-abc'],
            ['otp', '123456-otp'],
            ['otpCode', '654321-otp'],
            ['pan', '4111111111111111'],
            ['cvv', '987-cvv'],
            ['cvc', '789-cvc'],
            ['entropy', 'deadbeefcafe'],
        ])('redacts credential key %s in context', (key, value) => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('request failed', { [key]: value, requestId: 'req-1' })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.message).not.toContain(value)
            expect(reported.error.message).toContain('[REDACTED]')
            expect(reported.error.message).toContain('req-1')
        })

        // `pan` and `otp` must stay exact-key matches: as substrings they
        // would wipe the diagnostic keys below (and any `*shotP*` word
        // contains "otp").
        test('preserves diagnostic keys that merely contain pan/otp', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('card sync failed', {
                panLast4: '1234',
                isExpanded: true,
                participants: 3,
                isOtpRequired: true,
                screenshotPrevention: 'active',
            })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.message).toContain('"panLast4":"1234"')
            expect(reported.error.message).toContain('"isExpanded":true')
            expect(reported.error.message).toContain('"participants":3')
            expect(reported.error.message).toContain('"isOtpRequired":true')
            expect(reported.error.message).toContain('"active"')
        })

        // Regression sentinel for the M5 finding: the request layer logs a
        // failed request's parsed response body under `responseBody`, and the
        // structural walk must scrub credential keys inside it while keeping
        // the diagnostic `type`/`detail` siblings.
        test('redacts credential keys inside a logged response body object', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)

            logger.error('Request error encountered', {
                status: 400,
                responseBody: {
                    type: 'invalid_grant',
                    detail: 'code expired',
                    password: 'hunter2',
                    access_token: 'tok-leaked',
                },
            })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
            }
            expect(reported.error.message).not.toContain('hunter2')
            expect(reported.error.message).not.toContain('tok-leaked')
            expect(reported.error.message).toContain('invalid_grant')
            expect(reported.error.message).toContain('code expired')
        })

        // The request layer passes ky's HTTPError as the context error; it
        // carries the stringified request body on `options`.
        test('keeps a context error request body out of the report and the console', () => {
            const errorReporter = vi.fn()
            logger.setErrorReporter(errorReporter)
            const httpError = Object.assign(
                new Error('Request failed with status code 400'),
                {
                    name: 'HTTPError',
                    options: { body: '{"password":"hunter2"}' },
                },
            )

            logger.error('Request error encountered', {
                status: 400,
                error: httpError,
            })

            const reported = errorReporter.mock.calls[0]?.[0] as {
                error: Error
                withoutContext?: Error
            }
            expect(reported.error.message).not.toContain('hunter2')
            expect(reported.withoutContext?.message).toBe(
                'Request failed with status code 400',
            )
            expect(
                JSON.stringify(
                    (console.error as ReturnType<typeof vi.fn>).mock.calls,
                ),
            ).not.toContain('hunter2')
        })

        describe('error serialization', () => {
            const capturedContext = (): LogContext => {
                const call = (
                    console.error as ReturnType<typeof vi.fn>
                ).mock.calls.at(-1) as [string, LogContext]
                return call[1]
            }

            test('preserves a native module error code', () => {
                const error = Object.assign(new Error('keychain failed'), {
                    code: 'E_CRYPTO_FAILED',
                })

                logger.error('boom', { error })

                expect(capturedContext().error).toMatchObject({
                    name: 'Error',
                    message: 'keychain failed',
                    code: 'E_CRYPTO_FAILED',
                })
            })

            test('preserves a nested cause', () => {
                const cause = new Error('master key missing')
                const error = Object.assign(new Error('import failed'), {
                    cause,
                })

                logger.error('boom', { error })

                expect(capturedContext().error).toMatchObject({
                    message: 'import failed',
                    cause: { name: 'Error', message: 'master key missing' },
                })
            })

            test('caps the emitted cause chain at exactly MAX_CAUSE_DEPTH levels', () => {
                let error = new Error('root')
                for (let i = 0; i < 10; i += 1) {
                    error = Object.assign(new Error(`wrap-${i}`), {
                        cause: error,
                    })
                }

                logger.error('boom', { error })

                let node = capturedContext().error as {
                    cause?: { cause?: unknown }
                }
                let depth = 0
                while (node && 'cause' in node && node.cause !== undefined) {
                    depth += 1
                    node = node.cause as { cause?: { cause?: unknown } }
                }

                expect(depth).toBe(3)
            })

            test('survives a self-referential cause chain', () => {
                const error = new Error('loop')
                Object.defineProperty(error, 'cause', { value: error })

                expect(() => logger.error('boom', { error })).not.toThrow()
            })

            // The redactor short-circuits on Errors, so a non-Error cause needs its own route through it.
            test('redacts a sensitive key nested inside a plain-object cause', () => {
                const error = Object.assign(new Error('import failed'), {
                    cause: { mnemonic: 'word1 word2 word3 word4 word5' },
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: { mnemonic?: string }
                }
                expect(captured.cause).toEqual({ mnemonic: '[REDACTED]' })
            })

            test('redacts a sensitive key on an Error nested inside an object cause', () => {
                const inner = Object.assign(new Error('kdf'), {
                    mnemonic: 'LEAK-CANARY-1 word2 word3',
                })
                const error = Object.assign(new Error('import failed'), {
                    cause: { inner },
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: { inner?: { mnemonic?: string } }
                }
                expect(captured.cause?.inner?.mnemonic).toBe('[REDACTED]')
            })

            test('redacts a sensitive key on an Error nested inside an array cause', () => {
                const inner = Object.assign(new Error('kdf'), {
                    privateKey: 'LEAK-CANARY-2',
                })
                const error = Object.assign(new Error('import failed'), {
                    cause: [inner],
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: Array<{ privateKey?: string }>
                }
                expect(captured.cause?.[0]?.privateKey).toBe('[REDACTED]')
            })

            test('replaces a typed-array cause with a non-reversible size placeholder', () => {
                const error = Object.assign(new Error('import failed'), {
                    cause: new Uint8Array([1, 2, 3, 255, 254]),
                })

                logger.error('boom', { error })

                expect(capturedContext().error).toMatchObject({
                    cause: '[Uint8Array(5)]',
                })
            })

            test('preserves nativeStackAndroid frames and redacts a sensitive key planted in one', () => {
                const error = Object.assign(new Error('keychain failed'), {
                    code: 'E_CRYPTO_FAILED',
                    nativeStackAndroid: [
                        {
                            className: 'com.oblador.keychain.KeychainModule',
                            file: 'KeychainModule.java',
                            lineNumber: 812,
                            methodName: 'decrypt',
                        },
                        {
                            className: 'com.facebook.react.bridge.PromiseImpl',
                            file: 'PromiseImpl.kt',
                            lineNumber: 45,
                            methodName: 'reject',
                            mnemonic: 'word1 word2 word3',
                        },
                    ],
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    nativeStackAndroid?: Array<Record<string, unknown>>
                }
                expect(captured.nativeStackAndroid?.[0]).toMatchObject({
                    className: 'com.oblador.keychain.KeychainModule',
                    file: 'KeychainModule.java',
                    lineNumber: 812,
                    methodName: 'decrypt',
                })
                expect(captured.nativeStackAndroid?.[1]?.mnemonic).toBe(
                    '[REDACTED]',
                )
            })

            test('redacts a URI-embedded secret in a directly-chained cause Error message', () => {
                const cause = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                )
                const error = Object.assign(new Error('import failed'), {
                    cause,
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: { message?: string }
                }
                expect(captured.cause?.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
            })

            test('redacts a URI-embedded secret in an Error message nested inside an object cause', () => {
                const inner = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                )
                const error = Object.assign(new Error('import failed'), {
                    cause: { inner },
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: { inner?: { message?: string } }
                }
                expect(captured.cause?.inner?.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
            })

            // A stack's first line is the message, so redacting only `message`
            // leaves the same secret in the sibling `stack`.
            test('redacts a URI-embedded secret in the top-level error stack', () => {
                const error = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                )

                logger.error('boom', { error })

                const captured = capturedContext().error as { stack?: string }
                expect(captured.stack).toContain('mnemonic=[REDACTED]')
                expect(captured.stack).not.toContain('abandon')
            })

            test('keeps the rest of the payload when message is not a string', () => {
                const error = Object.assign(new Error('placeholder'), {
                    code: 'E_CRYPTO_FAILED',
                })
                Object.defineProperty(error, 'message', { value: 12_345 })

                logger.error('boom', { error })

                expect(capturedContext().error).toMatchObject({
                    name: 'Error',
                    message: 12_345,
                    code: 'E_CRYPTO_FAILED',
                })
            })

            test('caps nativeStackAndroid at ten frames', () => {
                const error = Object.assign(new Error('keychain failed'), {
                    nativeStackAndroid: Array.from(
                        { length: 20 },
                        (_, index) => ({
                            className: 'com.oblador.keychain.KeychainModule',
                            file: 'KeychainModule.java',
                            lineNumber: index,
                            methodName: 'decrypt',
                        }),
                    ),
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    nativeStackAndroid?: unknown[]
                }
                expect(captured.nativeStackAndroid).toHaveLength(10)
            })

            test('omits nativeStackAndroid on a nested cause Error', () => {
                const cause = Object.assign(new Error('keystore rejected'), {
                    nativeStackAndroid: [
                        {
                            className: 'com.oblador.keychain.KeychainModule',
                            file: 'KeychainModule.java',
                            lineNumber: 812,
                            methodName: 'decrypt',
                        },
                    ],
                })
                const error = Object.assign(new Error('import failed'), {
                    cause,
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: Record<string, unknown>
                }
                expect(captured.cause).not.toHaveProperty('nativeStackAndroid')
            })

            // An Error reached through a non-Error cause is walked by
            // redactSensitiveValue, which enumerates own keys and so needs the
            // same frame cap.
            test('caps nativeStackAndroid on an Error nested inside an object cause', () => {
                const inner = Object.assign(new Error('keystore rejected'), {
                    nativeStackAndroid: Array.from(
                        { length: 20 },
                        (_, index) => ({
                            className: 'com.oblador.keychain.KeychainModule',
                            file: 'KeychainModule.java',
                            lineNumber: index,
                            methodName: 'decrypt',
                        }),
                    ),
                })
                const error = Object.assign(new Error('import failed'), {
                    cause: { inner },
                })

                logger.error('boom', { error })

                const captured = capturedContext().error as {
                    cause?: { inner?: { nativeStackAndroid?: unknown[] } }
                }
                expect(captured.cause?.inner?.nativeStackAndroid).toHaveLength(
                    10,
                )
            })

            test('redacts a URI-embedded secret in the reported combined message', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                )
                logger.error(error, { source: 'test' })

                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(reported.error.message).toContain('mnemonic=[REDACTED]')
                expect(reported.error.message).not.toContain('abandon')
                expect(reported.error.stack).not.toContain('abandon')
            })

            test('redacts a URI-embedded secret when the Error is reported without context', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(
                    new Error(
                        'failed on perawallet://x?mnemonic=abandon+abandon+art',
                    ),
                )

                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(reported.error.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
                expect(reported.error.stack).not.toContain('abandon')
            })

            // redactSensitiveUrl throws on a non-string, and reportError's
            // catch-all would swallow the whole report — losing exactly the
            // native-module errors this ticket exists to diagnose.
            test('still reports an Error whose message is not a string', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error('placeholder')
                Object.defineProperty(error, 'message', { value: 12_345 })

                logger.error(error)
                logger.error(error, { source: 'test' })

                expect(errorReporter).toHaveBeenCalledTimes(2)
            })

            test('still reports an Error whose stack is not a string', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error('keychain failed')
                Object.defineProperty(error, 'stack', { value: 999 })

                logger.error(error)
                logger.error(error, { source: 'test' })

                expect(errorReporter).toHaveBeenCalledTimes(2)
            })

            // The reporter reads `.stack` the way a real one does
            // (`StackTrace.fromError`), so this fails if the reported error
            // still carries the live throwing accessor.
            test('still reports an Error whose stack accessor throws', () => {
                const readStacks: unknown[] = []
                const errorReporter = vi.fn(({ error }: { error: unknown }) => {
                    readStacks.push((error as Error).stack)
                })
                logger.setErrorReporter(errorReporter)

                const error = new Error('keychain failed')
                Object.defineProperty(error, 'stack', {
                    get() {
                        throw new Error('native accessor blew up')
                    },
                })

                logger.error(error)

                expect(errorReporter).toHaveBeenCalledTimes(1)
                expect(readStacks).toHaveLength(1)
                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(reported.error.message).toBe('keychain failed')
            })

            // String message + context Error is the shape every keystore call
            // site uses, and that path adopts the context error's stack.
            test('still reports when a context error stack accessor throws', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error('keychain failed')
                Object.defineProperty(error, 'stack', {
                    get() {
                        throw new Error('native accessor blew up')
                    },
                })

                logger.error('createAlgo25Key failed', {
                    error,
                    stage: 'seedImport',
                })

                expect(errorReporter).toHaveBeenCalledTimes(1)
                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                    groupingKey?: string
                }
                expect(reported.groupingKey).toBe('createAlgo25Key failed')
                expect(reported.error.message).toContain(
                    'createAlgo25Key failed',
                )
            })

            // A redacted report must stay indistinguishable from an untouched
            // one to a reporter that branches on `instanceof` or reads `.code`.
            test('keeps the prototype and own properties when redacting a reported Error subclass', () => {
                class KeystoreError extends Error {
                    public readonly code: string
                    public readonly metadata = { attempt: 2 }

                    constructor(message: string, code: string) {
                        super(message)
                        this.name = 'KeystoreError'
                        this.code = code
                    }
                }

                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(
                    new KeystoreError(
                        'failed on perawallet://x?mnemonic=abandon+abandon+art',
                        'E_CRYPTO_FAILED',
                    ),
                )

                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: KeystoreError
                }
                expect(reported.error).toBeInstanceOf(KeystoreError)
                expect(reported.error.constructor).toBe(KeystoreError)
                expect(reported.error.name).toBe('KeystoreError')
                expect(reported.error.code).toBe('E_CRYPTO_FAILED')
                expect(reported.error.metadata).toEqual({ attempt: 2 })
                expect(reported.error.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
            })

            // A native module can back any own property with an accessor that
            // throws; copying them in one Object.assign pass would abort on the
            // first one and lose the report entirely.
            test('still reports an Error with a throwing own enumerable getter', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                )
                Object.defineProperty(error, 'code', {
                    enumerable: true,
                    get() {
                        throw new Error('native accessor blew up')
                    },
                })

                logger.error(error)

                expect(errorReporter).toHaveBeenCalledTimes(1)
                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(reported.error.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
            })

            // Assigning over an inherited getter-only `message` is a strict-mode
            // TypeError; the redacted copy has to be defined, not assigned.
            test('still reports an Error whose inherited message is getter-only', () => {
                class NativeError extends Error {
                    public override get message(): string {
                        return 'failed on perawallet://x?mnemonic=abandon+abandon+art'
                    }
                }

                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                logger.error(new NativeError())

                expect(errorReporter).toHaveBeenCalledTimes(1)
                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error
                }
                expect(reported.error.message).toBe(
                    'failed on perawallet://x?mnemonic=[REDACTED]',
                )
            })

            test('drops sensitive own properties from the reported Error', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)

                const error = new Error(
                    'failed on perawallet://x?mnemonic=abandon+abandon+art',
                ) as Error & { mnemonic?: string; privateKey?: string }
                error.mnemonic = 'abandon abandon art'
                error.privateKey = 'deadbeefdeadbeef'

                logger.error(error)

                const reported = errorReporter.mock.calls[0]?.[0] as {
                    error: Error & { mnemonic?: string; privateKey?: string }
                }
                expect(reported.error.mnemonic).toBeUndefined()
                expect(reported.error.privateKey).toBeUndefined()

                const serialized = JSON.stringify(reported.error)
                expect(serialized).not.toContain('abandon')
                expect(serialized).not.toContain('deadbeef')
                expect(serialized).toBe('{}')
            })
        })

        describe('expected-error downgrade', () => {
            const expectedError = () =>
                new AppError('offline', {
                    severity: ErrorSeverity.MEDIUM,
                    category: ErrorCategory.NETWORK,
                    expected: true,
                })

            test('routes an expected error to console.warn, not console.error', () => {
                logger.error(expectedError())
                expect(console.warn).toHaveBeenCalled()
                expect(console.error).not.toHaveBeenCalled()
            })

            test('reports an expected error with severity "expected"', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error(expectedError())
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'expected' }),
                )
            })

            test('force bypasses the downgrade', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error(expectedError(), undefined, { force: true })
                expect(console.error).toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'error' }),
                )
            })

            test('critical is never downgraded', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.critical(expectedError())
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'critical' }),
                )
            })

            test('an unexpected error still reports at error severity', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error(new Error('real defect'))
                expect(console.error).toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'error' }),
                )
            })

            test('warn still reports nothing', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.warn('just a warning')
                expect(errorReporter).not.toHaveBeenCalled()
            })

            test('an expected error is downgraded even when context is present', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error(expectedError(), { step: 'sync' })
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'expected' }),
                )
            })

            // Most call sites log a constant string with the throwable in
            // context, so the classifier has to reach into it for the policy to
            // apply anywhere but the handful of sites that pass the error first.
            test('downgrades a string message carrying an expected error in context', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error('An error has occurred:', {
                    error: expectedError(),
                })
                expect(console.warn).toHaveBeenCalled()
                expect(console.error).not.toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'expected' }),
                )
            })

            // The algod/indexer shape: AbortSignal.timeout() rejects with a
            // DOMException the query cache logs as `message, { error }`.
            test('downgrades a context TimeoutError that is not an AppError', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                const timeout = new Error('The operation timed out')
                timeout.name = 'TimeoutError'
                logger.error('An error has occurred:', { error: timeout })
                expect(console.warn).toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'expected' }),
                )
            })

            test('an unexpected error in context still reports at error severity', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error('Something broke', { error: new Error('defect') })
                expect(console.error).toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'error' }),
                )
            })

            test('force bypasses the downgrade for a context error too', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.error(
                    'An error has occurred:',
                    { error: expectedError() },
                    { force: true },
                )
                expect(console.error).toHaveBeenCalled()
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'error' }),
                )
            })

            test('critical is never downgraded by a context error', () => {
                const errorReporter = vi.fn()
                logger.setErrorReporter(errorReporter)
                logger.critical('An error has occurred:', {
                    error: expectedError(),
                })
                expect(errorReporter).toHaveBeenCalledWith(
                    expect.objectContaining({ severity: 'critical' }),
                )
            })
        })
    })

    describe('redactSensitiveUrl', () => {
        test('redacts mnemonic query parameter', () => {
            expect(
                redactSensitiveUrl(
                    'perawallet://app/recover-address/?mnemonic=word1+word2',
                ),
            ).toBe('perawallet://app/recover-address/?mnemonic=[REDACTED]')
        })

        test('redacts multiple sensitive params', () => {
            const out = redactSensitiveUrl(
                'perawallet://app/?passphrase=secret&pin=123456&safe=ok',
            )
            expect(out).toContain('passphrase=[REDACTED]')
            expect(out).toContain('pin=[REDACTED]')
            expect(out).toContain('safe=ok')
        })

        test.each([
            [
                'Request failed with status code 401: GET https://api.example/v1/record?recordId=ob-1&q=rent',
                'Request failed with status code 401: GET https://api.example/v1/record',
            ],
            [
                '{"url":"https://api.example/a?q=rent","status":401}',
                '{"url":"https://api.example/a","status":401}',
            ],
            [
                'wss://relay.example/?auth=abc and http://b.example/x?y=(z',
                'wss://relay.example/ and http://b.example/x',
            ],
            [
                'at run (http://localhost:8081/index.bundle?platform=ios&dev=true:12:34)\nat next',
                'at run (http://localhost:8081/index.bundle:12:34)\nat next',
            ],
        ])('drops the query of a web url in %s', (input, expected) => {
            expect(redactSensitiveUrl(input)).toBe(expected)
        })

        test('keeps a web url whose question mark is in its fragment', () => {
            const url = 'https://app.example/#/search?tab=nft'
            expect(redactSensitiveUrl(url)).toBe(url)
        })

        test("drops the query of a web url inside another one's fragment", () => {
            expect(
                redactSensitiveUrl(
                    'https://app.example/#https://b.example/?q=rent',
                ),
            ).toBe('https://app.example/#https://b.example/')
        })

        test('stays fast on a long run of url starts', () => {
            const input = `?${'ws://'.repeat(60_000)}`
            const start = performance.now()
            redactSensitiveUrl(input)
            expect(performance.now() - start).toBeLessThan(1000)
        })

        test('keeps what a reported HTTP error and its stack say, without the query', () => {
            const reporter = vi.fn()
            logger.setErrorReporter(reporter)
            const error = Object.assign(
                new Error(
                    'Request failed: GET https://api.example/v1/list?searchKey=rent',
                ),
                { request: { url: 'https://api.example/?searchKey=rent' } },
            )

            logger.error('Query failed', { error })
            logger.setErrorReporter(null)

            const { error: report, withoutContext } = reporter.mock.calls[0][0]
            for (const sent of [report, withoutContext]) {
                expect(sent.message).toContain('https://api.example/v1/list')
                expect(`${sent.message}${sent.stack}`).not.toContain('rent')
            }
        })

        test('drops the query of a url with an address in its path', () => {
            expect(
                redactSensitiveUrl(
                    `https://api.example/v1/accounts/${ALGORAND_ADDRESS}/assets?q=rent`,
                ),
            ).toBe('https://api.example/v1/accounts/<address>/assets')
        })

        test('cuts call data to its function selector', () => {
            const word = (hex: string) => hex.padStart(64, '0')
            const data = `0xa9059cbb${word(EVM_ADDRESS.slice(2).toLowerCase())}${word('1')}`
            const message = [
                'Estimate Gas Arguments:',
                `  from:  ${EVM_ADDRESS}`,
                `  to:    ${EVM_ADDRESS}`,
                `  data:  ${data}`,
            ].join('\n')

            expect(redactSensitiveUrl(message)).toBe(
                [
                    'Estimate Gas Arguments:',
                    '  from:  <address>',
                    '  to:    <address>',
                    '  data:  0xa9059cbb<data>',
                ].join('\n'),
            )
        })

        test('masks an address padded to a 32-byte log topic', () => {
            const topic = `0x${EVM_ADDRESS.slice(2).padStart(64, '0')}`
            const transfer = `0x${'ddf252ad'.repeat(8)}`

            expect(
                redactSensitiveUrl(`"topics":["${transfer}",null,"${topic}"]`),
            ).toBe(`"topics":["${transfer}",null,"<address>"]`)
        })

        test.each([
            [`solana%253A${SOLANA_ADDRESS}`, 'solana%253A<address>'],
            [`bip122%25253A${BITCOIN_ADDRESS}`, 'bip122%25253A<address>'],
            [`first%250A${SOLANA_ADDRESS}`, 'first%250A<address>'],
            [
                `first\\n${SOLANA_ADDRESS}\\t${BITCOIN_ADDRESS}`,
                'first\\n<address>\\t<address>',
            ],
        ])('masks an address glued to an escape in %s', (input, expected) => {
            expect(redactSensitiveUrl(input)).toBe(expected)
        })

        // `%25` or a backslash right before an address also reads as the start
        // of an escape, which would take the address's first characters.
        test.each([
            [`x%25AB${ALGORAND_ADDRESS.slice(2)}`, 'x%25<address>'],
            [`x%252C${ALGORAND_ADDRESS.slice(2)}`, 'x%25<address>'],
            [`x%25AB${SOLANA_ADDRESS.slice(2)}`, 'x%25<address>'],
            [`x%25${BITCOIN_ADDRESS}`, 'x%25<address>'],
            [`x\\N${ALGORAND_ADDRESS.slice(1)}`, 'x\\<address>'],
            [`x\\tb${BITCOIN_ADDRESS.slice(2)}`, 'x\\<address>'],
        ])('masks an address right after a stray %s', (input, expected) => {
            expect(redactSensitiveUrl(input)).toBe(expected)
        })

        test('keeps error and function names readable', () => {
            const stack = [
                'CardVerificationSessionNotReadyError: not ready',
                '    at useEthereumTransactionPresentation (index.bundle:12:34)',
            ].join('\n')

            expect(redactSensitiveUrl(stack)).toBe(stack)
        })

        test.each([
            'https://api.example/v3/assets/31566704/',
            `0x${'88df0164'.repeat(8)}`,
            'NTRZR6HGMMZGYMJKUNVNLKLA427ACAVIPFNC6JHA5XNBQQHW7MWA',
            '6f1c2a9e-3b4d-4c8a-9f0e-1d2c3b4a5e6f',
            'ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG',
            // Zero-free hex is also valid base58.
            'at run (https://app.example/js/web/index-9f3c1a7e5b2d4c8e6a1f3b9d7c5e2a4f.js:1:2345)',
            '9F3C1A7E5B2D4C8E6A1F3B9D7C5E2A4F',
            `0x${'1'.padStart(64, '0')}`,
            `0x${(10n ** 24n).toString(16).padStart(64, '0')}`,
        ])('leaves hashes, ids and urls without an address as %s', input => {
            expect(redactSensitiveUrl(input)).toBe(input)
        })

        test('redacts secrets and addresses in the same string', () => {
            expect(
                redactSensitiveUrl(
                    `perawallet://app/?mnemonic=word1+word2&account=${ALGORAND_ADDRESS}`,
                ),
            ).toBe('perawallet://app/?mnemonic=[REDACTED]&account=<address>')
        })

        test('is a no-op for an app link without sensitive params', () => {
            const url = 'perawallet://app/path?foo=bar&baz=qux'
            expect(redactSensitiveUrl(url)).toBe(url)
        })

        test('is a no-op for plain strings without "="', () => {
            expect(redactSensitiveUrl('not a url')).toBe('not a url')
        })

        test('matches case-insensitively', () => {
            expect(
                redactSensitiveUrl('foo://x?MNEMONIC=word1+word2'),
            ).toContain('[REDACTED]')
        })

        test('redacts exact `txn`/`stxn` query params but preserves `txnGroup`', () => {
            const out = redactSensitiveUrl(
                'foo://x?txn=AAID&stxn=BBIE&txnGroup=g1',
            )
            expect(out).toContain('txn=[REDACTED]')
            expect(out).toContain('stxn=[REDACTED]')
            expect(out).toContain('txnGroup=g1')
        })

        test('redacts the exact `key` param (WC v1 symmetric handshake key) but preserves key-suffixed params', () => {
            const out = redactSensitiveUrl(
                'wc:topic@1?bridge=https://bridge.example&key=deadbeef&keyregType=online',
            )
            expect(out).toContain('key=[REDACTED]')
            expect(out).toContain('bridge=https://bridge.example')
            expect(out).toContain('keyregType=online')
        })

        test('redacts JSON-embedded sensitive values', () => {
            // The Pera Web QR deeplink is a raw JSON string, not a URL.
            // Without JSON-aware redaction the 32-byte cipher key would
            // pass through to the crash reporter on a deeplink failure.
            const json =
                '{"backupId":"abc","encryptionKey":"AAECAwQFBgcICQ==","version":1}'
            const out = redactSensitiveUrl(json)
            expect(out).not.toContain('AAECAwQFBgcICQ==')
            expect(out).toContain('"encryptionKey":"[REDACTED]"')
            expect(out).toContain('"backupId":"abc"')
        })

        test('redacts a JSON `salt` field — the credentials file spelling of the encryption key', () => {
            const out = redactSensitiveUrl(
                '{"version":1,"salt":"q311Z4ReDNWpMVuH8XdvSw=="}',
            )
            expect(out).not.toContain('q311Z4ReDNWpMVuH8XdvSw==')
            expect(out).toContain('"salt":"[REDACTED]"')
            expect(out).toContain('"version":1')
        })

        test('redacts JSON values for any sensitive fragment', () => {
            const json =
                '{"mnemonic":"a b c","privateKey":"deadbeef","safe":"ok"}'
            const out = redactSensitiveUrl(json)
            expect(out).toContain('"mnemonic":"[REDACTED]"')
            expect(out).toContain('"privateKey":"[REDACTED]"')
            expect(out).toContain('"safe":"ok"')
        })
    })

    describe('redactSensitiveContext', () => {
        test('keeps addresses used as object keys apart', () => {
            expect(
                redactSensitiveContext({
                    balances: { [ALGORAND_ADDRESS]: 1, [EVM_ADDRESS]: 2 },
                    [SOLANA_ADDRESS]: 'first',
                    [BITCOIN_ADDRESS]: 'second',
                }),
            ).toEqual({
                balances: { '<address>': 1, '<address> (2)': 2 },
                '<address>': 'first',
                '<address> (2)': 'second',
            })
        })

        test('redacts sensitive top-level keys', () => {
            const out = redactSensitiveContext({
                mnemonic: 'a b c',
                privateKey: 'deadbeef',
                user: 'will',
            })
            expect(out.mnemonic).toBe('[REDACTED]')
            expect(out.privateKey).toBe('[REDACTED]')
            expect(out.user).toBe('will')
        })

        // Cloud backup's user-facing "Encryption Key" is carried under `salt`,
        // so the belt-and-braces layer has to cover that spelling too.
        test('redacts `salt` keys at any nesting', () => {
            const out = redactSensitiveContext({
                salt: 'q311Z4ReDNWpMVuH8XdvSw==',
                credentials: { backupSalt: 'q311Z4ReDNWpMVuH8XdvSw==' },
                destination: 'device',
            }) as Record<string, unknown>

            expect(out.salt).toBe('[REDACTED]')
            expect(out.credentials).toEqual({ backupSalt: '[REDACTED]' })
            expect(out.destination).toBe('device')
        })

        test('keeps keyPairId and publicKey diagnostics unredacted', () => {
            const out = redactSensitiveContext({
                keyPairId: 'kp-1',
                publicKey: 'BASE64PUBKEY',
            })
            expect(out).toEqual({
                keyPairId: 'kp-1',
                publicKey: 'BASE64PUBKEY',
            })
        })

        test('redacts sensitive keys in nested objects', () => {
            const out = redactSensitiveContext({
                payload: {
                    mnemonic: 'a b c',
                    type: 'RECOVER_ADDRESS',
                },
            }) as { payload: { mnemonic: string; type: string } }
            expect(out.payload.mnemonic).toBe('[REDACTED]')
            expect(out.payload.type).toBe('RECOVER_ADDRESS')
        })

        test('redacts WalletConnect transaction blobs (txn) but keeps signer addresses', () => {
            const out = redactSensitiveContext({
                payload: {
                    params: [{ txn: 'AAIDAAEAAQAABQ==', signers: ['ADDR1'] }],
                },
            }) as {
                payload: { params: Array<{ txn: string; signers: string[] }> }
            }
            expect(out.payload.params[0].txn).toBe('[REDACTED]')
            expect(out.payload.params[0].signers).toEqual(['ADDR1'])
        })

        test('only the exact `txn` key is redacted — txnGroup/txns/txnBytes are preserved', () => {
            const out = redactSensitiveContext({
                txn: 'AAIDAAEAAQAABQ==',
                txnGroup: 'group-id-1',
                txns: ['t1', 't2'],
                txnBytes: 1234,
            }) as {
                txn: string
                txnGroup: string
                txns: string[]
                txnBytes: number
            }
            expect(out.txn).toBe('[REDACTED]')
            expect(out.txnGroup).toBe('group-id-1')
            expect(out.txns).toEqual(['t1', 't2'])
            expect(out.txnBytes).toBe(1234)
        })

        test('redacts other raw transaction-payload keys (stxn, signed/raw/unsigned txn) but keeps diagnostic txn* fields', () => {
            const out = redactSensitiveContext({
                stxn: 'gqNzaWfEQ==',
                signedTxns: ['blob1', 'blob2'],
                rawTxns: ['raw1'],
                unsignedTxn: 'unsigned-blob',
                // diagnostic siblings must survive
                txnGroup: 'group-id-1',
                txns: ['t1', 't2'],
                txnBytes: 1234,
            }) as Record<string, unknown>

            expect(out.stxn).toBe('[REDACTED]')
            expect(out.signedTxns).toBe('[REDACTED]')
            expect(out.rawTxns).toBe('[REDACTED]')
            expect(out.unsignedTxn).toBe('[REDACTED]')
            expect(out.txnGroup).toBe('group-id-1')
            expect(out.txns).toEqual(['t1', 't2'])
            expect(out.txnBytes).toBe(1234)
        })

        test('redacts algo_signData message (data) and auth challenge but keeps the signer', () => {
            const out = redactSensitiveContext({
                payload: {
                    params: [
                        {
                            data: 'eyJ0ZXN0IjoxfQ==',
                            authenticatorData: 'AAAA',
                            signer: 'ADDR1',
                        },
                    ],
                },
            }) as {
                payload: {
                    params: Array<{
                        data: string
                        authenticatorData: string
                        signer: string
                    }>
                }
            }
            const item = out.payload.params[0]
            expect(item.data).toBe('[REDACTED]')
            expect(item.authenticatorData).toBe('[REDACTED]')
            expect(item.signer).toBe('ADDR1')
        })

        test('preserves a plain `data` field when there is no authenticatorData sibling', () => {
            const out = redactSensitiveContext({
                data: { items: [1, 2, 3] },
                count: 3,
            }) as { data: { items: number[] }; count: number }
            expect(out.data).toEqual({ items: [1, 2, 3] })
            expect(out.count).toBe(3)
        })

        test('redacts a stringified `txn` field but preserves `txnGroup` in JSON strings', () => {
            const out = redactSensitiveContext({
                raw: '{"txn":"AAID","txnGroup":"g1"}',
            }) as { raw: string }
            expect(out.raw).toContain('"txn":"[REDACTED]"')
            expect(out.raw).toContain('"txnGroup":"g1"')
        })

        test('redacts URL strings in non-sensitive keys', () => {
            const out = redactSensitiveContext({
                url: 'perawallet://app/recover-address/?mnemonic=word1+word2',
            })
            expect(out.url).toBe(
                'perawallet://app/recover-address/?mnemonic=[REDACTED]',
            )
        })

        test('preserves Error instances verbatim', () => {
            const err = new TypeError('boom')
            const out = redactSensitiveContext({ error: err })
            expect(out.error).toBe(err)
        })

        test('truncates objects deeper than the recursion limit', () => {
            // 12 levels deep — beyond MAX_REDACT_DEPTH (8)
            let nested: Record<string, unknown> = { leaf: 'value' }
            for (let i = 0; i < 12; i++) nested = { wrap: nested }

            const out = redactSensitiveContext({ root: nested }) as Record<
                string,
                unknown
            >
            // Walk down — at some point we hit the truncation marker.
            const json = JSON.stringify(out)
            expect(json).toContain('[…]')
        })

        test('handles circular references without throwing', () => {
            const a: Record<string, unknown> = {}
            a.self = a
            expect(() => redactSensitiveContext({ a })).not.toThrow()
        })

        test('redacts encryptionKey (Pera Web QR cipher key)', () => {
            const out = redactSensitiveContext({
                parsedData: {
                    type: 'PERA_WEB_IMPORT',
                    backupId: 'abc',
                    encryptionKey: new Uint8Array(32).fill(7),
                },
            }) as {
                parsedData: {
                    type: string
                    backupId: string
                    encryptionKey: string
                }
            }
            expect(out.parsedData.encryptionKey).toBe('[REDACTED]')
            expect(out.parsedData.backupId).toBe('abc')
            expect(out.parsedData.type).toBe('PERA_WEB_IMPORT')
        })
    })
})
