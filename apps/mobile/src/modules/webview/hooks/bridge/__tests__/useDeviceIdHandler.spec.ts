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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { config } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import { useDeviceIdHandler } from '../useDeviceIdHandler'
import {
    TRUSTED,
    bridgeMessage,
    createMockWebview,
    lastAction,
    runInPage,
    type MockWebview,
} from './fixtures'
import { useUndeliveredReplyStore } from '../../useUndeliveredReplyStore'

vi.mock('react-native-webview', () => ({ default: {} }))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useWalletDeployment: () => 'live',
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    useDeploymentDeviceID: vi.fn(),
}))

const DISCOVER_ORIGIN = new URL(config.discoverBaseUrl).origin

const pushedTo = (webview: MockWebview, origin: string): unknown[] =>
    runInPage(String(webview.injectJavaScript.mock.calls.at(-1)?.[0]), origin)

describe('useDeviceIdHandler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(useDeploymentDeviceID).mockReturnValue('device-id')
    })

    it('answers getDeviceId with the action message the Discover web app listens for', () => {
        const webview = createMockWebview()
        const { result } = renderHook(() => useDeviceIdHandler(webview, true))

        result.current(bridgeMessage('gd-1', 'getDeviceId'), TRUSTED)

        expect(lastAction(webview)).toEqual({
            action: 'getDeviceId',
            payload: 'device-id',
        })
    })

    it('stays silent on getDeviceId while the id is unavailable', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValue(null)
        const webview = createMockWebview()
        const { result } = renderHook(() => useDeviceIdHandler(webview, true))

        result.current(bridgeMessage('gd-none', 'getDeviceId'), TRUSTED)

        expect(webview.injectJavaScript).not.toHaveBeenCalled()
    })

    it('pushes a device id that lands after mount', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValue(null)
        const webview = createMockWebview()
        const { rerender } = renderHook(() => useDeviceIdHandler(webview, true))
        expect(webview.injectJavaScript).not.toHaveBeenCalled()

        vi.mocked(useDeploymentDeviceID).mockReturnValue('device-id')
        act(() => rerender())

        expect(pushedTo(webview, DISCOVER_ORIGIN)).toEqual([
            JSON.stringify({ action: 'getDeviceId', payload: 'device-id' }),
        ])
        expect(pushedTo(webview, 'https://evil.example')).toEqual([])
    })

    it('raises no notice when the reply is dropped, the person having approved nothing', async () => {
        const webview = createMockWebview()
        const { result } = renderHook(() => useDeviceIdHandler(webview, true))

        result.current(bridgeMessage('gd-left', 'getDeviceId'), {
            ...TRUSTED,
            hasPageLeft: () => true,
        })
        await act(async () => {})

        expect(webview.injectJavaScript).not.toHaveBeenCalled()
        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
    })

    it('answers only the page that asked', () => {
        const webview = createMockWebview()
        const { result } = renderHook(() => useDeviceIdHandler(webview, true))

        result.current(bridgeMessage('gd-2', 'getDeviceId'), {
            securedConnection: true,
            sourceUrl: 'https://asker.example/',
        })

        expect(pushedTo(webview, 'https://asker.example')).toHaveLength(1)
        expect(pushedTo(webview, DISCOVER_ORIGIN)).toEqual([])
    })

    it('does not push on the initial mount, which getSettings already covered', () => {
        const webview = createMockWebview()

        renderHook(() => useDeviceIdHandler(webview, true))

        expect(webview.injectJavaScript).not.toHaveBeenCalled()
    })

    it('does not push when the connection is insecure', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValue(null)
        const webview = createMockWebview()
        const { rerender } = renderHook(() =>
            useDeviceIdHandler(webview, false),
        )

        vi.mocked(useDeploymentDeviceID).mockReturnValue('device-id')
        act(() => rerender())

        expect(webview.injectJavaScript).not.toHaveBeenCalled()
    })

    it('does not push while the id remains unavailable', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValue(null)
        const webview = createMockWebview()
        const { rerender } = renderHook(() => useDeviceIdHandler(webview, true))

        act(() => rerender())

        expect(webview.injectJavaScript).not.toHaveBeenCalled()
    })
})
