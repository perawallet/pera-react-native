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

import {
    EIP1193_ERROR_CODE,
    EIP1193_METHOD,
    EIP1193_SIGNING_METHODS,
    JsonRpcErrorCode,
    isJsonRpcRequest,
    jsonRpcError,
    type JsonRpcNotification,
    type JsonRpcRequest,
    type JsonRpcResponse,
} from '@perawallet/wallet-core-dapp/wire'
import { isWithinDappPayloadBounds } from '@perawallet/wallet-core-dapp/bounds'
import type {
    DappRequestContext,
    DappRespond,
    DappTransport,
} from '@perawallet/wallet-core-dapp'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    deliverableOrigin,
    safeOrigin,
    type WebviewRecipient,
} from '../hooks/handlers-shared'
import type { UndeliveredReplyKind } from '../hooks/useUndeliveredReplyStore'
import { createReplyReceipt } from './replyReceipts'
import { webViewScript, type WebViewScript } from './webViewScript'

/** The page-side function native calls with a JSON-RPC response or notification. */
export const EIP1193_DELIVER_GLOBAL = '__peraEip1193Deliver'

const MAX_PAGE_ICONS = 8
const MAX_PAGE_ICON_URL_LENGTH = 2048

export type Eip1193PageMessage = {
    provider: 'eip1193'
    token: string
    hasUserActivation: boolean
    request: JsonRpcRequest
    /** Icon links the page lists for itself; sent on connect requests only. */
    icons?: string[]
}

export const isEip1193PageMessage = (
    data: unknown,
): data is Eip1193PageMessage => {
    if (typeof data !== 'object' || data === null) return false
    const message = data as Record<string, unknown>
    return (
        message.provider === 'eip1193' &&
        typeof message.token === 'string' &&
        typeof message.hasUserActivation === 'boolean' &&
        isJsonRpcRequest(message.request) &&
        (message.icons === undefined ||
            (Array.isArray(message.icons) &&
                message.icons.every(icon => typeof icon === 'string')))
    )
}

export type WebViewDappPage = {
    currentUrl: () => string
    inject: (script: WebViewScript) => void
    reportAnswer: (
        kind: UndeliveredReplyKind,
        delivered: Promise<boolean>,
    ) => void
}

export type WebViewDappTransport = DappTransport & {
    attach: (page: WebViewDappPage) => () => void
    receive: (
        page: WebViewDappPage,
        message: Eip1193PageMessage,
        recipient: WebviewRecipient,
    ) => void
    /**
     * Injected rather than imported: the security store runs `guardedPersist`
     * at import, which would load it into every importer of this module.
     */
    bindLockState: (isLocked: () => boolean) => void
}

type RequestListener = Parameters<DappTransport['onRequest']>[0]

const guardedDeliverScript = (
    origin: string,
    message: JsonRpcResponse | JsonRpcNotification,
): WebViewScript =>
    webViewScript`if (location.origin === ${origin}) { var deliver = window[${EIP1193_DELIVER_GLOBAL}]; if (deliver) { deliver(${message}); } }true;`

const receiptedDeliverScript = (
    origin: string,
    message: JsonRpcResponse,
    receipt: string,
): WebViewScript =>
    webViewScript`if (location.origin === ${origin}) { try { var deliver = window[${EIP1193_DELIVER_GLOBAL}]; if (deliver) { deliver(${message}); } } finally { window.ReactNativeWebView.postMessage(${receipt}); } }true;`

// A result for one of these follows the person's approval. An asset watch signs
// nothing.
const approvalKindOf = (method: string): Optional<UndeliveredReplyKind> => {
    if (method === EIP1193_METHOD.sendTransaction) return 'transactionSent'
    if (method === EIP1193_METHOD.watchAsset) return undefined
    return EIP1193_SIGNING_METHODS.includes(method) ? 'signature' : undefined
}

