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

// @vitest-environment node

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Linking } from 'react-native'
import { dappRequestChainAdapters } from '@perawallet/wallet-core-connections/dappRequest'
import type WebView from 'react-native-webview'
import {
    BROWSER_FAVORITE_ACTION,
    checkAskingPage,
    generateBridgeToken,
    hasValidBridgeToken,
    isSafeBrowserUrl,
    isSafeRelativePath,
    isTrustedWebviewOrigin,
    JsonRpcErrorCode,
    openExplorerUrl,
    openValidatedBrowserUrl,
    requireSecure,
    sanitizeErrorForWebview,
    sendActionToWebview,
    sendAnswerToWebview,
    sendErrorToWebview,
    sendMessageToWebview,
    sendNotificationToWebview,
    toValidatedBrowserUrl,
    toValidatedNativeUri,
    type WebviewRecipient,
} from '../handlers'
import { runInPage } from '../bridge/__tests__/fixtures'
import {
    REPLY_RECEIPT_GRACE_MS,
    REPLY_RECEIPT_TIMEOUT_MS,
    claimReplyReceipt,
} from '../../utils/replyReceipts'

const mockLogger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() }
// Stands in for the real network store, which needs the shared store registry this spec mocks away.
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    getSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-shared', async () => ({
    get logger() {
        return mockLogger
    },
    AppError: class AppError extends Error {},
    bytesToHex: (bytes: Uint8Array) =>
        Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''),
    originOf: (
        await vi.importActual<typeof import('@perawallet/wallet-core-shared')>(
            '@perawallet/wallet-core-shared',
        )
    ).originOf,
}))

const ASKER_ORIGIN = 'https://asker.example'
const asker = { sourceUrl: `${ASKER_ORIGIN}/swap?session=s3cret` }
const SECRET = 'signed-bytes'
const PAGE_ID = 'page-chosen-id'

vi.mock('react-native-webview', () => ({ default: {} }))

describe('sendNotificationToWebview', () => {
    const mockInjectJavaScript = vi.fn()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockWebview = { injectJavaScript: mockInjectJavaScript } as any

    it('injects a JSON-RPC notification without an id field', () => {
        sendNotificationToWebview(
            'onHostContextChanged',
            { contexts: ['settings'] },
            mockWebview,
            asker,
        )

        expect(mockInjectJavaScript).toHaveBeenCalledTimes(1)
        const injected = mockInjectJavaScript.mock.calls[0][0] as string
        const [parsed] = runInPage(injected, ASKER_ORIGIN)

        expect(parsed).toEqual({
            jsonrpc: '2.0',
            method: 'onHostContextChanged',
            params: { contexts: ['settings'] },
        })
        expect(parsed).not.toHaveProperty('id')
    })

    it('passes the method and params through correctly', () => {
        sendNotificationToWebview(
            'someEvent',
            { foo: 'bar', count: 42 },
            mockWebview,
            asker,
        )

        const injected = mockInjectJavaScript.mock.calls.at(-1)?.[0] as string
        const [parsed] = runInPage(injected, ASKER_ORIGIN) as [
            { method: string; params: unknown },
        ]

        expect(parsed.method).toBe('someEvent')
        expect(parsed.params).toEqual({ foo: 'bar', count: 42 })
    })

    it('does not throw when webview is null', () => {
        expect(() =>
            sendNotificationToWebview(
                'onHostContextChanged',
                { contexts: [] },
                null,
                asker,
            ),
        ).not.toThrow()
    })
})

describe('sendMessageToWebview', () => {
    const mockInjectJavaScript = vi.fn()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockWebview = { injectJavaScript: mockInjectJavaScript } as any

    it('encodes quotes, a closing script tag and newlines so the page receives the identical payload', () => {
        const payload = {
            text: `say "hi" and 'bye'\n</script><script>alert(1)</script>`,
        }

        sendMessageToWebview('1', payload, mockWebview, asker)

        const injected = mockInjectJavaScript.mock.calls[0][0] as string
        expect(injected).not.toContain('</script>')
        expect(injected).not.toMatch(/\n/)
        const [parsed] = runInPage(injected, ASKER_ORIGIN)
        expect(parsed).toEqual({ id: '1', jsonrpc: '2.0', result: payload })
    })
})

