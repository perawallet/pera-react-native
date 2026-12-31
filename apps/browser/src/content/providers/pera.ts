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
    type DAPP_NOTIFICATIONS,
    DAPP_PAGE_TIMEOUT_MS,
    DAPP_PROVIDER_VERSION,
    JsonRpcErrorCode,
    type DappMethod,
} from '@perawallet/wallet-core-browser-runtime'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { PageProvider, PageProviderSend } from '../page-provider'

// MAIN-world window.pera. No chrome.* here: requests go out through the bridge
// in inject-main.ts.

export type PeraAccount = { address: string; name: string }
export type PeraConnectOptions = {
    name?: string
    description?: string
    icons?: string[]
    network?: string
}
/** Address to base64 empty signature; see {@link PeraConnectResult}. */
export type PeraEmptySignatures = Record<string, string>
export type PeraConnectResult = {
    accounts: PeraAccount[]
    network: string
    /**
     * Address to base64 msgpack `SignedTransaction` minus `txn`, per use-wallet's
     * empty-signature spec. An address left out is of unknown account type.
     */
    emptySignatures: PeraEmptySignatures
}
export type PeraEvent = keyof typeof DAPP_NOTIFICATIONS
export type PeraSignTransactionsItem = {
    txn: string
    signers?: string[]
    authAddr?: string
    msig?: unknown
    stxn?: string
    message?: string
}
export type PeraProvider = {
    readonly version: typeof DAPP_PROVIDER_VERSION
    connect(options?: PeraConnectOptions): Promise<PeraConnectResult>
    disconnect(): Promise<void>
    getAddresses(): Promise<PeraAccount[]>
    /** `network` is refused unless it is the wallet's current one. */
    getEmptySignatures(options?: {
        network?: string
    }): Promise<PeraEmptySignatures>
    signTransactions(
        txns: PeraSignTransactionsItem[],
        opts?: { message?: string },
    ): Promise<Nullable<string>[]>
    signData(payload: unknown): Promise<string[]>
    on(event: PeraEvent, handler: (params: unknown) => void): () => void
}

declare global {
    interface Window {
        pera: PeraProvider
    }
}

export class PeraProviderError extends Error {
    readonly code: number
    readonly data?: unknown
    constructor(code: number, message: string, data?: unknown) {
        super(message)
        this.name = 'PeraProviderError'
        this.code = code
        this.data = data
    }
}

type Listeners = Map<string, Set<(params: unknown) => void>>

const createPeraProvider = (
    sendRpc: PageProviderSend,
    listeners: Listeners,
): PeraProvider => {
    const send = (method: DappMethod, params?: unknown): Promise<unknown> =>
        sendRpc(method, params)

    // The wallet claims a per-origin connect slot synchronously, so a second
    // concurrent connect() would be refused with InvalidRequest — including when
    // the origin is already connected. React StrictMode's double-invoke makes that
    // a routine call pattern, so share one in-flight promise instead.
    let connectInFlight: Nullable<Promise<PeraConnectResult>> = null

    const connect = (
        options?: PeraConnectOptions,
    ): Promise<PeraConnectResult> => {
        if (connectInFlight) return connectInFlight
        const inFlight = send(
            'connect',
            options ?? {},
        ) as Promise<PeraConnectResult>
        connectInFlight = inFlight
        const release = () => {
            if (connectInFlight === inFlight) connectInFlight = null
        }
        inFlight.then(release, release)
        return inFlight
    }

    return Object.freeze<PeraProvider>({
        version: DAPP_PROVIDER_VERSION,
        connect,
        disconnect: () => send('disconnect').then(() => undefined),
        getAddresses: () => send('getAddresses') as Promise<PeraAccount[]>,
        getEmptySignatures: options =>
            send(
                'getEmptySignatures',
                options ?? {},
            ) as Promise<PeraEmptySignatures>,
        signTransactions: (txns, opts) =>
            send(
                'requestTransactionSigning',
                opts === undefined ? { txns } : { txns, opts },
            ) as Promise<Nullable<string>[]>,
        signData: payload =>
            send('requestDataSigning', payload) as Promise<string[]>,
        on: (event, handler) => {
            const set = listeners.get(event) ?? new Set()
            set.add(handler)
            listeners.set(event, set)
            return () => {
                set.delete(handler)
            }
        },
    })
}

export const pageProvider: PageProvider = {
    errorCodes: {
        unauthorized: JsonRpcErrorCode.Unauthorized,
        invalidParams: JsonRpcErrorCode.InvalidParams,
        unreachable: JsonRpcErrorCode.RequestTimedOut,
        timedOut: JsonRpcErrorCode.RequestTimedOut,
    },
    toError: (code, message, data) =>
        new PeraProviderError(code, message, data),
    timeoutMs: () => DAPP_PAGE_TIMEOUT_MS,
    install: send => {
        const listeners: Listeners = new Map()
        try {
            Object.defineProperty(window, 'pera', {
                value: createPeraProvider(send, listeners),
                writable: false,
                configurable: false,
                enumerable: true,
            })
        } catch {
            // Another extension got here first with a non-configurable
            // window.pera, so its provider wins.
        }
        return notification => {
            listeners.get(notification.method)?.forEach(handler => {
                try {
                    handler(notification.params)
                } catch {
                    // A page listener's throw must not break delivery to the others.
                }
            })
        }
    },
}
