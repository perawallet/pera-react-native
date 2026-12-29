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

import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { logger } from '@perawallet/wallet-core-shared'
import { usePeraWebviewInterface } from '../usePeraWebviewInterface'
import {
    PERA_WEBVIEW_BRIDGE_METHODS,
    type PeraWebviewBridgeMethod,
} from '../bridge-methods'
import { useDataSigningHandler } from '../bridge/useDataSigningHandler'
import { useDeviceIdHandler } from '../bridge/useDeviceIdHandler'
import { useTransactionSigningHandler } from '../bridge/useTransactionSigningHandler'
import { useWalletConnectHandler } from '../bridge/useWalletConnectHandler'
import type { WebviewMessageSecurity } from '../handlers'
import {
    bridgeMessage,
    createMockWebview,
    injectedScript,
    languageMockValue,
    runInPage,
} from '../bridge/__tests__/fixtures'

const { logEvent } = vi.hoisted(() => ({ logEvent: vi.fn() }))
vi.mock('@perawallet/wallet-extension-provider', async importOriginal => ({
    ...(await importOriginal<object>()),
    getProvider: () => ({ analytics: { logEvent } }),
}))

vi.mock('react-native-webview', () => ({ default: {} }))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => languageMockValue(),
}))

// One stub per bridge method; each handler's behaviour has its own spec under
// bridge/__tests__, so this file covers only dispatch and the trust gate.
const { handlers } = vi.hoisted(() => ({
    handlers: {} as Record<string, Mock>,
}))
const stub = (method: string): Mock => {
    handlers[method] ??= vi.fn()
    return handlers[method]
}

vi.mock('../bridge/usePushWebViewHandler', () => ({
    usePushWebViewHandler: () => stub('pushWebView'),
}))
vi.mock('../bridge/useExternalUriHandlers', () => ({
    useExternalUriHandlers: () => ({
        openSystemBrowser: stub('openSystemBrowser'),
        canOpenURI: stub('canOpenURI'),
        openNativeURI: stub('openNativeURI'),
    }),
}))
vi.mock('../bridge/useNotifyUserHandler', () => ({
    useNotifyUserHandler: () => stub('notifyUser'),
}))
vi.mock('../bridge/useGetAddressesHandler', () => ({
    useGetAddressesHandler: () => stub('getAddresses'),
}))
vi.mock('../bridge/useSettingsHandlers', () => ({
    useSettingsHandlers: () => ({
        getSettings: stub('getSettings'),
        getPublicSettings: stub('getPublicSettings'),
    }),
}))
vi.mock('../bridge/useDeviceIdHandler', () => ({
    useDeviceIdHandler: vi.fn(() => stub('getDeviceId')),
}))
vi.mock('../bridge/useHostNavigationHandlers', () => ({
    useHostNavigationHandlers: () => ({
        onBackPressed: stub('onBackPressed'),
        closeWebView: stub('closeWebView'),
    }),
}))
vi.mock('../bridge/useTransactionSigningHandler', () => ({
    useTransactionSigningHandler: vi.fn(() =>
        stub('requestTransactionSigning'),
    ),
}))
vi.mock('../bridge/useDataSigningHandler', () => ({
    useDataSigningHandler: vi.fn(() => stub('requestDataSigning')),
}))
vi.mock('../bridge/useWalletConnectHandler', () => ({
    useWalletConnectHandler: vi.fn(() => stub('walletConnect')),
}))

const TRUSTED_URL = 'https://discover-mobile.perawallet.app/'
const EVIL_URL = 'https://evil.com/'
const TRUSTED_ORIGIN = new URL(TRUSTED_URL).origin
const EVIL_ORIGIN = new URL(EVIL_URL).origin

// The trust posture of the whole bridge, stated once; it must match the
// `requireSecure` column of docs/WEBVIEW_ARCHITECTURE.md.
const OPEN_METHODS: PeraWebviewBridgeMethod[] = [
    'getPublicSettings',
    'onBackPressed',
    'closeWebView',
    'walletConnect',
]
// `logAnalyticsEvent` is answered in place and reaches no handler.
const HANDLED_METHODS = PERA_WEBVIEW_BRIDGE_METHODS.filter(
    method => method !== 'logAnalyticsEvent',
)
const GUARDED_METHODS = HANDLED_METHODS.filter(
    method => !OPEN_METHODS.includes(method),
)