/** A page on `origin`, noting in order everything a script hands it or native. */
const pageOn = (origin: string, { throwsOnReply = false } = {}) => {
    const events: [string, unknown][] = []
    const run = (script: string) =>
        new Function('window', 'location', script)(
            {
                postMessage: (message: unknown) => {
                    events.push(['page', message])
                    if (throwsOnReply) throw new Error('page handler broke')
                },
                ReactNativeWebView: {
                    postMessage: (message: string) =>
                        events.push(['native', JSON.parse(message)]),
                },
            },
            { origin },
        )
    return { events, run }
}

const injectingWebview = () => {
    const injectJavaScript = vi.fn()
    return {
        webview: { injectJavaScript } as unknown as WebView,
        injectJavaScript,
        script: () => String(injectJavaScript.mock.calls[0][0]),
    }
}

const WAIT_MS = REPLY_RECEIPT_TIMEOUT_MS + REPLY_RECEIPT_GRACE_MS

describe('answers that need a receipt', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(async () => {
        await vi.runAllTimersAsync()
        vi.useRealTimers()
    })

    const receipt = {
        peraReceipt: expect.stringMatching(/^[0-9a-f]{32}$/),
    }
    const reply = { id: PAGE_ID, jsonrpc: '2.0', result: SECRET }

    it('hands the asker the reply, then posts the receipt, which counts as delivered', async () => {
        const { webview, script } = injectingWebview()
        const page = pageOn(ASKER_ORIGIN)

        const delivered = sendAnswerToWebview(PAGE_ID, SECRET, webview, asker)
        page.run(script())
        claimReplyReceipt(page.events[1]?.[1])

        expect(page.events).toEqual([
            ['page', reply],
            ['native', receipt],
        ])
        await expect(delivered).resolves.toBe(true)
    })

    it('posts the receipt when the page’s own handler throws', () => {
        const { webview, script } = injectingWebview()
        const page = pageOn(ASKER_ORIGIN, { throwsOnReply: true })

        void sendAnswerToWebview(PAGE_ID, SECRET, webview, asker)

        expect(() => page.run(script())).toThrow('page handler broke')
        expect(page.events.map(([to]) => to)).toEqual(['page', 'native'])
    })

    it('hands another origin neither, and counts as undelivered after the wait', async () => {
        const { webview, script } = injectingWebview()
        const page = pageOn('https://other.example')

        const delivered = sendAnswerToWebview(PAGE_ID, SECRET, webview, asker)
        page.run(script())
        await vi.advanceTimersByTimeAsync(WAIT_MS)

        expect(page.events).toEqual([])
        await expect(delivered).resolves.toBe(false)
    })

    it('is undelivered at once when the app knows the page has left', async () => {
        const { webview, injectJavaScript } = injectingWebview()
        const left = { ...asker, hasPageLeft: () => true }

        await expect(
            sendAnswerToWebview(PAGE_ID, SECRET, webview, left),
        ).resolves.toBe(false)
        await expect(checkAskingPage(webview, left)).resolves.toBe(false)
        expect(injectJavaScript).not.toHaveBeenCalled()
    })

    it('is undelivered at once without a webview', async () => {
        await expect(
            sendAnswerToWebview(PAGE_ID, SECRET, null, asker),
        ).resolves.toBe(false)
        await expect(checkAskingPage(null, asker)).resolves.toBe(false)
    })

    it('rejects when the script cannot be injected', async () => {
        const webview = {
            injectJavaScript: () => {
                throw new Error('gone')
            },
        } as unknown as WebView

        await expect(
            sendAnswerToWebview(PAGE_ID, SECRET, webview, asker),
        ).rejects.toThrow('gone')
    })

    it('asks after the page with a receipt alone, on the asking origin only', async () => {
        const { webview, script } = injectingWebview()
        const page = pageOn(ASKER_ORIGIN)
        const other = pageOn('https://other.example')

        const isThere = checkAskingPage(webview, asker)
        page.run(script())
        other.run(script())
        claimReplyReceipt(page.events[0]?.[1])

        expect(page.events).toEqual([['native', receipt]])
        expect(other.events).toEqual([])
        await expect(isThere).resolves.toBe(true)
    })

    it('posts no receipt for a reply that needs none', () => {
        const { webview, script } = injectingWebview()
        const page = pageOn(ASKER_ORIGIN)

        sendMessageToWebview(PAGE_ID, SECRET, webview, asker)
        page.run(script())

        expect(page.events).toEqual([['page', reply]])
    })
})

