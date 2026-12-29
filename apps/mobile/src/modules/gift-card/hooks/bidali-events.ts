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

import type WebView from 'react-native-webview'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    createReplyReceipt,
    deliverableOrigin,
    webViewScript,
    type WebviewRecipient,
} from '@modules/webview'

/** Resolves whether the page that asked got the event. */
export const sendBidaliEvent = async (
    webviewRef: React.RefObject<Nullable<WebView>>,
    event: 'paymentSent' | 'paymentCancelled',
    recipient: WebviewRecipient,
): Promise<boolean> => {
    const origin = deliverableOrigin(event, recipient)
    const webview = webviewRef.current
    if (!origin || !webview) return false
    const receipt = createReplyReceipt()
    webview.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { try { window.bidaliProvider?.[${event}]?.(); } finally { window.ReactNativeWebView.postMessage(${receipt.message}); } }true;`,
    )
    return receipt.arrived
}