// Only https pages are served: the origin is also the connection's identity,
// so a plaintext page must not be able to hold or reuse a site's grant.
const httpsOriginOf = (url: string): Nullable<string> => {
    const origin = safeOrigin(url)
    return origin?.startsWith('https://') ? origin : null
}

export const createWebViewDappTransport = (): WebViewDappTransport => {
    const pages = new Set<WebViewDappPage>()
    let listener: Nullable<RequestListener> = null
    // Locked until a source is bound, so an unwired transport reveals nothing.
    let isLocked = (): boolean => true

    const attach = (page: WebViewDappPage): (() => void) => {
        pages.add(page)
        return () => {
            pages.delete(page)
        }
    }

    const refuse = (
        page: WebViewDappPage,
        request: JsonRpcRequest,
        sourceUrl: string,
        code: number,
        message: string,
    ): void => {
        logger.debug('[eip1193] request rejected', {
            method: request.method,
            code,
            message,
        })
        // The asker's own origin, http included, so an http page hears why.
        const origin = deliverableOrigin('eip1193 refusal', { sourceUrl })
        if (!origin) return
        page.inject(
            guardedDeliverScript(
                origin,
                jsonRpcError(request.id, code, message),
            ),
        )
    }

    const receive: WebViewDappTransport['receive'] = (
        page,
        message,
        recipient,
    ) => {
        const { request } = message
        const sourceUrl = recipient.sourceUrl ?? ''
        const origin = httpsOriginOf(sourceUrl)
        if (!origin) {
            refuse(
                page,
                request,
                sourceUrl,
                EIP1193_ERROR_CODE.unauthorized,
                'Pera serves only secure pages',
            )
            return
        }
        if (!isWithinDappPayloadBounds(request)) {
            refuse(
                page,
                request,
                sourceUrl,
                JsonRpcErrorCode.InvalidParams,
                'The request is too large',
            )
            return
        }
        if (!listener) {
            refuse(
                page,
                request,
                sourceUrl,
                EIP1193_ERROR_CODE.disconnected,
                'The wallet is not ready',
            )
            return
        }
        const ctx: DappRequestContext = {
            origin,
            hasUserActivation: message.hasUserActivation,
            isWalletLocked: isLocked(),
            ...(message.icons
                ? {
                      pageIcons: message.icons
                          .filter(
                              icon => icon.length <= MAX_PAGE_ICON_URL_LENGTH,
                          )
                          .slice(0, MAX_PAGE_ICONS),
                  }
                : {}),
        }
        // The handler logs a rejection; an answer for a page that has
        // navigated away is dropped here rather than injected.
        const respond: DappRespond = async (response, details) => {
            const approved =
                'result' in response
                    ? approvalKindOf(request.method)
                    : undefined
            const kind =
                approved && details?.isUnconfirmed
                    ? 'transactionUnknown'
                    : approved
            if (
                !pages.has(page) ||
                !deliverableOrigin('eip1193 answer', recipient)
            ) {
                if (kind) page.reportAnswer(kind, Promise.resolve(false))
                throw new Error('The page is no longer on this origin')
            }
            if (!kind) {
                page.inject(guardedDeliverScript(origin, response))
                return
            }
            const receipt = createReplyReceipt()
            page.reportAnswer(kind, receipt.arrived)
            page.inject(
                receiptedDeliverScript(origin, response, receipt.message),
            )
        }
        listener(ctx, request, respond)
    }

    return {
        attach,
        receive,
        bindLockState: source => {
            isLocked = source
        },
        onRequest: next => {
            listener = next
            return () => {
                if (listener === next) listener = null
            }
        },
        notify: async (origin, notification) => {
            for (const page of pages) {
                if (httpsOriginOf(page.currentUrl()) !== origin) continue
                try {
                    page.inject(guardedDeliverScript(origin, notification))
                } catch (error) {
                    logger.warn('[eip1193] notification never reached a page', {
                        error,
                    })
                }
            }
        },
    }
}

export const webViewDappTransport = createWebViewDappTransport()