describe('sendActionToWebview', () => {
    const mockInjectJavaScript = vi.fn()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockWebview = { injectJavaScript: mockInjectJavaScript } as any

    beforeEach(() => {
        mockInjectJavaScript.mockClear()
    })

    it('posts event.data as a JSON string of { action, payload }', () => {
        const payload = {
            name: 'Tinyman',
            url: 'https://tinyman.org',
            logo: null,
        }

        sendActionToWebview(
            BROWSER_FAVORITE_ACTION,
            payload,
            mockWebview,
            asker,
        )

        const injected = mockInjectJavaScript.mock.calls[0][0] as string
        // The web app JSON.parses event.data, so what the page receives must
        // itself be a JSON string.
        const [eventData] = runInPage(injected, ASKER_ORIGIN)
        expect(typeof eventData).toBe('string')
        expect(JSON.parse(eventData as string)).toEqual({
            action: 'handleBrowserFavoriteButtonClick',
            payload,
        })
    })

    it('does not throw when webview is null', () => {
        expect(() =>
            sendActionToWebview(BROWSER_FAVORITE_ACTION, {}, null, asker),
        ).not.toThrow()
    })
})

describe.each<
    [string, string, (webview: WebView, recipient: WebviewRecipient) => void]
>([
    [
        'sendMessageToWebview',
        'response',
        (webview, recipient) =>
            sendMessageToWebview(PAGE_ID, SECRET, webview, recipient),
    ],
    [
        'sendErrorToWebview',
        'error',
        (webview, recipient) =>
            sendErrorToWebview(
                PAGE_ID,
                JsonRpcErrorCode.InternalError,
                SECRET,
                webview,
                recipient,
            ),
    ],
    [
        'sendActionToWebview',
        BROWSER_FAVORITE_ACTION,
        (webview, recipient) =>
            sendActionToWebview(
                BROWSER_FAVORITE_ACTION,
                SECRET,
                webview,
                recipient,
            ),
    ],
    [
        'sendNotificationToWebview',
        'onHostContextChanged',
        (webview, recipient) =>
            sendNotificationToWebview(
                'onHostContextChanged',
                SECRET,
                webview,
                recipient,
            ),
    ],
])('%s recipient', (_name, label, send) => {
    const sent = (recipient: WebviewRecipient): string[] => {
        const inject = vi.fn()
        send({ injectJavaScript: inject } as unknown as WebView, recipient)
        return inject.mock.calls.map(call => String(call[0]))
    }

    beforeEach(() => {
        vi.clearAllMocks()
    })

    it.each([asker.sourceUrl, `${ASKER_ORIGIN}:443/elsewhere`])(
        'posts once on the asking origin when asked from %s',
        sourceUrl => {
            const [script] = sent({ sourceUrl })

            expect(runInPage(script, ASKER_ORIGIN)).toHaveLength(1)
        },
    )

    // The page can change between the app's check and the script running.
    it.each([
        'https://other.example',
        'https://sub.asker.example',
        'http://asker.example',
        'https://asker.example:8443',
        'null',
    ])('posts nothing when the script runs on %s', origin => {
        const [script] = sent(asker)

        expect(runInPage(script, origin)).toEqual([])
    })

    it('injects nothing once the app knows the page has left', () => {
        expect(sent({ ...asker, hasPageLeft: () => true })).toEqual([])
    })

    it.each(['about:blank', 'data:text/html,x', 'null', 'not a url', '', null])(
        'injects nothing for the asker %s',
        sourceUrl => {
            expect(sent({ sourceUrl })).toEqual([])
        },
    )

    it('logs a drop with the label and the asking origin only', () => {
        sent({ ...asker, hasPageLeft: () => true })

        expect(mockLogger.warn).toHaveBeenCalledExactlyOnceWith(
            'Dropped a WebView message for a page that is gone',
            { label, askerOrigin: ASKER_ORIGIN },
        )
    })

    it('keeps the payload, id and asking URL out of the debug lines', () => {
        sent(asker)

        const logged = JSON.stringify(mockLogger.debug.mock.calls)
        expect(mockLogger.debug).toHaveBeenCalled()
        expect(logged).not.toContain(SECRET)
        expect(logged).not.toContain('s3cret')
        expect(logged).not.toContain(PAGE_ID)
    })
})

