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
    deliverableOrigin,
    webViewScript,
    type WebviewRecipient,
} from '@modules/webview'

export const sendBidaliEvent = (
    webviewRef: React.RefObject<Nullable<WebView>>,
    event: 'paymentSent' | 'paymentCancelled',
    recipient: WebviewRecipient,
) => {
    const origin = deliverableOrigin(event, recipient)
    if (!origin) return
    webviewRef.current?.injectJavaScript(
        webViewScript`if (location.origin === ${origin}) { window.bidaliProvider?.[${event}]?.(); }true;`,
    )
}
