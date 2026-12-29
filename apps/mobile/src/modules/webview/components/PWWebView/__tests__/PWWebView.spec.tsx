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

import React from 'react'
import { Platform } from 'react-native'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { config } from '@perawallet/wallet-core-config'
import { render, act, screen } from '@test-utils/render'
import { webViewScript } from '../../../utils/webViewScript'
import { PWWebView } from '../PWWebView'

import type { WebViewNativeEvent } from 'react-native-webview/lib/WebViewTypes'

// Narrowed to the fields the handler actually reads, but taken from the real
// event type so the stub can't drift from it.
type CapturedNavState = Pick<WebViewNativeEvent, 'url' | 'loading'>

type CapturedWebViewProps = {
    injectedJavaScript?: string
    injectedJavaScriptBeforeContentLoaded?: string
    onMessage?: (event: { nativeEvent: { data: string; url?: string } }) => void
    onNavigationStateChange?: (navState: CapturedNavState) => void
    onLoadStart?: (event: { nativeEvent: CapturedNavState }) => void
    onLoad?: (event: { nativeEvent: CapturedNavState }) => void
}

type CapturedGuardOptions = {
    isTrustedOrigin?: boolean
    externalNavigation?: { onExternalNavigation: (url: string) => void }
}

const {
    capturedWebViewProps,
    capturedGuardOptions,
    mockPushWebView,
    mockInterfaceHandleMessage,
    mockEip1193,
} = vi.hoisted(() => ({
    capturedWebViewProps: {
        current: undefined as CapturedWebViewProps | undefined,
    },
    capturedGuardOptions: {
        current: undefined as CapturedGuardOptions | undefined,
    },
    mockPushWebView: vi.fn(),
    mockInterfaceHandleMessage: vi.fn(),
    mockEip1193: {
        bridgeToken: '',
        injectedScript: undefined as string | undefined,
        handleMessage: vi.fn(() => false),
    },
}))

vi.mock('react-native-webview', () => ({
    WebView: (props: CapturedWebViewProps) => {
        capturedWebViewProps.current = props
        return React.createElement('div', { 'data-testid': 'webview' })
    },
}))

vi.mock('@modules/webview/hooks', () => ({
    useContextFingerprints: () => ({}),
    usePeraWebviewInterface: () => ({
        handleMessage: mockInterfaceHandleMessage,
    }),
    useWebViewStore: (
        selector: (state: {
            removeWebView: () => void
            pushWebView: typeof mockPushWebView
        }) => unknown,
    ) => selector({ removeWebView: vi.fn(), pushWebView: mockPushWebView }),
}))

vi.mock('../useEip1193Bridge', () => ({
    useEip1193Bridge: (args: { bridgeToken: string }) => {
        mockEip1193.bridgeToken = args.bridgeToken
        return {
            injectedScript: mockEip1193.injectedScript,
            handleMessage: mockEip1193.handleMessage,
            trackNavigation: vi.fn(),
        }
    },
}))

vi.mock('../useWebViewNavigationGuard', () => ({
    useWebViewNavigationGuard: (options: CapturedGuardOptions) => {
        capturedGuardOptions.current = options
        return { onShouldStartLoadWithRequest: () => true }
    },
}))

vi.mock('@hooks/useLanguage')

const renderWebView = () =>
    render(
        <PWWebView
            url='https://good.xyz/landing?q=1'
            enablePeraConnect={false}
            showControls
            showFooterBar={false}
        />,
    )

// react-native-webview reports a start and a finish through the same
// onNavigationStateChange, right after the callback that tells them apart.
const startNavigation = (nativeEvent: CapturedNavState) =>
    act(() => {
        capturedWebViewProps.current?.onLoadStart?.({ nativeEvent })
        capturedWebViewProps.current?.onNavigationStateChange?.(nativeEvent)
    })

const finishNavigation = (nativeEvent: CapturedNavState) =>
    act(() => {
        capturedWebViewProps.current?.onLoad?.({ nativeEvent })
        capturedWebViewProps.current?.onNavigationStateChange?.(nativeEvent)
    })

const originalOS = Platform.OS

afterEach(() => {
    Platform.OS = originalOS
})