describe('injected origin encoding', () => {
    const sendTo = (sourceUrl: string): string => {
        const inject = vi.fn()
        sendMessageToWebview(
            '1',
            'payload',
            { injectJavaScript: inject } as unknown as WebView,
            { sourceUrl },
        )
        return String(inject.mock.calls[0][0])
    }

    // A host may hold quotes, so the origin is a value the page chooses.
    it('keeps an origin with quotes from breaking out of the script', () => {
        const sourceUrl = 'https://x");window.postMessage("pwned");("/'
        const script = sendTo(sourceUrl)

        expect(runInPage(script, ASKER_ORIGIN)).toEqual([])
        expect(runInPage(script, new URL(sourceUrl).origin)).toEqual([
            { id: '1', jsonrpc: '2.0', result: 'payload' },
        ])
    })

    it('keeps a closing script tag in the asking URL out of the source', () => {
        expect(
            sendTo(`${ASKER_ORIGIN}/</script><script>alert(1)`),
        ).not.toContain('</script>')
    })
})

describe('sanitizeErrorForWebview', () => {
    const protocolError = (): Error => {
        const error = new Error('Echoed ARC-0001 reason')
        error.name = 'Arc0001Error'
        return error
    }

    beforeEach(() => {
        dappRequestChainAdapters.reset()
    })

    it("relays an error the legacy chain's dApp adapter names", () => {
        dappRequestChainAdapters.register({
            chainId: 'algorand',
            accountTypeOf: () => 'Fixture',
            relayableErrorNames: ['Arc0001Error'],
            parseSigningParams: () => ({ ok: true, payload: [] }),
            resolveReportedNetwork: scope => scope.networkId,
            emptySignaturesFor: () => ({}),
            walletConnect: {
                namespace: 'algorand',
                caip2ChainIdFor: () => null,
                networkForCaip2ChainId: () => null,
                toWireResult: () => null,
            },
            validateTransactionPayload: () => ({ ok: true, group: [] }),
            useEnqueueTransactionSigning: () => async () => null,
        })

        expect(sanitizeErrorForWebview(protocolError())).toBe(
            'Echoed ARC-0001 reason',
        )
    })

    it('withholds the message when no adapter is registered', () => {
        expect(sanitizeErrorForWebview(protocolError())).not.toBe(
            'Echoed ARC-0001 reason',
        )
    })
})

