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
    isJsonRpcNotification,
    isJsonRpcResponse,
    type DappProvider,
    type JsonRpcRequest,
    type JsonRpcResponse,
} from '@perawallet/wallet-core-browser-runtime'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    CHANNEL_HANDSHAKE_EVENT,
    CHANNEL_RELAY_READY_EVENT,
    CONNECT_MODAL_PAIR_EVENT,
    type ConnectModalPairDetail,
    type DappBridgeFailure,
    type DappBridgeFailureEnvelope,
    type DappBridgeNotificationEnvelope,
    type DappBridgeRequestEnvelope,
    type DappBridgeResponseEnvelope,
} from './channel'
import { installConnectModalWatcher } from './connect-modal-watcher'
import type { PageNotificationHandler, PageProvider } from './page-provider'

// MAIN-world bridge. No chrome.* here. Installs the page providers it is handed
// (the build's generated entry passes one per included chain family) and carries
// their calls to the isolated relay over per-load-randomized CustomEvents;
// answers and wallet-initiated notifications come back on the response channel,
// tagged with the provider they belong to.

const rand = () => globalThis.crypto.randomUUID().replace(/-/g, '')
const requestEventName = `__pera_req_${rand()}__`
const responseEventName = `__pera_res_${rand()}__`

let installed = false
type Pending = {
    resolve: (value: unknown) => void
    reject: (error: Error) => void
    provider: PageProvider
    timer: ReturnType<typeof setTimeout>
}
const pending = new Map<string, Pending>()
// A Map, because the id on an incoming event can be anything.
const notificationHandlers = new Map<DappProvider, PageNotificationHandler>()

// Dispatches (or re-dispatches) the handshake with this load's fixed channel
// names. Safe to call more than once: the names never change after module
// init, and the relay's first-only guard makes repeat handshakes idempotent.
const dispatchHandshake = (): void => {
    window.dispatchEvent(
        new CustomEvent(CHANNEL_HANDSHAKE_EVENT, {
            detail: { requestEventName, responseEventName },
        }),
    )
}

const take = (id: string): Optional<Pending> => {
    const entry = pending.get(id)
    if (!entry) return undefined
    pending.delete(id)
    clearTimeout(entry.timer)
    return entry
}

const settle = (response: JsonRpcResponse): void => {
    const entry = take(String(response.id))
    if (!entry) return
    if ('error' in response) {
        entry.reject(
            entry.provider.toError(
                response.error.code,
                response.error.message,
                response.error.data,
            ),
        )
    } else {
        entry.resolve(response.result)
    }
}

const fail = (id: string, reason: DappBridgeFailure, message: string): void => {
    const entry = take(id)
    if (!entry) return
    entry.reject(
        entry.provider.toError(entry.provider.errorCodes[reason], message),
    )
}

const sendRpc = (
    providerId: DappProvider,
    provider: PageProvider,
    method: string,
    params: unknown,
): Promise<unknown> =>
    new Promise((resolve, reject) => {
        const id = globalThis.crypto.randomUUID()
        const request: JsonRpcRequest = {
            jsonrpc: '2.0',
            id,
            method,
            ...(params === undefined ? {} : { params }),
        }
        // Backstop only; the wallet's own expiry is shorter and answers first.
        const timer = setTimeout(
            () => fail(id, 'timedOut', 'No response from wallet'),
            provider.timeoutMs(method),
        )
        pending.set(id, { resolve, reject, provider, timer })
        window.dispatchEvent(
            new CustomEvent(requestEventName, {
                detail: {
                    id,
                    provider: providerId,
                    request,
                } satisfies DappBridgeRequestEnvelope,
            }),
        )
    })

const onResponse = (e: Event): void => {
    const detail = (e as CustomEvent).detail as
        | DappBridgeResponseEnvelope
        | DappBridgeFailureEnvelope
        | DappBridgeNotificationEnvelope
    if ('notification' in detail) {
        const { notification, provider } = detail
        if (!isJsonRpcNotification(notification)) return
        notificationHandlers.get(provider)?.(notification)
        return
    }
    if ('failure' in detail) {
        fail(detail.id, detail.failure.reason, detail.failure.message)
        return
    }
    if (isJsonRpcResponse(detail.response)) settle(detail.response)
}

const install = (providers: Readonly<Record<string, PageProvider>>): void => {
    // Idempotent: guards against double-listener registration if the script
    // runs more than once in this world (e.g. re-injection) or is invoked
    // again explicitly (as tests do).
    if (installed) return
    installed = true

    // The relay may register its handshake listener after this dispatch (script
    // order across worlds is not guaranteed); it signals ready and we re-send.
    dispatchHandshake()

    // Forging the ready event gains a page nothing: it can only trigger a
    // redundant re-dispatch of our own fixed names, never alter them, and the
    // relay's first-only guard still blocks a rebind.
    window.addEventListener(CHANNEL_RELAY_READY_EVENT, dispatchHandshake)

    window.addEventListener(responseEventName, onResponse)

    for (const [id, provider] of Object.entries(providers)) {
        try {
            notificationHandlers.set(
                id,
                provider.install((method, params) =>
                    sendRpc(id, provider, method, params),
                ),
            )
        } catch {
            // One provider's failure must not cost the page the others, or the
            // connect-modal hook.
        }
    }

    // Connect-modal hook: offers the extension in a dApp's own QR modal when
    // the dApp's SDK renders no extension row of its own.
    installConnectModalWatcher({
        requestPair: uri => {
            window.dispatchEvent(
                new CustomEvent(CONNECT_MODAL_PAIR_EVENT, {
                    detail: { uri } satisfies ConnectModalPairDetail,
                }),
            )
        },
    })
}

// Test-only introspection of the per-load channel names: production code never
// reads these statics, it closes over requestEventName/responseEventName above.
type PageProviderInstaller = typeof install & {
    __requestEventName: string
    __responseEventName: string
}

export const installPageProviders = install as PageProviderInstaller
installPageProviders.__requestEventName = requestEventName
installPageProviders.__responseEventName = responseEventName
