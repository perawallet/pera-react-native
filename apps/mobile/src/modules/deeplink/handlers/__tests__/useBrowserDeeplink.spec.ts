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

import { Linking } from 'react-native'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    pushWebView: vi.fn(),
    request: vi.fn(),
    errorToast: vi.fn(),
    capabilities: { inAppWebView: true },
}))

vi.mock('@modules/webview', async () => ({
    toValidatedBrowserUrl: (
        await vi.importActual<
            typeof import('@modules/webview/hooks/handlers-shared')
        >('@modules/webview/hooks/handlers-shared')
    ).toValidatedBrowserUrl,
    useWebView: () => ({ pushWebView: mocks.pushWebView }),
}))
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mocks.request }),
}))
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mocks.errorToast }),
}))
vi.mock('@routes/capabilities', () => ({
    routeCapabilities: mocks.capabilities,
}))
vi.mock('../../components/OpenSiteContent', () => ({
    OpenSiteContent: () => null,
}))

import { useBrowserDeeplink } from '../useBrowserDeeplink'

const open = async (url: string) => {
    const { result } = renderHook(() => useBrowserDeeplink())
    let isHandled: boolean | undefined
    await act(async () => {
        isHandled = result.current({ url, sourceUrl: 'perawallet://' })
    })
    return isHandled
}

const askedHost = () => mocks.request.mock.calls[0]?.[0].contents.props.host

describe('useBrowserDeeplink', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.capabilities.inAppWebView = true
        mocks.request.mockResolvedValue(undefined)
    })

    it.each([
        'https://perawallet.app/pera-card/',
        'support.perawallet.app/en',
        'https://explorer.perawallet.app/asset/1',
    ])('opens the Pera site %s without asking', async url => {
        expect(await open(url)).toBe(true)

        expect(mocks.request).not.toHaveBeenCalled()
        expect(mocks.pushWebView).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['https://evil.example/pera', 'evil.example'],
        ['https://perawallet.app.evil.example/', 'perawallet.app.evil.example'],
        ['https://notperawallet.app/', 'notperawallet.app'],
        ['https://evil.example/?x=perawallet.app', 'evil.example'],
        ['https://evil.example#@perawallet.app', 'evil.example'],
        ['https://perаwallet.app/', 'xn--perwallet-2yh.app'],
    ])('names the real host of %s and opens nothing yet', async (url, host) => {
        expect(await open(url)).toBe(true)

        expect(askedHost()).toBe(host)
        expect(mocks.pushWebView).not.toHaveBeenCalled()
    })

    it('opens another site once the user agrees', async () => {
        mocks.request.mockResolvedValue(true)

        await open('https://tinyman.org/')

        expect(mocks.request).toHaveBeenCalledTimes(1)
        expect(mocks.pushWebView).toHaveBeenCalledWith(
            expect.objectContaining({ url: 'https://tinyman.org/' }),
        )
    })

    it.each([
        [
            'https://PERAwallet.app./pay?a=1#b',
            'https://perawallet.app/pay?a=1#b',
        ],
        [
            'https://perаwallet.app:8443/x',
            'https://xn--perwallet-2yh.app:8443/x',
        ],
    ])('opens %s as the address it checked', async (url, opened) => {
        mocks.request.mockResolvedValue(true)

        await open(url)

        expect(mocks.pushWebView).toHaveBeenCalledWith(
            expect.objectContaining({ url: opened }),
        )
    })

    it.each([
        // Parsers disagree on the host.
        'https://perawallet.app\\@evil.example/',
        'https://evil.example\\@perawallet.app/',
        'https://perawallet.app\\.evil.example/',
        'https://perawallet.app\t.evil.example/',
        // Userinfo.
        'https://perawallet.app@evil.example/',
        'https://evil.example:x@perawallet.app/',
        // A Pera link that carries another link.
        'https://perawallet.app/qr/perawallet/app/internal-browser?url=https%3A%2F%2Fevil.example',
        'https://perawallet.app:443/a/../qr/perawallet-wc/wc?uri=x',
        'HTTPS://PeraWallet.app.\\qr/perawallet/x',
        'https://perawallet.app/\\../qr/perawallet/x',
        // No readable host.
        'https://192.0.2.1/',
        'https://[::1]/',
        'https://localhost/',
        'https://evil%2eexample/',
        'https:///perawallet.app/',
        'http://perawallet.app/',
    ])('refuses %s', async url => {
        expect(await open(url)).toBe(false)

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.deeplink.invalid_url_title',
            'errors.deeplink.invalid_url_body',
        )
        expect(mocks.request).not.toHaveBeenCalled()
        expect(mocks.pushWebView).not.toHaveBeenCalled()
    })

    it('asks before handing another site to the browser where there is no in-app one', async () => {
        mocks.capabilities.inAppWebView = false
        await open('https://tinyman.org/')
        expect(Linking.openURL).not.toHaveBeenCalled()

        mocks.request.mockResolvedValue(true)
        await open('https://tinyman.org/')
        expect(Linking.openURL).toHaveBeenCalledWith('https://tinyman.org/')
    })
})