describe('requireSecure', () => {
    const mockInjectJavaScript = vi.fn()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockWebview = { injectJavaScript: mockInjectJavaScript } as any

    beforeEach(() => {
        mockInjectJavaScript.mockClear()
        mockLogger.warn.mockClear()
    })

    const context = {
        operation: 'getSettings',
        messageId: 'msg-1',
        sourceUrl: 'https://evil.com/',
        webview: mockWebview,
    }

    it('invokes handler when securedConnection is true', () => {
        const handler = vi.fn()

        requireSecure(true, context, handler)

        expect(handler).toHaveBeenCalledTimes(1)
        expect(mockInjectJavaScript).not.toHaveBeenCalled()
        expect(mockLogger.warn).not.toHaveBeenCalled()
    })

    it('blocks and sends Unauthorized error when securedConnection is false', () => {
        const handler = vi.fn()

        requireSecure(false, context, handler)

        expect(handler).not.toHaveBeenCalled()
        expect(mockInjectJavaScript).toHaveBeenCalledTimes(1)
        const injected = mockInjectJavaScript.mock.calls[0][0] as string
        const [parsed] = runInPage(injected, 'https://evil.com')
        expect(parsed).toEqual({
            id: 'msg-1',
            jsonrpc: '2.0',
            error: {
                code: JsonRpcErrorCode.Unauthorized,
                message: 'Operation not permitted from this origin',
            },
        })
    })

    it('logs the blocked request with operation and source origin', () => {
        requireSecure(false, context, vi.fn())

        expect(mockLogger.warn).toHaveBeenCalledTimes(1)
        expect(mockLogger.warn).toHaveBeenCalledWith(
            'Blocked WebView bridge call from untrusted origin',
            {
                operation: 'getSettings',
                sourceOrigin: 'https://evil.com',
                messageId: 'msg-1',
            },
        )
    })
})

describe('isTrustedWebviewOrigin', () => {
    const trusted = [
        'https://onramp-mobile-staging.perawallet.app/',
        'https://discover-mobile-staging.perawallet.app/',
        'https://staking-mobile-staging.perawallet.app/',
    ]

    it('accepts an exact origin match with a deep path and query', () => {
        expect(
            isTrustedWebviewOrigin(
                'https://discover-mobile-staging.perawallet.app/deep/path?q=1',
                trusted,
            ),
        ).toBe(true)
    })

    it('rejects a prefix-attack subdomain', () => {
        expect(
            isTrustedWebviewOrigin(
                'https://discover-mobile-staging.perawallet.app.evil.com/',
                trusted,
            ),
        ).toBe(false)
    })

    it('rejects a scheme downgrade', () => {
        expect(
            isTrustedWebviewOrigin(
                'http://discover-mobile-staging.perawallet.app/',
                trusted,
            ),
        ).toBe(false)
    })

    it('rejects a port mismatch', () => {
        expect(
            isTrustedWebviewOrigin(
                'https://discover-mobile-staging.perawallet.app:8080/',
                trusted,
            ),
        ).toBe(false)
    })

    it('returns false for a malformed URL without throwing', () => {
        expect(isTrustedWebviewOrigin('not a url', trusted)).toBe(false)
    })

    it('returns false for an empty trusted list', () => {
        expect(
            isTrustedWebviewOrigin(
                'https://discover-mobile-staging.perawallet.app/',
                [],
            ),
        ).toBe(false)
    })
})

describe('isSafeBrowserUrl', () => {
    it('accepts any well-formed HTTPS URL', () => {
        expect(isSafeBrowserUrl('https://tinyman.org/')).toBe(true)
        expect(
            isSafeBrowserUrl('https://explorer.perawallet.app/asset/123/'),
        ).toBe(true)
        expect(isSafeBrowserUrl('https://example.com/path?q=1#hash')).toBe(true)
    })

    it('rejects HTTP URLs', () => {
        expect(isSafeBrowserUrl('http://example.com/')).toBe(false)
    })

    it('rejects javascript: URLs', () => {
        expect(isSafeBrowserUrl('javascript:alert(1)')).toBe(false)
    })

    it('rejects data: URLs', () => {
        expect(isSafeBrowserUrl('data:text/html,<script>x</script>')).toBe(
            false,
        )
    })

    it('rejects file: URLs', () => {
        expect(isSafeBrowserUrl('file:///etc/passwd')).toBe(false)
    })

    it('rejects blob: URLs', () => {
        expect(isSafeBrowserUrl('blob:https://example.com/uuid')).toBe(false)
    })

    it('rejects scheme-relative URLs', () => {
        expect(isSafeBrowserUrl('//evil.com/page')).toBe(false)
    })

    it('rejects malformed URLs without throwing', () => {
        expect(isSafeBrowserUrl('not a url')).toBe(false)
        expect(isSafeBrowserUrl('')).toBe(false)
    })
})

