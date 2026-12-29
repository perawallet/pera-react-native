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
import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@test-utils/render'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
import type WebView from 'react-native-webview'

const {
    handleMessage,
    createDiscoverBridgeHost,
    openExternalTab,
    showToast,
    hostParams,
    hostPost,
    useNotifyWebViewOnContextChange,
} = vi.hoisted(() => ({
    handleMessage: vi.fn(),
    createDiscoverBridgeHost: vi.fn(),
    openExternalTab: vi.fn(),
    showToast: vi.fn(),
    hostPost: vi.fn(),
    useNotifyWebViewOnContextChange: vi.fn(),
    hostParams: {} as {
        current?: {
            token: string
            trustedOrigins: string[]
            onMessage: (data: unknown) => void
            onDisconnect?: () => void
        }
    },
}))

vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    createDiscoverBridgeHost: createDiscoverBridgeHost.mockImplementation(
        params => {
            hostParams.current = params
            return {
                post: hostPost,
                isConnected: () => true,
                dispose: vi.fn(),
            }
        },
    ),
    openExternalTab,
}))
vi.mock('../../../hooks/usePeraWebviewInterface', () => ({
    usePeraWebviewInterface: () => ({ handleMessage }),
}))
vi.mock('../../../hooks/useNotifyWebViewOnContextChange', () => ({
    useNotifyWebViewOnContextChange,
}))
vi.mock('../../../hooks/useContextFingerprints', () => ({
    useContextFingerprints: () => ({ settings: 's', accounts: 'a' }),
}))
vi.mock('@hooks/useToast', () => ({ useToast: () => ({ showToast }) }))
// The helper (trusted-iframe-origins.web) reads both deployments' Bidali
// base via getPeraDeploymentConfig — mocked here alongside config so PWWebView.web's
// isSecure/trustedOrigins derivation resolves the same way real config would.
vi.mock('@perawallet/wallet-core-config', async importOriginal => ({
    // The real helper: the commerce -> giftcards redirect rule under test.
    getIframeOrigins: (
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    ).getIframeOrigins,
    config: {
        discoverBaseUrl: 'https://discover-mobile-staging.perawallet.app/',
    },
    getPeraDeploymentConfig: (deployment: string) => ({
        bidaliBaseUrl:
            deployment === 'live'
                ? 'https://commerce.bidali.com/dapp'
                : 'https://commerce.staging.bidali.com/dapp',
    }),
}))

import { asBridgeTransport } from '../../../hooks/handlers.web'
import { PWWebView } from '../PWWebView.web'

const DISCOVER = 'https://discover-mobile-staging.perawallet.app/'
const BIDALI_MAINNET = 'https://commerce.bidali.com/dapp?key=test'

// The mounted host's token — stamped into the iframe src and required on
// every inbound message.
const mountedToken = (): string => hostParams.current!.token

const renderDiscover = () =>
    render(
        <PWWebView
            url={DISCOVER}
            enablePeraConnect={true}
        />,
    )

beforeEach(() => {
    vi.clearAllMocks()
    hostParams.current = undefined
    useRemoteConfigStore.getState().resetState()
})

