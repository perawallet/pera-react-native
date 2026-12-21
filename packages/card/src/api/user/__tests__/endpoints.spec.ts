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

const { request } = vi.hoisted(() => ({ request: vi.fn() }))

vi.mock('ky', () => {
    class HTTPError extends Error {
        response: { status: number }
        constructor(status: number) {
            super('http-error')
            this.response = { status }
        }
    }
    return { HTTPError }
})
vi.mock('../../transport', () => ({ getCardTransport: () => ({ request }) }))
// Spread the real module: the schemas under test pull runtime helpers
// (httpsUrlSchema) from it at module-eval time, so a wholesale mock breaks the
// import rather than the assertion.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    toEnumValue: (
        enumObject: Record<string, string>,
        value: unknown,
        fallback: string,
    ) =>
        typeof value === 'string' && Object.values(enumObject).includes(value)
            ? value
            : fallback,
}))

import { HTTPError } from 'ky'
import { fetchUser, fetchVerificationSession, setUserTaxId } from '../endpoints'
import { CardVerificationUnavailableError } from '../../verification-session'

const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

describe('user endpoints', () => {
    beforeEach(() => vi.clearAllMocks())

    it('fetches and maps the user', async () => {
        request.mockResolvedValue({
            data: { id: 'u1', verificationState: 'VERIFIED' },
        })

        const user = await fetchUser({ scope: ALGORAND_MAINNET })

        expect(user?.id).toBe('u1')
        expect(user?.verificationState).toBe('VERIFIED')
        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'GET', path: '/v1/user' }),
        )
    })

    it('returns null when there is no user (404)', async () => {
        request.mockRejectedValue(new HTTPError(404))

        expect(await fetchUser({ scope: ALGORAND_MAINNET })).toBeNull()
    })

    it('returns null on a validation error', async () => {
        request.mockResolvedValue({ data: { id: 123 } })

        expect(await fetchUser({ scope: ALGORAND_MAINNET })).toBeNull()
    })

    it('rethrows non-404 HTTP errors', async () => {
        request.mockRejectedValue(new HTTPError(500))

        await expect(
            fetchUser({ scope: ALGORAND_MAINNET }),
        ).rejects.toBeInstanceOf(HTTPError)
    })

    it('fetches the KYC verification session via GET', async () => {
        request.mockResolvedValue({
            data: { sessionUrl: 'https://kyc.example/session' },
        })

        const session = await fetchVerificationSession({
            scope: ALGORAND_MAINNET,
        })

        expect(session.sessionUrl).toBe('https://kyc.example/session')
        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'GET',
                path: '/v1/user/verification',
            }),
        )
    })

    it('asks again while Baanx is still preparing the KYC link', async () => {
        vi.useFakeTimers()
        request
            .mockResolvedValueOnce({
                data: { sessionUrl: null },
                status: 202,
                retryAfterMs: 3000,
            })
            .mockResolvedValueOnce({
                data: { sessionUrl: 'https://kyc.example/session' },
                status: 200,
            })
        const onPending = vi.fn()

        const session = fetchVerificationSession({
            scope: ALGORAND_MAINNET,
            onPending,
        })
        await vi.advanceTimersByTimeAsync(3000)

        await expect(session).resolves.toEqual({
            sessionUrl: 'https://kyc.example/session',
        })
        expect(request).toHaveBeenCalledTimes(2)
        expect(onPending).toHaveBeenCalledTimes(1)
        vi.useRealTimers()
    })

    it("reports a 409 as a refused session, with Baanx's reason", async () => {
        const conflict = Object.assign(new HTTPError(409), {
            data: { message: 'User verification is already in progress' },
        })
        request.mockRejectedValue(conflict)

        const session = fetchVerificationSession({ scope: ALGORAND_MAINNET })

        await expect(session).rejects.toBeInstanceOf(
            CardVerificationUnavailableError,
        )
        await expect(session).rejects.toMatchObject({
            reason: 'User verification is already in progress',
        })
    })

    it('passes any other failure through untouched', async () => {
        const failure = new HTTPError(500)
        request.mockRejectedValue(failure)

        await expect(
            fetchVerificationSession({ scope: ALGORAND_MAINNET }),
        ).rejects.toBe(failure)
    })

    it('stores a TIN with its country via an authenticated PATCH', async () => {
        request.mockResolvedValue({ data: { success: true } })

        await setUserTaxId({
            scope: ALGORAND_MAINNET,
            input: { tin: 'DE123', tinCountry: 'DE' },
        })

        expect(request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PATCH',
                path: '/v1/user/tax-id',
                authenticated: true,
                data: { tin: 'DE123', tinCountry: 'DE' },
            }),
        )
    })
})
