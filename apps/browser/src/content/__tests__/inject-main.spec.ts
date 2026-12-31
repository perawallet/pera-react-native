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

// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
    DAPP_PAGE_TIMEOUT_MS,
    EIP1193_ERROR_CODE,
    JsonRpcErrorCode,
    type JsonRpcNotification,
} from '@perawallet/wallet-core-browser-runtime'
import { DAPP_QUEUED_PAGE_TIMEOUT_MS } from '@perawallet/wallet-core-dapp/wire'
import { CHANNEL_HANDSHAKE_EVENT, CHANNEL_RELAY_READY_EVENT } from '../channel'
import { installPageProviders } from '../inject-main'
import type { PageProvider, PageProviderSend } from '../page-provider'
import { pageProvider as eip1193 } from '../providers/eip1193'
import { pageProvider as pera } from '../providers/pera'

// A plain counter: the install happens once, and vitest clears mock calls
// before each test.
const connectModalWatcher = vi.hoisted(() => ({ installs: 0 }))
vi.mock('../connect-modal-watcher', () => ({
    installConnectModalWatcher: () => {
        connectModalWatcher.installs += 1
    },
}))

type Sent = {
    id: string
    provider: string
    request: {
        jsonrpc: string
        id: string
        method: string
        params?: unknown
    }
}

type EthereumLike = {
    request(args: { method: string; params?: unknown }): Promise<unknown>
    on(event: string, listener: (payload: unknown) => void): unknown
    removeListener(event: string, listener: (payload: unknown) => void): unknown
}

// A third family's provider, which the bridge has never heard of.
let solanaSend: PageProviderSend
const onSolanaNotification = vi.fn<(n: JsonRpcNotification) => void>()
const solana: PageProvider = {
    errorCodes: {
        unauthorized: 1,
        invalidParams: 2,
        unreachable: 3,
        timedOut: 4,
    },
    toError: (code, message) => Object.assign(new Error(message), { code }),
    timeoutMs: () => 1000,
    install: send => {
        solanaSend = send
        return onSolanaNotification
    },
}
const broken: PageProvider = {
    ...solana,
    install: () => {
        throw new Error('this provider cannot install')
    },
}

const respond = (detail: unknown) =>
    window.dispatchEvent(
        new CustomEvent(installPageProviders.__responseEventName, { detail }),
    )

const stubRelay = (
    answer: (sent: Sent) => object | undefined = () => {
        return undefined
    },
) => {
    const sent: Sent[] = []
    const handler = (e: Event) => {
        const detail = (e as CustomEvent).detail as Sent
        sent.push(detail)
        const body = answer(detail)
        if (body === undefined) return
        respond({ id: detail.id, provider: detail.provider, ...body })
    }
    window.addEventListener(installPageProviders.__requestEventName, handler)
    detachers.push(() =>
        window.removeEventListener(
            installPageProviders.__requestEventName,
            handler,
        ),
    )
    return {
        sent,
        notify: (notification: unknown, provider: string) =>
            respond({ provider, notification }),
    }
}
const detachers: Array<() => void> = []

const ethereum = () =>
    (window as unknown as { ethereum: EthereumLike }).ethereum

const callers = {
    pera: () => window.pera.getAddresses(),
    eip1193: () => ethereum().request({ method: 'eth_chainId' }),
    solana: () => solanaSend('connect'),
}

