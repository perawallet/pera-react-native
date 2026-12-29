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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { config } from '@perawallet/wallet-core-config'
import type { WebviewMessageSecurity } from '../../../hooks/handlers-shared'
import { usePWWebView } from '../usePWWebView.web'
import type { PWWebViewProps } from '../PWWebView'

const mocks = vi.hoisted(() => ({
    createDiscoverBridgeHost: vi.fn(),
    openExternalTab: vi.fn(),
    handleMessage: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    createDiscoverBridgeHost: mocks.createDiscoverBridgeHost,
    openExternalTab: mocks.openExternalTab,
}))

vi.mock('../../../hooks/usePeraWebviewInterface', () => ({
    usePeraWebviewInterface: () => ({ handleMessage: mocks.handleMessage }),
}))

vi.mock('../../../hooks/useNotifyWebViewOnContextChange', () => ({
    useNotifyWebViewOnContextChange: vi.fn(),
}))

vi.mock('../../../hooks/useContextFingerprints', () => ({
    useContextFingerprints: () => ({}),
}))

vi.mock('@modules/network', () => ({
    useNetworkStatus: () => ({ hasInternet: true }),
}))

const props: PWWebViewProps = {
    url: 'https://good.xyz/landing',
    enablePeraConnect: false,
}

describe('usePWWebView (web)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.createDiscoverBridgeHost.mockReturnValue({
            dispose: vi.fn(),
            post: vi.fn(),
        })
    })

    it('waits for the frame to load', () => {
        const { result } = renderHook(() => usePWWebView(props))

        expect(result.current.status).toBe('loading')
    })

    it('reports a failed frame and retries from the loading state', () => {
        const { result } = renderHook(() => usePWWebView(props))

        act(() => result.current.handleError())
        expect(result.current.status).toBe('error')

        act(() => result.current.handleRetry())
        expect(result.current.status).toBe('loading')
    })

    it('carries the bridge token in the frame url', () => {
        const { result } = renderHook(() => usePWWebView(props))

        expect(result.current.src).toContain('peraBridgeToken=')
        expect(result.current.src).toContain('good.xyz')
    })

    describe('whether the page that asked has left', () => {
        /** A mounted frame on a bridged surface, and what the host was given. */
        const mountBridged = () => {
            const onCustomMessage = vi.fn()
            const rendered = renderHook(() =>
                usePWWebView({
                    ...props,
                    url: config.discoverBaseUrl,
                    onCustomMessage,
                }),
            )
            const host = () =>
                mocks.createDiscoverBridgeHost.mock.calls.at(-1)?.[0] as {
                    onMessage: (data: unknown) => void
                    onDisconnect: () => void
                }
            /** The security a request posted by the current page carries. */
            const ask = () => {
                act(() => host().onMessage({ method: 'anything' }))
                return onCustomMessage.mock.calls.at(
                    -1,
                )?.[1] as WebviewMessageSecurity
            }
            return { ...rendered, host, ask }
        }

        it('says no while the page is still there', () => {
            const { ask } = mountBridged()

            expect(ask().hasPageLeft?.()).toBe(false)
        })

        it('says yes once its port disconnects, and no for the next page', () => {
            const { ask, host } = mountBridged()
            const first = ask()

            act(() => host().onDisconnect())

            expect(first.hasPageLeft?.()).toBe(true)
            expect(ask().hasPageLeft?.()).toBe(false)
        })

        it('still says yes once reconnecting has been given up', () => {
            const { ask, host } = mountBridged()
            for (let attempt = 0; attempt < 3; attempt++) {
                act(() => host().onDisconnect())
            }
            const last = ask()

            act(() => host().onDisconnect())

            expect(last.hasPageLeft?.()).toBe(true)
        })

        it('says yes once the frame is unmounted', () => {
            const { ask, unmount } = mountBridged()
            const security = ask()

            unmount()

            expect(security.hasPageLeft?.()).toBe(true)
        })
    })

    it('remounts the frame on a retry', () => {
        const { result } = renderHook(() => usePWWebView(props))
        const first = result.current.reloadNonce

        act(() => result.current.handleRetry())

        expect(result.current.reloadNonce).toBe(first + 1)
    })
})