describe('usePeraWebviewInterface', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    const render = (securedConnection: boolean, sourceUrl: string | null) => {
        const webview = createMockWebview()
        const { result } = renderHook(() =>
            usePeraWebviewInterface(webview, securedConnection),
        )
        const handleMessage = (
            message: Parameters<typeof result.current.handleMessage>[0],
            security: WebviewMessageSecurity = { securedConnection, sourceUrl },
        ) => result.current.handleMessage(message, security)
        return { webview, handleMessage }
    }

    it('wires the mount-level context into the handlers that need it', () => {
        const { webview } = render(true, TRUSTED_URL)

        expect(useDeviceIdHandler).toHaveBeenCalledWith(webview, true)
        expect(useTransactionSigningHandler).toHaveBeenCalledWith(webview)
        expect(useDataSigningHandler).toHaveBeenCalledWith(webview)
        expect(useWalletConnectHandler).toHaveBeenCalledWith(webview)
    })

    it.each(HANDLED_METHODS)(
        'routes a trusted %s message to its handler with its security',
        method => {
            const { handleMessage } = render(true, TRUSTED_URL)
            const message = bridgeMessage('1', method, { a: 1 })

            act(() => handleMessage(message))

            expect(handlers[method]).toHaveBeenCalledWith(message, {
                securedConnection: true,
                sourceUrl: TRUSTED_URL,
            })
            const others = HANDLED_METHODS.filter(other => other !== method)
            for (const other of others) {
                expect(handlers[other]).not.toHaveBeenCalled()
            }
        },
    )

    it('accepts logAnalyticsEvent and sends nothing', () => {
        const { webview, handleMessage } = render(true, TRUSTED_URL)

        act(() =>
            handleMessage(
                bridgeMessage('1', 'logAnalyticsEvent', {
                    name: 'any_event',
                    payload: { address: 'ADDR' },
                }),
            ),
        )

        expect(logEvent).not.toHaveBeenCalled()
        expect(webview.injectJavaScript).not.toHaveBeenCalled()
    })

    it.each(GUARDED_METHODS)(
        'answers %s from an untrusted origin with Unauthorized, never reaching the handler',
        method => {
            const { webview, handleMessage } = render(false, EVIL_URL)

            act(() => handleMessage(bridgeMessage('u-1', method)))

            expect(handlers[method]).not.toHaveBeenCalled()
            const sent = injectedScript(webview)
            expect(sent).toContain('"id":"u-1"')
            expect(sent).toContain(
                '"error":{"code":-32001,"message":"Operation not permitted from this origin"}',
            )
        },
    )

    // openNativeURI hands any parseable link to the dispatcher without the
    // navigation guard's per-type policy, so this gate is what keeps a page
    // from prefilling a send with an ethereum: or algorand:// link.
    it('keeps an ethereum: payment link sent through openNativeURI from an untrusted origin away from the handler', () => {
        const { webview, handleMessage } = render(true, TRUSTED_URL)

        act(() =>
            handleMessage(
                bridgeMessage('eth-1', 'openNativeURI', {
                    uri: 'ethereum:0x70997970C51812dc3A010C7d01b50e0d17dc79C8@1?value=1',
                }),
                { securedConnection: false, sourceUrl: EVIL_URL },
            ),
        )

        expect(handlers.openNativeURI).not.toHaveBeenCalled()
        expect(injectedScript(webview)).toContain('"code":-32001')
    })

    it.each(OPEN_METHODS)(
        'lets %s through from an untrusted origin',
        method => {
            const { webview, handleMessage } = render(false, EVIL_URL)

            act(() => handleMessage(bridgeMessage('o-1', method)))

            expect(handlers[method]).toHaveBeenCalledTimes(1)
            expect(webview.injectJavaScript).not.toHaveBeenCalled()
        },
    )

    it('dispatches every message of a batch in order', () => {
        const { handleMessage } = render(true, TRUSTED_URL)
        const order: string[] = []
        handlers.getSettings.mockImplementation(() => order.push('settings'))
        handlers.getAddresses.mockImplementation(() => order.push('addresses'))

        act(() =>
            handleMessage([
                bridgeMessage('b-1', 'getSettings'),
                bridgeMessage('b-2', 'getAddresses'),
            ]),
        )

        expect(order).toEqual(['settings', 'addresses'])
    })

    describe('a handler that throws', () => {
        const ADDRESS =
            'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

        it('answers that message with InternalError and reports the throw', () => {
            const logError = vi.spyOn(logger, 'error')
            const error = new Error(`no adapter for ${ADDRESS}`)
            const { webview, handleMessage } = render(true, TRUSTED_URL)
            handlers.getAddresses.mockImplementationOnce(() => {
                throw error
            })

            expect(() =>
                act(() => handleMessage(bridgeMessage('t-1', 'getAddresses'))),
            ).not.toThrow()

            const sent = injectedScript(webview)
            expect(runInPage(sent, TRUSTED_ORIGIN)).toEqual([
                {
                    id: 't-1',
                    jsonrpc: '2.0',
                    error: { code: -32_603, message: 'Internal error' },
                },
            ])
            expect(runInPage(sent, EVIL_ORIGIN)).toEqual([])
            expect(sent).not.toContain(ADDRESS)
            expect(logError).toHaveBeenCalledWith(
                'WebView bridge handler threw',
                { method: 'getAddresses', error },
            )
            logError.mockRestore()
        })

        it('still dispatches the rest of the batch', () => {
            const { handleMessage } = render(true, TRUSTED_URL)
            handlers.getAddresses.mockImplementationOnce(() => {
                throw new Error('boom')
            })

            act(() =>
                handleMessage([
                    bridgeMessage('t-2', 'getAddresses'),
                    bridgeMessage('t-3', 'getSettings'),
                ]),
            )

            expect(handlers.getSettings).toHaveBeenCalledTimes(1)
        })

        it('answers a non-Error throw from an open method the same way', () => {
            const { webview, handleMessage } = render(false, EVIL_URL)
            handlers.getPublicSettings.mockImplementationOnce(() => {
                throw 'x'
            })

            act(() => handleMessage(bridgeMessage('t-4', 'getPublicSettings')))

            expect(injectedScript(webview)).toContain(
                '"error":{"code":-32603,"message":"Internal error"}',
            )
        })

        it('leaves an untrusted call to a guarded method with Unauthorized alone', () => {
            const { webview, handleMessage } = render(false, EVIL_URL)

            act(() => handleMessage(bridgeMessage('t-5', 'getAddresses')))

            expect(handlers.getAddresses).not.toHaveBeenCalled()
            const sent = injectedScript(webview)
            expect(sent).toContain('"code":-32001')
            expect(sent).not.toContain('-32603')
        })
    })

    describe('per-message origin trust', () => {
        it('evaluates a message racing a navigation against the post-navigation origin, not the stale hook state', () => {
            const { webview, handleMessage } = render(true, TRUSTED_URL)

            act(() =>
                handleMessage(bridgeMessage('race-1', 'getAddresses'), {
                    securedConnection: false,
                    sourceUrl: EVIL_URL,
                }),
            )

            expect(handlers.getAddresses).not.toHaveBeenCalled()
            expect(injectedScript(webview)).toContain('"code":-32001')
        })

        it('trusts a message from the trusted origin even while hook state still says untrusted', () => {
            const { handleMessage } = render(false, EVIL_URL)
            const security = {
                securedConnection: true,
                sourceUrl: TRUSTED_URL,
            }
            const message = bridgeMessage('race-2', 'getAddresses')

            act(() => handleMessage(message, security))

            expect(handlers.getAddresses).toHaveBeenCalledWith(
                message,
                security,
            )
        })
    })

    describe('unknown method handling', () => {
        it('answers MethodNotFound', () => {
            const { webview, handleMessage } = render(true, TRUSTED_URL)

            act(() =>
                handleMessage(
                    bridgeMessage('27', 'handleTokenDetailActionButtonClick'),
                ),
            )

            const sent = injectedScript(webview)
            expect(runInPage(sent, TRUSTED_ORIGIN)).toEqual([
                {
                    id: '27',
                    jsonrpc: '2.0',
                    error: {
                        code: -32_601,
                        message: 'errors.webview.invalid_method',
                    },
                },
            ])
            expect(runInPage(sent, EVIL_ORIGIN)).toEqual([])
        })

        it('warns loudly in dev builds for an unknown method', () => {
            ;(globalThis as { __DEV__?: boolean }).__DEV__ = true
            const warnSpy = vi
                .spyOn(console, 'warn')
                .mockImplementation(() => {})
            try {
                const { handleMessage } = render(true, null)

                act(() =>
                    handleMessage(bridgeMessage('28', 'pushTokenDetailScreen')),
                )

                expect(warnSpy).toHaveBeenCalledWith(
                    expect.stringContaining('pushTokenDetailScreen'),
                )
            } finally {
                warnSpy.mockRestore()
                ;(globalThis as { __DEV__?: boolean }).__DEV__ = false
            }
        })

        it('does not warn on the console in non-dev builds', () => {
            const warnSpy = vi
                .spyOn(console, 'warn')
                .mockImplementation(() => {})
            try {
                const { handleMessage } = render(true, null)

                act(() =>
                    handleMessage(bridgeMessage('29', 'pushTokenDetailScreen')),
                )

                expect(warnSpy).not.toHaveBeenCalled()
            } finally {
                warnSpy.mockRestore()
            }
        })
    })
})
