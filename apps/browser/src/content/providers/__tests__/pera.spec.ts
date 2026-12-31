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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    DAPP_PAGE_TIMEOUT_MS,
    JsonRpcErrorCode,
} from '@perawallet/wallet-core-browser-runtime'
import { PeraProviderError, pageProvider, type PeraProvider } from '../pera'

type Send = (method: string, params?: unknown) => Promise<unknown>

// `window.pera` can't be redefined, so each install gets its own page.
const installOn = (send: Send, page: object = {}) => {
    vi.stubGlobal('window', page)
    const notify = pageProvider.install(send)
    return { pera: (page as { pera: PeraProvider }).pera, notify }
}

describe('window.pera provider', () => {
    let send = vi.fn<Send>()
    beforeEach(() => {
        send = vi.fn<Send>().mockResolvedValue({
            accounts: [],
            network: 'mainnet',
        })
    })
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('exposes a frozen provider with the versioned method set', () => {
        const { pera } = installOn(send)

        expect(pera.version).toBe('1')
        expect(Object.isFrozen(pera)).toBe(true)
        for (const method of [
            'connect',
            'disconnect',
            'getAddresses',
            'getEmptySignatures',
            'signTransactions',
            'signData',
            'on',
        ] as const) {
            expect(typeof pera[method]).toBe('function')
        }
    })

    it('connect sends its options and resolves with the result', async () => {
        const { pera } = installOn(send)

        await expect(pera.connect({ name: 'Test' })).resolves.toEqual({
            accounts: [],
            network: 'mainnet',
        })
        expect(send).toHaveBeenCalledWith('connect', { name: 'Test' })
    })

    it('coalesces concurrent connect() calls into a single request', async () => {
        const { pera } = installOn(send)

        const [first, second] = await Promise.all([
            pera.connect(),
            pera.connect(),
        ])
        expect(send).toHaveBeenCalledTimes(1)
        expect(first).toBe(second)

        // The slot clears once settled, so a later connect() is a fresh request.
        await pera.connect()
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('releases the coalesced connect slot when the shared call rejects', async () => {
        const { pera } = installOn(send)
        send.mockRejectedValueOnce(
            new PeraProviderError(JsonRpcErrorCode.UserRejected, 'no'),
        )

        await expect(
            Promise.all([pera.connect(), pera.connect()]),
        ).rejects.toMatchObject({ code: JsonRpcErrorCode.UserRejected })
        expect(send).toHaveBeenCalledTimes(1)

        // A rejection must not wedge the slot: the dApp retries after the user
        // declines, and every later connect() would otherwise get the dead
        // promise back forever.
        await expect(pera.connect()).resolves.toEqual({
            accounts: [],
            network: 'mainnet',
        })
        expect(send).toHaveBeenCalledTimes(2)
    })

    it('signTransactions maps to requestTransactionSigning with { txns, opts }', async () => {
        const { pera } = installOn(send)

        await pera.signTransactions([{ txn: 'AA==' }], { message: 'm' })

        expect(send).toHaveBeenCalledWith('requestTransactionSigning', {
            txns: [{ txn: 'AA==' }],
            opts: { message: 'm' },
        })
    })

    it('getEmptySignatures sends its options, or an empty object, as params', async () => {
        const { pera } = installOn(send)

        await pera.getEmptySignatures({ network: 'mainnet' })
        await pera.getEmptySignatures()

        expect(send.mock.calls).toEqual([
            ['getEmptySignatures', { network: 'mainnet' }],
            ['getEmptySignatures', {}],
        ])
    })

    it('signData maps to requestDataSigning with the payload as params', async () => {
        const { pera } = installOn(send)
        const payload = { data: [{ signer: 'A', data: 'aGk=' }] }

        await pera.signData(payload)

        expect(send).toHaveBeenCalledWith('requestDataSigning', payload)
    })

    it('dispatches notifications to on() listeners and lets them unsubscribe', () => {
        const { pera, notify } = installOn(send)
        const onDisconnect = vi.fn()
        const onNetwork = vi.fn()
        const off = pera.on('disconnect', onDisconnect)
        pera.on('networkChanged', onNetwork)

        notify({
            jsonrpc: '2.0',
            method: 'networkChanged',
            params: { network: 'testnet' },
        })
        notify({ jsonrpc: '2.0', method: 'disconnect', params: {} })
        off()
        notify({ jsonrpc: '2.0', method: 'disconnect', params: {} })

        expect(onNetwork).toHaveBeenCalledWith({ network: 'testnet' })
        expect(onDisconnect).toHaveBeenCalledTimes(1)
    })

    it('keeps delivering a notification after a listener throws', () => {
        const { pera, notify } = installOn(send)
        const thrower = vi.fn(() => {
            throw new Error('page listener blew up')
        })
        const next = vi.fn()
        pera.on('accountsChanged', thrower)
        pera.on('accountsChanged', next)

        notify({
            jsonrpc: '2.0',
            method: 'accountsChanged',
            params: { accounts: [] },
        })

        expect(thrower).toHaveBeenCalledTimes(1)
        expect(next).toHaveBeenCalledWith({ accounts: [] })
    })

    it('leaves another extension’s window.pera in place', () => {
        const other = { version: 'theirs' }
        const page = {}
        Object.defineProperty(page, 'pera', { value: other })

        const { pera } = installOn(send, page)

        expect(pera).toBe(other)
    })

    it('answers bridge failures in JSON-RPC codes', () => {
        expect(pageProvider.errorCodes).toEqual({
            unauthorized: JsonRpcErrorCode.Unauthorized,
            invalidParams: JsonRpcErrorCode.InvalidParams,
            unreachable: JsonRpcErrorCode.RequestTimedOut,
            timedOut: JsonRpcErrorCode.RequestTimedOut,
        })
    })

    it('rejects with a PeraProviderError carrying code, message and data', () => {
        const error = pageProvider.toError(-32_001, 'no', { a: 1 })

        expect(error).toBeInstanceOf(PeraProviderError)
        expect(error).toMatchObject({
            name: 'PeraProviderError',
            code: -32_001,
            message: 'no',
            data: { a: 1 },
        })
    })

    it('waits the same backstop for every method', () => {
        for (const method of ['connect', 'eth_sendTransaction']) {
            expect(pageProvider.timeoutMs(method)).toBe(DAPP_PAGE_TIMEOUT_MS)
        }
    })
})
