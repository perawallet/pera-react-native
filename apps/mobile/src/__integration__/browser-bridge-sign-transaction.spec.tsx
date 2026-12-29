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

// The in-app browser's sign bridge, end to end: a page's ARC-0001 group goes
// through the resolver, the review sheet and the signing pipeline, and the page
// is answered with the signed transaction for the bytes it sent.

import React, { useEffect, useRef } from 'react'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type MockInstance,
} from 'vitest'
import { decodeSignedTransaction } from 'algosdk'
import { act } from '@testing-library/react'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    mockAlgodAccountInformation,
    mockAlgodTransactionParams,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { encodeTransactionRaw } from '@perawallet/wallet-core-chain-algorand/blockchain'
import {
    decodeFromBase64,
    encodeToBase64,
    logger,
} from '@perawallet/wallet-core-shared'
import { usePreferences } from '@perawallet/wallet-core-settings'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { SigningOverlays } from '@modules/signing/shell'
import { UndeliveredReplyNotice } from '@modules/webview/components/UndeliveredReplyNotice'
import { useUndeliveredReplyStore } from '@modules/webview/hooks/useUndeliveredReplyStore'
import {
    claimReplyReceipt,
    createReplyReceipt,
    type ReplyReceipt,
} from '@modules/webview/utils/replyReceipts'
import { useTransactionSigningHandler } from '@modules/webview/hooks/bridge/useTransactionSigningHandler'
import {
    bridgeMessage,
    createMockWebview,
    runInPage,
    type MockWebview,
} from '@modules/webview/hooks/bridge/__tests__/fixtures'
import { server } from '@test-utils/msw-server'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import {
    REVIEW_RECEIVER_ADDRESS,
    REVIEW_SIGNER_ADDRESS,
    buildPaymentTransaction,
    drainPendingSignRequests,
    fireEvent,
    screen,
    seedAlgo25Signer,
    waitFor,
} from '@test-utils/signing-review'

import type { WebviewMessageSecurity } from '@modules/webview'
import type { BridgeHandler } from '@modules/webview/hooks/bridge/types'

vi.mock('@modules/webview/utils/replyReceipts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@modules/webview/utils/replyReceipts')
        >()
    return { ...actual, createReplyReceipt: vi.fn(actual.createReplyReceipt) }
})

/** Settles only once the receipt is claimed; a lost one reads false in the end. */
const expectReceiptClaimed = async () => {
    const receipt = vi.mocked(createReplyReceipt).mock.results.at(-1)
        ?.value as ReplyReceipt
    await expect(receipt.arrived).resolves.toBe(true)
    await act(async () => {})
}

const PAGE_URL = 'https://discover-mobile.perawallet.app/'
// The in-memory keystore signs with 64 zero bytes, which the canonical
// encoding drops; a visible signature survives delivery.
const VISIBLE_SIGNATURE = new Uint8Array(64).fill(7)

type BridgeHandle = { current: BridgeHandler }

const renderBrowserBridge = (webview: MockWebview) => {
    const handle: BridgeHandle = { current: () => {} }
    const Host = () => {
        const { setPreference } = usePreferences()
        const handler = useTransactionSigningHandler(webview)
        const prepared = useRef(false)
        handle.current = handler
        useEffect(() => {
            if (prepared.current) return
            prepared.current = true
            setPreference('hasSeenTransactionRequestFAQ', true)
        }, [setPreference])
        return (
            <>
                <SigningOverlays />
                <UndeliveredReplyNotice />
            </>
        )
    }
    renderWithNavigation(Host, 'BrowserBridgeHost')
    return handle
}

// The page's answer, as `window.postMessage` delivered it.
const answerTo = (webview: MockWebview, id: string): unknown => {
    for (const [script] of webview.injectJavaScript.mock.calls) {
        for (const posted of runInPage(
            String(script),
            new URL(PAGE_URL).origin,
        )) {
            const message = posted as { id?: string; result?: unknown }
            if (message.id === id) return message.result
        }
    }
    return undefined
}

/** A webview whose page is still the asker: injected scripts run as they land. */
const createLiveWebview = (): MockWebview => {
    const webview = createMockWebview()
    webview.injectJavaScript.mockImplementation((script: string) => {
        new Function('window', 'location', script)(
            {
                postMessage: () => {},
                ReactNativeWebView: {
                    postMessage: (message: string) =>
                        claimReplyReceipt(JSON.parse(message)),
                },
            },
            { origin: new URL(PAGE_URL).origin },
        )
    })
    return webview
}

