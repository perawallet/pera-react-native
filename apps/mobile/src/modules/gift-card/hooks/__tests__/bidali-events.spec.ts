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

import { describe, expect, it, vi } from 'vitest'
import type WebView from 'react-native-webview'
import { sendBidaliEvent } from '../bidali-events'

vi.mock('react-native-webview', () => ({ default: {} }))

const createRef = () => {
    const injectJavaScript = vi.fn()
    const webviewRef = {
        current: { injectJavaScript } as unknown as WebView,
    }
    return { injectJavaScript, webviewRef }
}

const ORIGIN = 'https://giftcards.bidali.com'
const asker = { sourceUrl: `${ORIGIN}/checkout` }

const runInPage = (
    script: string,
    bidaliProvider?: Record<string, unknown>,
    origin = ORIGIN,
) => new Function('window', 'location', script)({ bidaliProvider }, { origin })

describe('sendBidaliEvent', () => {
    it.each(['paymentSent', 'paymentCancelled'] as const)(
        'calls only the %s callback, once, on the asking origin',
        event => {
            const { injectJavaScript, webviewRef } = createRef()
            const provider = {
                paymentSent: vi.fn(),
                paymentCancelled: vi.fn(),
            }

            sendBidaliEvent(webviewRef, event, asker)
            runInPage(injectJavaScript.mock.calls[0][0] as string, provider)

            expect(provider[event]).toHaveBeenCalledOnce()
            expect(
                provider.paymentSent.mock.calls.length +
                    provider.paymentCancelled.mock.calls.length,
            ).toBe(1)
        },
    )

    it.each(['paymentSent', 'paymentCancelled'] as const)(
        'calls no %s callback on another origin',
        event => {
            const { injectJavaScript, webviewRef } = createRef()
            const callback = vi.fn()

            sendBidaliEvent(webviewRef, event, asker)
            runInPage(
                injectJavaScript.mock.calls[0][0] as string,
                { [event]: callback },
                'https://evil.example',
            )

            expect(callback).not.toHaveBeenCalled()
        },
    )

    it.each(['paymentSent', 'paymentCancelled'] as const)(
        'injects no %s once the asking page has left',
        event => {
            const { injectJavaScript, webviewRef } = createRef()

            sendBidaliEvent(webviewRef, event, {
                ...asker,
                hasPageLeft: () => true,
            })

            expect(injectJavaScript).not.toHaveBeenCalled()
        },
    )

    it.each([{}, undefined])(
        'does not throw in a page whose provider is %j',
        provider => {
            const { injectJavaScript, webviewRef } = createRef()

            sendBidaliEvent(webviewRef, 'paymentCancelled', asker)

            expect(() =>
                runInPage(
                    injectJavaScript.mock.calls[0][0] as string,
                    provider,
                ),
            ).not.toThrow()
        },
    )

    it('does nothing when the webview is not mounted', () => {
        expect(() =>
            sendBidaliEvent({ current: null }, 'paymentSent', asker),
        ).not.toThrow()
    })
})
