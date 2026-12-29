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

import { useCallback } from 'react'
import type WebView from 'react-native-webview'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import {
    type SignRequestSource,
    type TransactionSignRequest,
    useDappSignRequestResolver,
    useEnqueueDappSignRequest,
} from '@perawallet/wallet-core-signing'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import {
    JsonRpcErrorCode,
    sendAnswerToWebview,
    sendErrorToWebview,
    sendMessageToWebview,
} from '../handlers'
import { createUndeliveredReplyReporter } from '../../utils/undeliveredReplyReporter'
import type { BridgeHandler } from './types'
import { useRequiredParams } from './useRequiredParams'

export const useTransactionSigningHandler = (
    webview: Nullable<WebView>,
): BridgeHandler => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { t } = useLanguage()
    const { showError } = useErrorToast()
    const resolveSignRequest = useDappSignRequestResolver(scope)
    const enqueueSignRequest = useEnqueueDappSignRequest(scope)
    const hasRequiredParams = useRequiredParams(webview)

    return useCallback(
        (message, security) => {
            if (!hasRequiredParams(['txns', 'metadata'], message, security)) {
                return
            }
            const metadata = message.params!['metadata'] as SignRequestSource

            try {
                // No authorizedAddresses — the webview's trust model is
                // per-origin (requireSecure), not per-account.
                const resolved = resolveSignRequest({
                    payload: {
                        transactions: message.params!['txns'],
                        opts: message.params!['opts'],
                    },
                })

                const report = createUndeliveredReplyReporter()
                let request: Nullable<TransactionSignRequest> = null

                // Fire-and-forget despite `enqueueSignRequest` being async:
                // the dispatcher wants a void handler, `resolveSignRequest`'s throw
                // must reach the catch below synchronously, and the enqueue
                // handles its own failures via respondWithError.
                void enqueueSignRequest(resolved, {
                    sourceType: 'webview',
                    transportId: message.id,
                    sourceMetadata: metadata,
                    // Platform-observed origin — unlike sourceMetadata the
                    // page can't assert it, so it's what gates the
                    // verification badge.
                    verifiedOrigin: security.sourceUrl ?? undefined,
                    respondWithResult: result => {
                        // No request means nothing to sign, so the person saw
                        // no review and has nothing to be told about.
                        if (!request) {
                            sendMessageToWebview(
                                message.id,
                                result,
                                webview,
                                security,
                            )
                            return
                        }
                        void report(
                            'signature',
                            sendAnswerToWebview(
                                message.id,
                                result,
                                webview,
                                security,
                            ),
                            request.id,
                        )
                    },
                    respondWithReject: () =>
                        sendErrorToWebview(
                            message.id,
                            JsonRpcErrorCode.InternalError,
                            'User rejected',
                            webview,
                            security,
                        ),
                    respondWithError: err => {
                        sendErrorToWebview(
                            message.id,
                            JsonRpcErrorCode.InternalError,
                            err,
                            webview,
                            security,
                        )
                        return true
                    },
                }).then(enqueued => {
                    request = enqueued
                })
            } catch (e) {
                // Logged at the transport boundary, like the WalletConnect
                // transport, so real-world dApp failures stay observable
                // whichever resolve path threw.
                logger.warn('ARC-0001 sign request rejected', {
                    code: (e as { code?: number }).code,
                    message: (e as Error).message,
                })
                // 4100 (Unauthorized) is the only ARC-0001 code that gets a
                // dedicated JSON-RPC slot; everything else (4200/4201/4300) is
                // structurally a bad request.
                const code =
                    (e as { code?: number }).code === 4100
                        ? JsonRpcErrorCode.Unauthorized
                        : JsonRpcErrorCode.InvalidParams
                sendErrorToWebview(
                    message.id,
                    code,
                    e as Error,
                    webview,
                    security,
                )
                // The dApp gets the protocol message above; the user gets
                // localized copy, with the raw detail logged (and appended
                // only when config.debugEnabled).
                showError(e, t('errors.signing.title'))
            }
        },
        [
            webview,
            hasRequiredParams,
            resolveSignRequest,
            enqueueSignRequest,
            showError,
            t,
        ],
    )
}