const requestedPayment = (): string =>
    encodeToBase64(
        encodeTransactionRaw(
            buildPaymentTransaction({
                sender: REVIEW_SIGNER_ADDRESS,
                receiver: REVIEW_RECEIVER_ADDRESS,
            }),
        ),
    )

const askToSign = async (
    handle: BridgeHandle,
    requested: string,
    security: Partial<WebviewMessageSecurity> = {},
) => {
    handle.current(
        bridgeMessage('bridge-1', 'signTransactions', {
            txns: [{ txn: requested }],
            metadata: { name: 'Test page' },
        }),
        { securedConnection: true, sourceUrl: PAGE_URL, ...security },
    )

    await waitFor(
        () => {
            expect(screen.getByTestId('signing-confirm-slide')).toBeTruthy()
        },
        { timeout: 10_000 },
    )
}

describe('Flow: in-app browser sign bridge → review → signed answer', () => {
    let signSpy: MockInstance

    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        useUndeliveredReplyStore.getState().clearNotices()
        drainPendingSignRequests()
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        signSpy = vi
            .spyOn(getProvider().key.store, 'sign')
            .mockResolvedValue(VISIBLE_SIGNATURE)
        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: REVIEW_SIGNER_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
        )
    })

    afterEach(() => {
        signSpy.mockRestore()
    })

    it('Given a page asks to sign a payment, when the user confirms the review, then the page is answered with that payment signed', async () => {
        await seedAlgo25Signer()
        const webview = createLiveWebview()
        const handle = renderBrowserBridge(webview)
        const requested = requestedPayment()

        await askToSign(handle, requested)
        fireEvent.click(screen.getByTestId('signing-confirm-slide'))

        await waitFor(
            () => {
                expect(answerTo(webview, 'bridge-1')).toBeDefined()
            },
            { timeout: 10_000 },
        )
        const [slot] = answerTo(webview, 'bridge-1') as string[]
        const signed = decodeSignedTransaction(decodeFromBase64(slot))
        expect(encodeToBase64(encodeTransactionRaw(signed.txn))).toBe(requested)
        expect(signed.sig).toEqual(VISIBLE_SIGNATURE)
        await waitFor(() => {
            expect(screen.queryByTestId('sign-request-view')).toBeNull()
        })
        await expectReceiptClaimed()
        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
        expect(screen.queryByTestId('undelivered-reply-notice')).toBeNull()
    }, 30_000)

    it('Given the page moved on during the review, when the user confirms, then it is signed, nothing is posted and the user is told', async () => {
        await seedAlgo25Signer()
        const webview = createMockWebview()
        const handle = renderBrowserBridge(webview)
        const warnSpy = vi.spyOn(logger, 'warn')
        let hasLeft = false

        await askToSign(handle, requestedPayment(), {
            hasPageLeft: () => hasLeft,
        })
        hasLeft = true
        fireEvent.click(screen.getByTestId('signing-confirm-slide'))

        await waitFor(
            () => {
                expect(warnSpy).toHaveBeenCalledWith(
                    'Dropped a WebView message for a page that is gone',
                    expect.objectContaining({ label: 'response' }),
                )
                expect(screen.queryByTestId('sign-request-view')).toBeNull()
            },
            { timeout: 10_000 },
        )
        expect(signSpy).toHaveBeenCalled()
        expect(webview.injectJavaScript).not.toHaveBeenCalled()
        expect(screen.queryByTestId('sign_request_failure_done')).toBeNull()
        await waitFor(() => {
            expect(screen.getByTestId('undelivered-reply-notice')).toBeTruthy()
        })
        fireEvent.click(screen.getByTestId('undelivered-reply-done'))
        await waitFor(() => {
            expect(screen.queryByTestId('undelivered-reply-notice')).toBeNull()
        })
        warnSpy.mockRestore()
    })

    it('Given the page moved on during the review, when the user rejects, then no notice is shown', async () => {
        await seedAlgo25Signer()
        const webview = createMockWebview()
        const handle = renderBrowserBridge(webview)
        let hasLeft = false

        await askToSign(handle, requestedPayment(), {
            hasPageLeft: () => hasLeft,
        })
        hasLeft = true
        fireEvent.click(screen.getByTestId('signing_reject_button'))

        await waitFor(
            () => {
                expect(screen.queryByTestId('sign-request-view')).toBeNull()
            },
            { timeout: 10_000 },
        )
        expect(signSpy).not.toHaveBeenCalled()
        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
        expect(screen.queryByTestId('undelivered-reply-notice')).toBeNull()
    })
})
