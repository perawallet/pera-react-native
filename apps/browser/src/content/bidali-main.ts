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

// MAIN-world bridge for the Bidali gift-card webview. Native injects the
// equivalent surface via react-native-webview injectedJavaScript
// (buildBidaliProviderJS in useBidaliTransport.ts — the authoritative
// reference this file mirrors); on web a content script is the only way to
// install page-visible globals. Inert without the extension-stamped bridge
// token: this script also matches regular *.bidali.com tabs (all_frames, no
// iframe) where no bridge host exists on the other side. Reuses the exact
// handshake preamble discover-main.ts runs, via the shared
// connectWebviewMainChannel helper (webview-main-channel.ts).
import type { Nullable, Maybe } from '@perawallet/wallet-core-shared'
import { BIDALI_BALANCES_PARAM, BIDALI_CURRENCIES_PARAM } from './bidali-params'
import { connectWebviewMainChannel } from './webview-main-channel'

const parseCurrencies = (raw: Nullable<string>): string[] => {
    if (!raw) return []
    try {
        const parsed: unknown = JSON.parse(raw)
        return Array.isArray(parsed)
            ? parsed.filter(
                  (currency): currency is string =>
                      typeof currency === 'string',
              )
            : []
    } catch {
        return []
    }
}

const parseBalances = (raw: Nullable<string>): Record<string, string> => {
    if (!raw) return {}
    try {
        const parsed: unknown = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, string>
        }
        return {}
    } catch {
        return {}
    }
}

// Both read before connecting: the relay scrubs the URL as soon as the
// handshake reaches it.
const searchParams = new URLSearchParams(window.location.search)
const fragmentParams = new URLSearchParams(window.location.hash.slice(1))
const mainChannel = connectWebviewMainChannel('bidali')

if (mainChannel) {
    const { relay } = mainChannel

    // Mirrors native's sendRPC helper (buildBidaliProviderJS in
    // useBidaliTransport.ts) exactly, including the 'bidali-'-prefixed id:
    // Bidali's own page script (and the native handleMessage counterpart)
    // expects this envelope shape regardless of host.
    const sendRPC = (method: string, params: unknown): void => {
        relay({
            jsonrpc: '2.0',
            method,
            params,
            // oxlint-disable-next-line no-restricted-properties -- the id only routes the reply; the relay channel is what stops forgery
            id: `bidali-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        })
    }

    window.bidaliProvider = {
        key: searchParams.get('key') ?? '',
        name: 'perawallet',
        paymentCurrencies: parseCurrencies(
            searchParams.get(BIDALI_CURRENCIES_PARAM),
        ),
        balances: parseBalances(fragmentParams.get(BIDALI_BALANCES_PARAM)),

        onPaymentRequest: (req: unknown) => {
            if (req == null || typeof req !== 'object') return
            const request = req as Record<string, unknown>
            sendRPC('bidaliPaymentRequest', {
                address: request.address,
                amount: request.amount,
                protocol: request.protocol || request.currencyProtocol,
                extraId: request.extraId,
                chargeId: request.chargeId,
                description: request.description,
            })
        },

        openUrl: (urlOrObj: unknown) => {
            const url =
                typeof urlOrObj === 'object' && urlOrObj !== null
                    ? (urlOrObj as Record<string, unknown>).url
                    : urlOrObj
            if (typeof url !== 'string') return
            if (!url.startsWith('http://') && !url.startsWith('https://')) {
                return
            }
            sendRPC('openUrl', { url })
        },
    }

    // Host → page direction: bidali-events.web.ts posts this exact,
    // deliberately id-less fire-and-forget notification onto the same
    // window — never attempt request/response correlation on it.
    // NOTE the source check below only excludes OTHER frames — it does not
    // authenticate the relay: page scripts share this realm and can forge the
    // message. That is safe today only because paymentSent/paymentCancelled
    // are callbacks the page itself assigns (forging them grants the page
    // nothing it can't already call directly). Do not extend this listener
    // with anything that carries security weight.
    window.addEventListener('message', event => {
        if (event.source !== window) return
        const data = event.data as Maybe<{
            jsonrpc?: unknown
            method?: unknown
            params?: unknown
        }>
        if (
            !data ||
            data.jsonrpc !== '2.0' ||
            data.method !== 'bidaliEvent' ||
            typeof data.params !== 'object' ||
            data.params === null
        ) {
            return
        }
        const bidaliEvent = (data.params as Record<string, unknown>).event
        if (bidaliEvent === 'paymentSent') {
            window.bidaliProvider?.paymentSent?.()
        } else if (bidaliEvent === 'paymentCancelled') {
            window.bidaliProvider?.paymentCancelled?.()
        }
    })
}

export {}