// lanekeep-ignore-next-line pera/no-module-component-specs reason: covers the webview bridge's security behaviour, which has no hook to move to
describe('PWWebView title bar host', () => {
    it('shows the opened url host before any navigation event', () => {
        renderWebView()

        expect(screen.getByText('good.xyz')).toBeTruthy()
    })

    it.each(['ios', 'android'] as const)(
        'tracks the live navigated url after a navigation to another origin on %s',
        os => {
            Platform.OS = os
            renderWebView()

            startNavigation({ url: 'https://evil.xyz/phish', loading: true })
            finishNavigation({ url: 'https://evil.xyz/phish', loading: false })

            expect(screen.getByText('evil.xyz')).toBeTruthy()
            expect(screen.queryByText('good.xyz')).toBeNull()
        },
    )

    it('follows an Android navigation as soon as it starts, because that start is the commit', () => {
        Platform.OS = 'android'
        renderWebView()

        startNavigation({ url: 'https://evil.xyz/phish', loading: true })

        expect(screen.getByText('evil.xyz')).toBeTruthy()
    })

    it('names neither site while an iOS navigation to another host is undecided', () => {
        // iOS sends the start before the policy decision, so an idle page's own
        // navigation says loading: false though nothing has loaded.
        Platform.OS = 'ios'
        renderWebView()

        startNavigation({ url: 'https://trusted.example/', loading: false })

        expect(screen.getByText('common.webview.unknown_host')).toBeTruthy()
        expect(screen.queryByText('trusted.example')).toBeNull()
    })

    it('ignores a history event that names a navigation still in progress on iOS', () => {
        Platform.OS = 'ios'
        renderWebView()

        startNavigation({ url: 'https://trusted.example/', loading: false })
        finishNavigation({ url: 'https://trusted.example/', loading: true })

        expect(screen.queryByText('trusted.example')).toBeNull()
    })

    it('does not restore an earlier iOS host until a page has loaded again', () => {
        Platform.OS = 'ios'
        renderWebView()
        finishNavigation({ url: 'https://good.xyz/landing', loading: false })

        startNavigation({ url: 'https://other.example/', loading: false })
        finishNavigation({ url: 'https://other.example/', loading: true })
        startNavigation({ url: 'https://good.xyz/', loading: true })

        expect(screen.getByText('common.webview.unknown_host')).toBeTruthy()
        expect(screen.queryByText('good.xyz')).toBeNull()

        finishNavigation({ url: 'https://good.xyz/', loading: false })

        expect(screen.getByText('good.xyz')).toBeTruthy()
    })

    it('keeps the Android host when a late finish for another site is followed by its own', () => {
        Platform.OS = 'android'
        renderWebView()

        startNavigation({ url: 'https://good.xyz/next', loading: true })
        finishNavigation({ url: 'https://other.example/', loading: false })
        finishNavigation({ url: 'https://good.xyz/next', loading: false })

        expect(screen.getByText('good.xyz')).toBeTruthy()
    })

    it('ignores the finish Android reports for a navigation that never committed', () => {
        Platform.OS = 'android'
        renderWebView()

        finishNavigation({ url: 'https://trusted.example/', loading: false })

        expect(screen.queryByText('trusted.example')).toBeNull()
    })

    it('keeps the host while a page navigates within its own site', () => {
        Platform.OS = 'ios'
        renderWebView()

        startNavigation({ url: 'https://good.xyz/next', loading: false })

        expect(screen.getByText('good.xyz')).toBeTruthy()
    })

    it('labels an opaque origin explicitly instead of rendering a blank host', () => {
        // `about:blank` + document.write() lets a page pick the title; leaving
        // the origin line empty reads as "no claim", not "unattributable".
        renderWebView()

        finishNavigation({ url: 'about:blank', loading: false })

        // `t` returns the key under test setup.
        expect(screen.getByText('common.webview.unknown_host')).toBeTruthy()
        expect(screen.queryByText('good.xyz')).toBeNull()
    })
})

describe('PWWebView link trust', () => {
    const discoverUrl = new URL('/discover', config.discoverBaseUrl).href

    const renderAt = (url: string) =>
        render(
            <PWWebView
                url={url}
                enablePeraConnect={false}
            />,
        )

    it('trusts the Discover page it opened', () => {
        renderAt(discoverUrl)

        expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(true)
    })

    it('does not trust a page for starting a navigation to Discover', () => {
        Platform.OS = 'ios'
        renderAt('https://evil.xyz/')

        startNavigation({ url: discoverUrl, loading: false })

        expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(false)
    })

    it.each(['ios', 'android'] as const)(
        'trusts Discover once it has loaded on %s',
        os => {
            Platform.OS = os
            renderAt('https://evil.xyz/')

            startNavigation({ url: discoverUrl, loading: true })
            finishNavigation({ url: discoverUrl, loading: false })

            expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(true)
        },
    )

    it('stops trusting Discover as soon as it starts to navigate away', () => {
        Platform.OS = 'ios'
        renderAt(discoverUrl)

        startNavigation({ url: 'https://evil.xyz/', loading: false })

        expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(false)
    })

    it('does not trust Discover again on iOS until it has loaded again', () => {
        Platform.OS = 'ios'
        renderAt(discoverUrl)
        finishNavigation({ url: discoverUrl, loading: false })

        startNavigation({ url: 'https://other.example/', loading: false })
        finishNavigation({ url: 'https://other.example/', loading: true })
        startNavigation({ url: discoverUrl, loading: true })

        expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(false)

        finishNavigation({ url: discoverUrl, loading: false })

        expect(capturedGuardOptions.current?.isTrustedOrigin).toBe(true)
    })
})