// lanekeep-ignore-next-line pera/no-module-component-specs reason: covers the webview bridge's security behaviour, which has no hook to move to
describe('PWWebView.web', () => {
    it('renders an iframe whose src carries the bridge token param', () => {
        const { container } = renderDiscover()
        const src = container.querySelector('iframe')?.getAttribute('src')
        expect(src).toContain('peraBridgeToken=')
        expect(src).toContain(mountedToken())
        expect(hostParams.current?.trustedOrigins).toEqual([
            'https://discover-mobile-staging.perawallet.app',
        ])
    })

    it('sends no Referer on the iframe load', () => {
        const { container } = renderDiscover()

        expect(
            container.querySelector('iframe')?.getAttribute('referrerpolicy'),
        ).toBe('no-referrer')
    })

    // M8: Bidali mounts trust both the configured commerce origin and its
    // giftcards.-prefixed 302-redirect twin (trusted-iframe-origins.web.ts).
    it('creates the host with the commerce + giftcards origin pair for a Bidali mount', () => {
        render(
            <PWWebView
                url={BIDALI_MAINNET}
                enablePeraConnect={true}
            />,
        )
        expect(createDiscoverBridgeHost).toHaveBeenCalledTimes(1)
        expect(hostParams.current?.trustedOrigins).toEqual([
            'https://commerce.bidali.com',
            'https://giftcards.bidali.com',
        ])
    })

    // M8: an unrecognized mount gets no bridge at all — getTrustedIframeOrigins
    // returns [] and PWWebView.web must not stand up a host nothing could ever
    // authenticate a port against.
    it('does not create a bridge host for an unrecognized URL', () => {
        render(
            <PWWebView
                url='https://untrusted.example.com/'
                enablePeraConnect={true}
            />,
        )
        expect(createDiscoverBridgeHost).not.toHaveBeenCalled()
    })

    it('routes a valid bridge message into the native handler registry', () => {
        renderDiscover()
        const message = {
            id: '1',
            jsonrpc: '2.0',
            method: 'getSettings',
            token: mountedToken(),
        }
        hostParams.current!.onMessage(message)
        expect(handleMessage).toHaveBeenCalledWith(message, {
            securedConnection: true,
            sourceUrl: DISCOVER,
            hasPageLeft: expect.any(Function),
        })
    })

    it('drops messages with a wrong bridge token', () => {
        renderDiscover()
        hostParams.current!.onMessage({
            id: '1',
            jsonrpc: '2.0',
            method: 'getSettings',
            token: 'forged',
        })
        expect(handleMessage).not.toHaveBeenCalled()
    })

    it('intercepts pushWebView into a real browser tab', () => {
        renderDiscover()
        hostParams.current!.onMessage({
            id: '2',
            jsonrpc: '2.0',
            method: 'pushWebView',
            params: { url: 'https://dapp.example', title: 'Dapp' },
            token: mountedToken(),
        })
        expect(openExternalTab).toHaveBeenCalledWith('https://dapp.example')
        expect(handleMessage).not.toHaveBeenCalled()
    })

    // M7: the toast stub is gone — walletConnect ops fall through to the
    // shared registry (openWalletConnect), which drives real pairing.
    it('routes walletConnect ops into the native handler registry, not a toast', () => {
        renderDiscover()
        const message = {
            id: '3',
            jsonrpc: '2.0',
            method: 'walletConnect',
            params: { uri: 'wc:x@2' },
            token: mountedToken(),
        }
        hostParams.current!.onMessage(message)
        expect(handleMessage).toHaveBeenCalledWith(message, {
            securedConnection: true,
            sourceUrl: DISCOVER,
            hasPageLeft: expect.any(Function),
        })
        expect(showToast).not.toHaveBeenCalled()
    })

    it('routes to onCustomMessage with the mount origin before any gating when provided', () => {
        const onCustomMessage = vi.fn()
        render(
            <PWWebView
                url={DISCOVER}
                enablePeraConnect={false}
                onCustomMessage={onCustomMessage}
            />,
        )
        hostParams.current!.onMessage({ anything: true })
        expect(onCustomMessage).toHaveBeenCalledWith(
            { anything: true },
            {
                securedConnection: true,
                sourceUrl: DISCOVER,
                hasPageLeft: expect.any(Function),
                isAuthenticatedFrame: true,
            },
        )
        expect(handleMessage).not.toHaveBeenCalled()
    })

    // Discover and Staking are Pera's own pages; only the walletConnect
    // handler refuses while dApps are off.
    it('keeps routing bridge messages to Discover when the dappConnect capability is off', () => {
        setCapabilityOverrides({ dappConnect: false })
        renderDiscover()

        hostParams.current!.onMessage({
            id: '5',
            jsonrpc: '2.0',
            method: 'getSettings',
            token: mountedToken(),
        })

        expect(handleMessage).toHaveBeenCalledTimes(1)
    })

    it('drops bridge messages when enablePeraConnect is false', () => {
        render(
            <PWWebView
                url={DISCOVER}
                enablePeraConnect={false}
            />,
        )
        hostParams.current!.onMessage({
            id: '4',
            jsonrpc: '2.0',
            method: 'getSettings',
            token: mountedToken(),
        })
        expect(handleMessage).not.toHaveBeenCalled()
    })

    // The MAIN-world
    // bridge calls are fire-and-forget with no client timeout, and the
    // relay's port is persistent — if the port dies mid-life (extension
    // reload, host disposal) every future bridge call silently vanishes for
    // the iframe's lifetime unless the component notices and remounts with a
    // fresh token + fresh host.
    it('remounts with a fresh bridge token and a fresh host when the bridge port disconnects', () => {
        const { container } = renderDiscover()
        const firstToken = mountedToken()
        const firstOnDisconnect = hostParams.current!.onDisconnect
        expect(firstOnDisconnect).toBeTypeOf('function')

        act(() => {
            firstOnDisconnect!()
        })

        expect(createDiscoverBridgeHost).toHaveBeenCalledTimes(2)
        const secondToken = mountedToken()
        expect(secondToken).not.toBe(firstToken)

        const src = container.querySelector('iframe')?.getAttribute('src')
        expect(src).toContain(secondToken)
        expect(src).not.toContain(firstToken)
    })

    // The web-only pushWebView intercept must go through requireSecure like
    // every other privileged op, not trust the token check alone. It can't be
    // exercised directly here anymore: host creation is itself gated on trust
    // (see the test above), so "a host exists for an insecure mount" is no
    // longer constructible. The success path is covered above, and the
    // isSecure gating has unit coverage in handlers-shared's own spec.

    // Fix 1 (M6 final-review): native (PWWebView.tsx:122-124) passes
    // `enablePeraConnect ? contextFingerprints : undefined` into the notify
    // hook so a false-gated mount (future M8 gift-cards path) never triggers
    // onHostContextChanged. The web twin must match exactly.
    it('gates contextFingerprints on enablePeraConnect, matching native', () => {
        renderDiscover() // enablePeraConnect: true
        expect(useNotifyWebViewOnContextChange).toHaveBeenLastCalledWith(
            expect.anything(),
            { settings: 's', accounts: 'a' },
            true,
        )

        render(
            <PWWebView
                url={DISCOVER}
                enablePeraConnect={false}
            />,
        )
        expect(useNotifyWebViewOnContextChange).toHaveBeenLastCalledWith(
            expect.anything(),
            undefined,
            true,
        )
    })

    // The incoming webviewRef prop (used by e.g. useBidaliTransport
    // to reach webview.current?.injectJavaScript on native) must be populated
    // on web with this mount's transport-backed twin so the same ref works on
    // both platforms — bidali-events.web.ts recovers the transport back out
    // via asBridgeTransport and posts through it.
    it('populates the incoming webviewRef with a transport-backed bridge webview, and nulls it on unmount', () => {
        const webviewRef = {
            current: null,
        } as React.RefObject<Nullable<WebView>>

        const { unmount } = render(
            <PWWebView
                url={DISCOVER}
                enablePeraConnect={true}
                webviewRef={webviewRef}
            />,
        )

        expect(webviewRef.current).not.toBeNull()
        asBridgeTransport(webviewRef.current)?.postToWebview({ hello: 'world' })
        expect(hostPost).toHaveBeenCalledWith({ hello: 'world' })

        unmount()
        expect(webviewRef.current).toBeNull()
    })

    // Review finding 2: a crash-looping relay must not drive the
    // disconnect → regenerate-token → reconnect → disconnect… cycle forever.
    it('bounds disconnect-driven reloads instead of looping forever', () => {
        renderDiscover()
        const seenTokens = new Set<string>([mountedToken()])

        for (let i = 0; i < 5; i += 1) {
            const onDisconnect = hostParams.current!.onDisconnect!
            act(() => {
                onDisconnect()
            })
            seenTokens.add(mountedToken())
        }

        // 1 initial host + at most 3 reload-created hosts (MAX_RAPID_RECONNECTS)
        // despite 5 disconnects firing.
        expect(createDiscoverBridgeHost).toHaveBeenCalledTimes(4)
        expect(seenTokens.size).toBe(4)
    })
})