describe('toValidatedBrowserUrl', () => {
    it('normalizes a bare domain to https', () => {
        expect(toValidatedBrowserUrl('perawallet.app')).toBe(
            'https://perawallet.app',
        )
        expect(toValidatedBrowserUrl('hay.app/pools?q=1')).toBe(
            'https://hay.app/pools?q=1',
        )
    })

    it('trims surrounding whitespace before normalizing', () => {
        expect(toValidatedBrowserUrl(' perawallet.app ')).toBe(
            'https://perawallet.app',
        )
    })

    it('passes well-formed https URLs through unchanged', () => {
        expect(toValidatedBrowserUrl('https://tinyman.org/')).toBe(
            'https://tinyman.org/',
        )
    })

    it.each([
        ['http URL', 'http://example.com'],
        ['javascript: URL', 'javascript:alert(1)'],
        ['data: URL', 'data:text/html,<script>x</script>'],
        ['file: URL', 'file:///etc/passwd'],
        ['blob: URL', 'blob:https://example.com/uuid'],
        ['scheme-relative URL', '//evil.com/page'],
        ['empty string', ''],
        ['whitespace-only string', '   '],
        ['malformed input', 'not a url'],
        ['URL with userinfo', 'https://perawallet.app@evil.example/'],
        ['bare domain with userinfo', 'perawallet.app@evil.example'],
        [
            'URL with a backslash in the authority',
            'https://evil.example\\@perawallet.app/',
        ],
    ])('returns null for a %s', (_label, input) => {
        expect(toValidatedBrowserUrl(input)).toBeNull()
    })

    it.each([
        'https://medium.com/@pera',
        'https://example.com?mail=a@b.example',
        'https://example.com:8443/#a@b',
    ])('keeps an @ after the authority (%s)', input => {
        expect(toValidatedBrowserUrl(input)).toBe(input)
    })

    it.each([
        ['number', 123],
        ['null', null],
        ['undefined', undefined],
        ['object', { url: 'https://example.com' }],
    ])('returns null for a non-string input (%s)', (_label, input) => {
        expect(toValidatedBrowserUrl(input)).toBeNull()
    })
})

describe('isSafeRelativePath', () => {
    it('accepts simple relative paths', () => {
        expect(isSafeRelativePath('main/markets')).toBe(true)
        expect(isSafeRelativePath('section?filter=x')).toBe(true)
        expect(isSafeRelativePath('some/page#anchor')).toBe(true)
    })

    it('accepts absolute paths anchored at the origin root', () => {
        expect(isSafeRelativePath('/main/markets')).toBe(true)
    })

    it('rejects absolute URLs with an http(s) scheme', () => {
        expect(isSafeRelativePath('https://evil.com/phish')).toBe(false)
        expect(isSafeRelativePath('http://evil.com/')).toBe(false)
    })

    it('rejects protocol-relative URLs', () => {
        expect(isSafeRelativePath('//evil.com/phish')).toBe(false)
    })

    it('rejects javascript: and other opaque schemes', () => {
        expect(isSafeRelativePath('javascript:alert(1)')).toBe(false)
        expect(isSafeRelativePath('data:text/html,<script>x</script>')).toBe(
            false,
        )
        expect(isSafeRelativePath('file:///etc/passwd')).toBe(false)
    })

    it('rejects empty or missing paths', () => {
        expect(isSafeRelativePath('')).toBe(false)
    })
})