describe('page provider bridge', () => {
    beforeAll(() => {
        installPageProviders({ pera, eip1193, broken, solana })
    })
    afterEach(() => {
        detachers.splice(0).forEach(detach => detach())
        onSolanaNotification.mockClear()
        vi.useRealTimers()
    })

    it('installs the providers after a failing one, and the connect-modal watcher', () => {
        expect(typeof solanaSend).toBe('function')
        expect(connectModalWatcher.installs).toBe(1)
    })

    it.each(Object.entries(callers))(
        'sends a %s call as a JSON-RPC request tagged with that id, and resolves it',
        async (provider, call) => {
            const relay = stubRelay(sent => ({
                response: { jsonrpc: '2.0', id: sent.request.id, result: 'ok' },
            }))

            await expect(call()).resolves.toBe('ok')

            expect(relay.sent).toHaveLength(1)
            expect(relay.sent[0].provider).toBe(provider)
            expect(relay.sent[0].request.jsonrpc).toBe('2.0')
            expect(relay.sent[0].id).toBe(relay.sent[0].request.id)
        },
    )

    it.each([
        ['pera', 'PeraProviderError'],
        ['eip1193', 'Eip1193ProviderError'],
    ] as const)(
        'rejects a %s call with the wallet’s code in a %s',
        async (provider, name) => {
            stubRelay(sent => ({
                response: {
                    jsonrpc: '2.0',
                    id: sent.request.id,
                    error: { code: 4100, message: 'no' },
                },
            }))

            await expect(callers[provider]()).rejects.toMatchObject({
                name,
                code: 4100,
                message: 'no',
            })
        },
    )

    it.each([
        ['pera', 'unauthorized', JsonRpcErrorCode.Unauthorized],
        ['pera', 'unreachable', JsonRpcErrorCode.RequestTimedOut],
        ['eip1193', 'unauthorized', EIP1193_ERROR_CODE.unauthorized],
        ['eip1193', 'unreachable', EIP1193_ERROR_CODE.disconnected],
        ['solana', 'invalidParams', 2],
    ] as const)(
        'rejects a %s call failed as %s with that provider’s code %i',
        async (provider, reason, code) => {
            stubRelay(() => ({ failure: { reason, message: 'why' } }))

            await expect(callers[provider]()).rejects.toMatchObject({
                code,
                message: 'why',
            })
        },
    )

    it.each([
        ['pera', DAPP_PAGE_TIMEOUT_MS, JsonRpcErrorCode.RequestTimedOut],
        ['eip1193', DAPP_PAGE_TIMEOUT_MS, EIP1193_ERROR_CODE.internal],
        ['solana', 1000, 4],
    ] as const)(
        'times a %s call out after %i ms with code %i',
        async (provider, timeoutMs, code) => {
            vi.useFakeTimers()
            stubRelay()
            const outcome = callers[provider]().catch(
                (e: { code: number }) => e.code,
            )

            await vi.advanceTimersByTimeAsync(timeoutMs + 1)

            expect(await outcome).toBe(code)
        },
    )

    it('waits out a queued and reviewed EIP-1193 signing request', async () => {
        vi.useFakeTimers()
        stubRelay()
        const settled = vi.fn()
        void ethereum()
            .request({ method: 'eth_sendTransaction', params: [{}] })
            .catch(settled)

        await vi.advanceTimersByTimeAsync(DAPP_PAGE_TIMEOUT_MS + 1)
        expect(settled).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(
            DAPP_QUEUED_PAGE_TIMEOUT_MS - DAPP_PAGE_TIMEOUT_MS,
        )
        expect(settled).toHaveBeenCalledWith(
            expect.objectContaining({ code: EIP1193_ERROR_CODE.internal }),
        )
    })

    it('keeps each provider’s notifications to its own listeners', () => {
        const relay = stubRelay()
        const peraListener = vi.fn()
        const ethereumListener = vi.fn()
        const off = window.pera.on('accountsChanged', peraListener)
        ethereum().on('accountsChanged', ethereumListener)
        const notification = {
            jsonrpc: '2.0',
            method: 'accountsChanged',
            params: ['0xab'],
        }

        relay.notify(notification, 'eip1193')
        expect(peraListener).not.toHaveBeenCalled()
        expect(ethereumListener).toHaveBeenCalledTimes(1)

        relay.notify(notification, 'pera')
        expect(peraListener).toHaveBeenCalledTimes(1)
        expect(ethereumListener).toHaveBeenCalledTimes(1)

        relay.notify(notification, 'solana')
        expect(onSolanaNotification).toHaveBeenCalledWith(notification)

        for (const unknown of ['unknown', 'broken', 'constructor']) {
            expect(() => relay.notify(notification, unknown)).not.toThrow()
        }
        expect(peraListener).toHaveBeenCalledTimes(1)
        expect(ethereumListener).toHaveBeenCalledTimes(1)
        expect(onSolanaNotification).toHaveBeenCalledTimes(1)

        off()
        ethereum().removeListener('accountsChanged', ethereumListener)
    })

    it('ignores an answer for an unknown id', () => {
        expect(() => {
            respond({
                id: 'nope',
                response: { jsonrpc: '2.0', id: 'nope', result: 1 },
            })
            respond({
                id: 'nope',
                failure: { reason: 'unreachable', message: 'm' },
            })
        }).not.toThrow()
    })

    it('keeps one set of listeners when run twice in a page', () => {
        const again = vi.fn(solana.install)

        installPageProviders({ solana: { ...solana, install: again } })
        const relay = stubRelay()
        relay.notify(
            { jsonrpc: '2.0', method: 'disconnect', params: {} },
            'solana',
        )

        expect(again).not.toHaveBeenCalled()
        expect(onSolanaNotification).toHaveBeenCalledTimes(1)
        expect(connectModalWatcher.installs).toBe(1)
    })

    it('dispatches the handshake again when the relay signals ready', () => {
        const seen: unknown[] = []
        window.addEventListener(CHANNEL_HANDSHAKE_EVENT, e =>
            seen.push((e as CustomEvent).detail),
        )
        window.dispatchEvent(new CustomEvent(CHANNEL_RELAY_READY_EVENT))
        expect(seen).toEqual([
            {
                requestEventName: installPageProviders.__requestEventName,
                responseEventName: installPageProviders.__responseEventName,
            },
        ])
    })
})
