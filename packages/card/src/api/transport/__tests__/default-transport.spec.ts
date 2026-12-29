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

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { baanxDirectRequest, queryClient, buildIntegrityHeadersWhenReady } =
    vi.hoisted(() => ({
        baanxDirectRequest: vi.fn(),
        queryClient: vi.fn(),
        buildIntegrityHeadersWhenReady: vi.fn(),
    }))

vi.mock('ky', () => ({
    isHTTPError: (error: unknown): boolean =>
        typeof error === 'object' && error !== null && 'response' in error,
}))
vi.mock('../baanx-client', () => ({ baanxDirectRequest }))
vi.mock('@perawallet/wallet-core-shared', () => ({ queryClient }))
vi.mock('@perawallet/wallet-core-app-integrity', () => ({
    buildIntegrityHeadersWhenReady,
}))

import {
    defaultTransport,
    setRefreshHandler,
    setSessionLostHandler,
} from '../default-transport'

const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

const ok = { data: { ok: true }, status: 200, statusText: 'OK' }
const unauthorized = { response: { status: 401 } }

describe('defaultTransport', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        setRefreshHandler(null)
        setSessionLostHandler(null)
        buildIntegrityHeadersWhenReady.mockResolvedValue({})
    })

    it('routes direct requests to the Baanx client', async () => {
        baanxDirectRequest.mockResolvedValue(ok)

        const res = await defaultTransport.request({
            scope: ALGORAND_MAINNET,
            method: 'GET',
            path: '/v1/card/status',
        })

        expect(res).toEqual(ok)
        expect(baanxDirectRequest).toHaveBeenCalledTimes(1)
        expect(queryClient).not.toHaveBeenCalled()
    })

    it('routes proxy requests through the pera backend', async () => {
        queryClient.mockResolvedValue(ok)

        await defaultTransport.request({
            route: 'proxy',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            path: '/v1/auth/oauth/token',
            data: { grant_type: 'refresh_token' },
        })

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                backend: 'pera',
                scope: ALGORAND_TESTNET,
                url: '/v1/auth/oauth/token',
                method: 'POST',
            }),
        )
        expect(baanxDirectRequest).not.toHaveBeenCalled()
    })

    it('forwards timeoutMs to the pera client as the request timeout on the proxy route', async () => {
        queryClient.mockResolvedValue(ok)

        await defaultTransport.request({
            route: 'proxy',
            scope: ALGORAND_TESTNET,
            method: 'POST',
            path: '/api/v3/baanx/escrow-card',
            timeoutMs: 60_000,
        })

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({ timeout: 60_000 }),
        )
    })

    it('applies the integrity policy to proxy calls', async () => {
        queryClient.mockResolvedValue(ok)
        buildIntegrityHeadersWhenReady.mockResolvedValue({
            'x-app-integrity-token': 'attestation-token',
        })

        await defaultTransport.request({
            route: 'proxy',
            scope: ALGORAND_TESTNET,
            method: 'GET',
            path: '/api/v3/baanx/oauth/initiate',
        })

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: { 'x-app-integrity-token': 'attestation-token' },
            }),
        )
    })

    it('keeps integrity headers off direct Baanx calls', async () => {
        baanxDirectRequest.mockResolvedValue(ok)
        buildIntegrityHeadersWhenReady.mockResolvedValue({
            'x-app-integrity-token': 'attestation-token',
        })

        await defaultTransport.request({
            scope: ALGORAND_MAINNET,
            method: 'GET',
            path: '/v1/card/status',
        })

        expect(buildIntegrityHeadersWhenReady).not.toHaveBeenCalled()
        expect(baanxDirectRequest).toHaveBeenCalledWith(
            expect.not.objectContaining({ headers: expect.anything() }),
        )
    })

    it('lets per-request headers win over the integrity defaults', async () => {
        queryClient.mockResolvedValue(ok)
        buildIntegrityHeadersWhenReady.mockResolvedValue({
            'x-app-integrity-token': 'attestation-token',
        })

        await defaultTransport.request({
            route: 'proxy',
            scope: ALGORAND_TESTNET,
            method: 'GET',
            path: '/api/v3/baanx/oauth/initiate',
            headers: { 'x-app-integrity-token': 'explicit-token' },
        })

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                headers: { 'x-app-integrity-token': 'explicit-token' },
            }),
        )
    })

    it('refreshes once and retries on a 401 for authenticated calls', async () => {
        baanxDirectRequest
            .mockRejectedValueOnce(unauthorized)
            .mockResolvedValueOnce(ok)
        const refresh = vi.fn().mockResolvedValue(true)
        setRefreshHandler(refresh)

        const res = await defaultTransport.request({
            scope: ALGORAND_MAINNET,
            method: 'GET',
            path: '/v1/card/status',
            authenticated: true,
        })

        expect(res).toEqual(ok)
        expect(refresh).toHaveBeenCalledTimes(1)
        expect(refresh).toHaveBeenCalledWith(ALGORAND_MAINNET)
        expect(baanxDirectRequest).toHaveBeenCalledTimes(2)
    })

    it('surfaces the 401 when refresh cannot produce a token', async () => {
        baanxDirectRequest.mockRejectedValue(unauthorized)
        const refresh = vi.fn().mockResolvedValue(false)
        setRefreshHandler(refresh)

        await expect(
            defaultTransport.request({
                scope: ALGORAND_MAINNET,
                method: 'GET',
                path: '/v1/card/status',
                authenticated: true,
            }),
        ).rejects.toBe(unauthorized)
        expect(refresh).toHaveBeenCalledTimes(1)
        expect(baanxDirectRequest).toHaveBeenCalledTimes(1)
    })

    it('drops the session when the retry after a successful refresh is still a 401', async () => {
        baanxDirectRequest.mockRejectedValue(unauthorized)
        setRefreshHandler(vi.fn().mockResolvedValue(true))
        const sessionLost = vi.fn().mockResolvedValue(undefined)
        setSessionLostHandler(sessionLost)

        await expect(
            defaultTransport.request({
                scope: ALGORAND_MAINNET,
                method: 'GET',
                path: '/v1/user',
                authenticated: true,
            }),
        ).rejects.toBe(unauthorized)
        expect(baanxDirectRequest).toHaveBeenCalledTimes(2)
        expect(sessionLost).toHaveBeenCalledExactlyOnceWith(ALGORAND_MAINNET)
    })

    it('keeps the session when the retry after a refresh fails for another reason', async () => {
        const serverError = { response: { status: 500 } }
        baanxDirectRequest
            .mockRejectedValueOnce(unauthorized)
            .mockRejectedValueOnce(serverError)
        setRefreshHandler(vi.fn().mockResolvedValue(true))
        const sessionLost = vi.fn().mockResolvedValue(undefined)
        setSessionLostHandler(sessionLost)

        await expect(
            defaultTransport.request({
                scope: ALGORAND_MAINNET,
                method: 'GET',
                path: '/v1/user',
                authenticated: true,
            }),
        ).rejects.toBe(serverError)
        expect(sessionLost).not.toHaveBeenCalled()
    })

    it('does not refresh on a 401 from a pre-auth direct call', async () => {
        // Login, OTP, and the refresh exchange itself run without the
        // keystore Bearer — refreshing can't help, and for the refresh call
        // it would recurse.
        baanxDirectRequest.mockRejectedValue(unauthorized)
        const refresh = vi.fn().mockResolvedValue(true)
        setRefreshHandler(refresh)

        await expect(
            defaultTransport.request({
                scope: ALGORAND_MAINNET,
                method: 'POST',
                path: '/v1/auth/oauth/token',
                data: { grant_type: 'refresh_token' },
            }),
        ).rejects.toBe(unauthorized)
        expect(refresh).not.toHaveBeenCalled()
        expect(baanxDirectRequest).toHaveBeenCalledTimes(1)
    })

    it('does not refresh on a proxy 401', async () => {
        queryClient.mockRejectedValue(unauthorized)
        const refresh = vi.fn().mockResolvedValue(true)
        setRefreshHandler(refresh)

        await expect(
            defaultTransport.request({
                route: 'proxy',
                scope: ALGORAND_MAINNET,
                method: 'POST',
                path: '/v1/auth/oauth/token',
            }),
        ).rejects.toBe(unauthorized)
        expect(refresh).not.toHaveBeenCalled()
    })

    it('does not retry a 401 when no refresh handler is set', async () => {
        baanxDirectRequest.mockRejectedValue(unauthorized)

        await expect(
            defaultTransport.request({
                scope: ALGORAND_MAINNET,
                method: 'GET',
                path: '/v1/card/status',
                authenticated: true,
            }),
        ).rejects.toBe(unauthorized)
        expect(baanxDirectRequest).toHaveBeenCalledTimes(1)
    })
})