describe('generateBridgeToken', () => {
    it('returns a 32-char hex string', () => {
        expect(generateBridgeToken()).toMatch(/^[0-9a-f]{32}$/)
    })

    it('returns a different token on each call', () => {
        expect(generateBridgeToken()).not.toBe(generateBridgeToken())
    })

    it('throws instead of degrading when crypto.getRandomValues is unavailable', () => {
        vi.stubGlobal('crypto', undefined)
        try {
            expect(() => generateBridgeToken()).toThrow(
                'crypto.getRandomValues',
            )
        } finally {
            vi.unstubAllGlobals()
        }
    })
})

describe('hasValidBridgeToken', () => {
    const token = 'abc123'

    it('accepts a single message carrying the matching token', () => {
        expect(
            hasValidBridgeToken({ method: 'getAddresses', token }, token),
        ).toBe(true)
    })

    it('accepts a batch where every message carries the matching token', () => {
        expect(
            hasValidBridgeToken(
                [
                    { id: '1', token },
                    { id: '2', token },
                ],
                token,
            ),
        ).toBe(true)
    })

    it('rejects a message with a missing token', () => {
        expect(hasValidBridgeToken({ method: 'getAddresses' }, token)).toBe(
            false,
        )
    })

    it('rejects a message with a wrong token', () => {
        expect(hasValidBridgeToken({ token: 'forged' }, token)).toBe(false)
    })

    it('rejects a batch if any message lacks the token', () => {
        expect(
            hasValidBridgeToken([{ token }, { token: 'forged' }], token),
        ).toBe(false)
    })

    it('rejects empty arrays and non-objects', () => {
        expect(hasValidBridgeToken([], token)).toBe(false)
        expect(hasValidBridgeToken(null, token)).toBe(false)
        expect(hasValidBridgeToken('string', token)).toBe(false)
    })

    it('rejects everything when the expected token is empty', () => {
        expect(hasValidBridgeToken({ token: '' }, '')).toBe(false)
    })
})

describe('openValidatedBrowserUrl', () => {
    beforeEach(() => {
        vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
    })

    it('opens the normalized absolute https URL', () => {
        expect(openValidatedBrowserUrl('expanded.html?deeplink=x')).toBe(true)
        expect(Linking.openURL).toHaveBeenCalledWith(
            'https://expanded.html?deeplink=x',
        )
    })

    it.each([
        'algorand://ATTACKER?amount=1',
        'http://example.com',
        '//evil.example',
        'javascript:alert(1)',
        42,
    ])('refuses %s', raw => {
        expect(openValidatedBrowserUrl(raw)).toBe(false)
        expect(Linking.openURL).not.toHaveBeenCalled()
    })

    it('swallows a missing OS handler', async () => {
        vi.mocked(Linking.openURL).mockRejectedValueOnce(
            new Error('no handler'),
        )

        expect(openValidatedBrowserUrl('https://perawallet.app')).toBe(true)
        await Promise.resolve()
        expect(mockLogger.warn).toHaveBeenCalledWith(
            'Failed to open external URL',
            expect.objectContaining({ url: 'https://perawallet.app' }),
        )
    })
})

describe('openExplorerUrl', () => {
    beforeEach(() => {
        vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
    })

    it('hands the explorer page to the system browser', () => {
        expect(openExplorerUrl('https://basescan.org/tx/0xabc')).toBe(true)
        expect(Linking.openURL).toHaveBeenCalledWith(
            'https://basescan.org/tx/0xabc',
        )
    })
})

describe('toValidatedNativeUri', () => {
    it.each(['algorand://ADDR?amount=1', 'mailto:a@b.co', 'https://x.app'])(
        'passes through %s',
        uri => {
            expect(toValidatedNativeUri(uri)).toBe(uri)
        },
    )

    it.each([
        'expanded.html?deeplink=algorand://X',
        '/expanded.html',
        '//evil.example',
        'chrome-extension://abc/expanded.html',
        'JavaScript:alert(1)',
        'data:text/html,x',
        '',
        undefined,
    ])('refuses %s', raw => {
        expect(toValidatedNativeUri(raw)).toBeNull()
    })
})