describe('PWWebView injected scripts', () => {
    const renderWith = (props: { enablePeraConnect: boolean }, extra = {}) =>
        render(
            <PWWebView
                url='https://good.xyz/landing'
                {...props}
                {...extra}
            />,
        )

    it('injects no before-content script, and no bridge in the document-end one, without Pera Connect', () => {
        renderWith({ enablePeraConnect: false })

        const { injectedJavaScript, injectedJavaScriptBeforeContentLoaded } =
            capturedWebViewProps.current ?? {}
        expect(injectedJavaScriptBeforeContentLoaded).toBeUndefined()
        expect(injectedJavaScript).toContain('updateTheme?.(')
        expect(injectedJavaScript).not.toContain('peraMobileInterface')
    })

    it('injects the bridge before content and again at document end with Pera Connect', () => {
        renderWith({ enablePeraConnect: true })

        const { injectedJavaScript, injectedJavaScriptBeforeContentLoaded } =
            capturedWebViewProps.current ?? {}
        expect(injectedJavaScript).toContain('setupPeraMobileInterface')
        expect(injectedJavaScriptBeforeContentLoaded).toContain(
            'setupPeraMobileInterface',
        )
        expect(injectedJavaScriptBeforeContentLoaded).toContain(
            'setupPeraConnect',
        )
        expect(injectedJavaScriptBeforeContentLoaded?.endsWith('true;')).toBe(
            true,
        )
    })

    it('places the caller script between the bridge and the theme update', () => {
        renderWith(
            { enablePeraConnect: true },
            { customJavaScript: webViewScript`window.__custom = 1;` },
        )

        const bundle = capturedWebViewProps.current?.injectedJavaScript ?? ''
        const custom = bundle.indexOf('window.__custom = 1;')
        expect(custom).toBeGreaterThan(bundle.indexOf('setupPeraConnect'))
        expect(custom).toBeLessThan(bundle.indexOf('updateTheme?.('))
    })
})

describe('PWWebView external navigation', () => {
    const renderWithExternalLinks = () =>
        render(
            <PWWebView
                url='https://good.xyz/landing'
                enablePeraConnect={false}
                openExternalLinksInBrowser
            />,
        )

    it('pushes an https target the page navigates away to', () => {
        renderWithExternalLinks()

        capturedGuardOptions.current?.externalNavigation?.onExternalNavigation(
            'https://other.xyz/',
        )

        expect(mockPushWebView).toHaveBeenCalledWith({
            url: 'https://other.xyz/',
        })
    })

    it('pushes nothing for an http target', () => {
        renderWithExternalLinks()

        capturedGuardOptions.current?.externalNavigation?.onExternalNavigation(
            'http://evil.xyz/',
        )

        expect(mockPushWebView).not.toHaveBeenCalled()
    })
})

describe('PWWebView EIP-1193 provider', () => {
    const renderWithPeraConnect = () =>
        render(
            <PWWebView
                url='https://good.xyz/landing'
                enablePeraConnect
            />,
        )

    const post = (data: unknown) =>
        capturedWebViewProps.current?.onMessage?.({
            nativeEvent: {
                data: JSON.stringify(data),
                url: 'https://good.xyz/',
            },
        })

    it('injects the provider before content and at document end, after the Pera scripts', () => {
        mockEip1193.injectedScript = '/* eip1193 provider */'
        renderWithPeraConnect()

        const { injectedJavaScript, injectedJavaScriptBeforeContentLoaded } =
            capturedWebViewProps.current ?? {}
        expect(injectedJavaScriptBeforeContentLoaded).toContain(
            '/* eip1193 provider */',
        )
        expect(injectedJavaScript).toContain('/* eip1193 provider */')
        expect(injectedJavaScriptBeforeContentLoaded).toContain(
            'setupPeraConnect',
        )
        mockEip1193.injectedScript = undefined
    })

    it('hands a token-stamped message the provider claims to it, and keeps it from the Pera bridge', () => {
        mockEip1193.handleMessage.mockReturnValueOnce(true)
        renderWithPeraConnect()

        post({ provider: 'eip1193', token: mockEip1193.bridgeToken })

        expect(mockEip1193.handleMessage).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'eip1193' }),
            expect.objectContaining({
                sourceUrl: 'https://good.xyz/',
                hasPageLeft: expect.any(Function),
            }),
        )
        expect(mockInterfaceHandleMessage).not.toHaveBeenCalled()
    })

    it('drops a message carrying the wrong token before either handler sees it', () => {
        mockEip1193.handleMessage.mockClear()
        mockInterfaceHandleMessage.mockClear()
        renderWithPeraConnect()

        post({ provider: 'eip1193', token: 'forged' })

        expect(mockEip1193.handleMessage).not.toHaveBeenCalled()
        expect(mockInterfaceHandleMessage).not.toHaveBeenCalled()
    })

    it('still routes a Pera bridge message to the Pera bridge', () => {
        mockInterfaceHandleMessage.mockClear()
        renderWithPeraConnect()

        post({
            jsonrpc: '2.0',
            id: 1,
            method: 'getAddresses',
            token: mockEip1193.bridgeToken,
        })

        expect(mockInterfaceHandleMessage).toHaveBeenCalledTimes(1)
    })
})
