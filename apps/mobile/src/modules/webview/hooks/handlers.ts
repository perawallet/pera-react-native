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

import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import type WebView from 'react-native-webview'

export * from './handlers-shared'
import {
    createRequireSecure,
    deliverableOrigin,
    sanitizeErrorForWebview,
    type JsonRpcErrorCode,
    type WebviewRecipient,
} from './handlers-shared'
import { createReplyReceipt } from '../utils/replyReceipts'
import { webViewScript } from '../utils/webViewScript'

// Every script compares the origin itself: the page can be replaced between a
// check made here and the script running.

export const sendMessageToWebview = (
    id: string,
    payload: unknown,
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
) => {
    const origin = deliverableOrigin('response', recipient)
    if (!origin) return
    const response = { id, jsonrpc: '2.0', result: payload }
    logger.debug('Sending webview interface response')
    webview?.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.postMessage(${response}); }true;`,
    )
}

// react-native-webview drops a script's result, so only a receipt posted from
// inside the origin branch says the asker was there.

/** Answers an approved request; resolves whether the asker got the answer. */
export const sendAnswerToWebview = async (
    id: string,
    payload: unknown,
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
): Promise<boolean> => {
    const origin = deliverableOrigin('response', recipient)
    if (!origin || !webview) return false
    const response = { id, jsonrpc: '2.0', result: payload }
    const receipt = createReplyReceipt()
    logger.debug('Sending webview interface response')
    webview.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { try { window.postMessage(${response}); } finally { window.ReactNativeWebView.postMessage(${receipt.message}); } }true;`,
    )
    return receipt.arrived
}

/** Whether the asker is still there, telling it nothing. */
export const checkAskingPage = async (
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
): Promise<boolean> => {
    const origin = deliverableOrigin('page check', recipient)
    if (!origin || !webview) return false
    const receipt = createReplyReceipt()
    webview.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.ReactNativeWebView.postMessage(${receipt.message}); }true;`,
    )
    return receipt.arrived
}

export const sendNotificationToWebview = (
    method: string,
    params: unknown,
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
) => {
    const origin = deliverableOrigin(method, recipient)
    if (!origin) return
    const notification = { jsonrpc: '2.0', method, params }
    logger.debug('Sending webview notification', { method })
    webview?.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.postMessage(${notification}); }true;`,
    )
}

/**
 * Sends an `{ action, payload }` message to the webview's `message` listener.
 * Unlike {@link sendMessageToWebview} (which posts a JSON-RPC *object*), the
 * Discover web app's favorite listener runs `JSON.parse(event.data)`, so
 * `event.data` must be a JSON *string*: it is stringified here, then the
 * serializer encodes that string as a string literal in the injected call.
 */
export const sendActionToWebview = (
    action: string,
    payload: unknown,
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
) => {
    const origin = deliverableOrigin(action, recipient)
    if (!origin) return
    logger.debug('Sending webview action', { action })
    webview?.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.postMessage(${JSON.stringify({ action, payload })}); }true;`,
    )
}

export const sendErrorToWebview = (
    id: string,
    code: JsonRpcErrorCode,
    error: Error | string,
    webview: Nullable<WebView>,
    recipient: WebviewRecipient,
) => {
    const origin = deliverableOrigin('error', recipient)
    if (!origin) return
    const response = {
        id,
        jsonrpc: '2.0',
        error: {
            code,
            message:
                typeof error === 'string'
                    ? error
                    : sanitizeErrorForWebview(error),
        },
    }
    logger.debug('Sending webview interface error')
    webview?.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.postMessage(${response}); }true;`,
    )
}

export const requireSecure = createRequireSecure(sendErrorToWebview)
