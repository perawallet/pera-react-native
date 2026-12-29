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

import { useCallback, useRef } from 'react'
import type WebView from 'react-native-webview'
import { walletConnectUriOf } from '@perawallet/wallet-core-deeplinks'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { parseWalletConnectUri } from '@perawallet/wallet-core-walletconnect'
import { useCapability } from '@hooks/useCapability'
import { useConnectionPairing } from '@modules/connections'
import { useNetworkStatus } from '@modules/network'
import { JsonRpcErrorCode, safeOrigin, sendErrorToWebview } from '../handlers'
import type { BridgeHandler } from './types'
import { useRequiredParams } from './useRequiredParams'

// One page-initiated WC connect per origin per window, so a hostile page can't
// storm the approval sheet. Rate-limits the ORIGIN regardless of URI, unlike
// peraConnectJS's same-duration window which de-dups an identical URI — a
// pairing URI is single-use, so spam arrives as fresh URIs a de-dup waves
// through.
const WC_CONNECT_THROTTLE_WINDOW_MS = 2000

export const useWalletConnectHandler = (
    webview: Nullable<WebView>,
): BridgeHandler => {
    const { hasInternet } = useNetworkStatus()
    const { pair, describeUri } = useConnectionPairing()
    const hasRequiredParams = useRequiredParams(webview)
    // The only bridge method a third-party page reaches; the rest serve Pera's
    // own pages (Discover, Staking), which keep working while dApps are off.
    const canConnectDapps = useCapability({ anyChain: 'dappConnect' })

    // Keyed by origin: an in-place navigation must not let one site's connect
    // throttle the next site's, and each origin gets its own budget.
    const lastWcConnectByOriginRef = useRef(new Map<string, number>())

    return useCallback(
        (message, security) => {
            if (!canConnectDapps) {
                sendErrorToWebview(
                    message.id,
                    JsonRpcErrorCode.Unauthorized,
                    'dApp connections are unavailable',
                    webview,
                    security,
                )
                return
            }
            if (!hasRequiredParams(['uri'], message, security)) {
                return
            }

            const rawUri = message.params!.uri as string
            // A chain's wrapper scheme (e.g. its `-wc:` form) is unwrapped by
            // its deeplink adapter before the WalletConnect layer reads it.
            const parsed = parseWalletConnectUri(
                walletConnectUriOf(rawUri) ?? rawUri,
            )
            if (!parsed) {
                sendErrorToWebview(
                    message.id,
                    JsonRpcErrorCode.InvalidParams,
                    'Invalid WalletConnect URI',
                    webview,
                    security,
                )
                return
            }

            // Pairing needs a live bridge; fail the page fast instead of
            // letting the handshake rot silently until its timeout.
            if (!hasInternet) {
                sendErrorToWebview(
                    message.id,
                    JsonRpcErrorCode.InternalError,
                    'Cannot open a WalletConnect session while offline',
                    webview,
                    security,
                )
                return
            }

            // The posting frame, never the webview's navigation state: a
            // pending or cancelled navigation names its target, not the
            // document that is still running and sent this message.
            const sourceUrl = security.sourceUrl ?? ''
            const requesterOrigin = safeOrigin(sourceUrl) ?? undefined
            const now = Date.now()
            const throttleKey = requesterOrigin ?? sourceUrl
            const lastConnectAt =
                lastWcConnectByOriginRef.current.get(throttleKey) ?? 0
            if (now - lastConnectAt < WC_CONNECT_THROTTLE_WINDOW_MS) {
                logger.warn('[webview/wc] connect throttled', { throttleKey })
                sendErrorToWebview(
                    message.id,
                    JsonRpcErrorCode.InvalidRequest,
                    'WalletConnect connection request throttled',
                    webview,
                    security,
                )
                return
            }
            lastWcConnectByOriginRef.current.set(throttleKey, now)

            // Always surfaces the approval sheet, as if the user scanned the QR
            // — the bridge never auto-approves a session regardless of origin
            // trust, since that would expose addresses with no UI. `pair` is
            // bounded like the deeplink path so the page gets a readable error
            // rather than silence.
            // The webview reports the page's origin itself, so the approval
            // and later requests can check the site the user is really on.
            void (async () => {
                const result = await pair(parsed.uri, {
                    origin: {
                        source: 'in-app',
                        ...(requesterOrigin ? { requesterOrigin } : {}),
                    },
                })
                if (result.type === 'connect-failed') {
                    // Never log the URI itself: its `key=` param is the
                    // pairing secret.
                    // lanekeep-ignore-next-line pera/no-secret-in-logs reason: the v2 handler's pairTopic drops an SDK error that quotes the URI, and v1's messages are constants
                    logger.error('[webview/wc] connect failed', {
                        error: result.error,
                        ...describeUri(parsed.uri),
                    })
                    sendErrorToWebview(
                        message.id,
                        JsonRpcErrorCode.InternalError,
                        'Could not start the WalletConnect session',
                        webview,
                        security,
                    )
                    return
                }
                if (result.type === 'error') {
                    // Relay the surfaced reason (e.g. wrong network) — passing
                    // the Error object would collapse it into the generic
                    // signing-error copy.
                    sendErrorToWebview(
                        message.id,
                        JsonRpcErrorCode.InternalError,
                        result.error.message,
                        webview,
                        security,
                    )
                    return
                }
                if (result.type === 'timeout') {
                    sendErrorToWebview(
                        message.id,
                        JsonRpcErrorCode.InternalError,
                        'No response from the dApp. The session may be expired or the dApp may be unreachable.',
                        webview,
                        security,
                    )
                    // The page cannot be un-told; `pair` keeps watching the
                    // grace and abandons the pairing itself.
                }
                // 'session': the peer answered with a proposal; the page hears
                // the decision through the approve/reject path, never from here.
            })()
        },
        [
            canConnectDapps,
            pair,
            describeUri,
            hasRequiredParams,
            webview,
            hasInternet,
        ],
    )
}
