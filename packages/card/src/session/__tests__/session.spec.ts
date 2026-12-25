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

const {
    secretStore,
    commitSecret,
    removeSecret,
    hasSecret,
    withSecret,
    refreshTokenRequest,
    setRefreshHandler,
    setSessionLostHandler,
    zeroBytes,
} = vi.hoisted(() => {
    const secretStore = new Map<string, string>()
    return {
        secretStore,
        commitSecret: vi.fn(
            async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
                secretStore.set(id, new TextDecoder().decode(bytes))
            },
        ),
        removeSecret: vi.fn(async (id: string) => {
            secretStore.delete(id)
        }),
        hasSecret: vi.fn((id: string) => secretStore.has(id)),
        // Mirrors the real withSecret: runs the handler with the secret bytes,
        // returns null (without invoking the handler) when the secret is absent.
        withSecret: vi.fn(
            async (id: string, handler: (bytes: Uint8Array) => unknown) => {
                const value = secretStore.get(id)
                if (value === undefined) return null
                return handler(new TextEncoder().encode(value))
            },
        ),
        refreshTokenRequest: vi.fn(),
        setRefreshHandler: vi.fn(),
        setSessionLostHandler: vi.fn(),
        zeroBytes: vi.fn(),
    }
})

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret,
    removeSecret,
    hasSecret,
    withSecret,
    zeroBytes,
}))
vi.mock('../../api/auth', () => ({ refreshTokenRequest }))
vi.mock('../../api/transport', () => ({
    setRefreshHandler,
    setSessionLostHandler,
}))

import {
    setCardSession,
    clearCardSession,
    refreshSession,
    hasCardSession,
} from '../session'
import { useCardSessionStore } from '../../store/session-store'

const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

// Registered when the module loads, so it has to be captured before the
// per-test clearAllMocks wipes the call record.
const sessionLostHandler = setSessionLostHandler.mock
    .calls[0][0] as () => Promise<void>

describe('card session', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        secretStore.clear()
        useCardSessionStore.getState().resetState()
    })

    it('stores both tokens in the keystore and flips the auth flag', async () => {
        await setCardSession({ accessToken: 'a', refreshToken: 'r' })

        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-access-token' }),
        )
        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-refresh-token' }),
        )
        expect(useCardSessionStore.getState().isAuthenticated).toBe(true)
    })

    it('does not store a refresh secret when none is provided', async () => {
        await setCardSession({ accessToken: 'a', refreshToken: '' })

        expect(commitSecret).toHaveBeenCalledTimes(1)
        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-access-token' }),
        )
    })

    it('removes a stale refresh secret when the new session has none', async () => {
        // A fallback (refresh-less) session must not leave an earlier
        // session's refresh token behind — refreshSession would otherwise
        // exchange a stale credential against the new access token.
        await setCardSession({ accessToken: 'a1', refreshToken: 'r1' })

        await setCardSession({ accessToken: 'a2', refreshToken: '' })

        expect(removeSecret).toHaveBeenCalledWith('baanx-refresh-token')
        expect(hasSecret('baanx-refresh-token')).toBe(false)
    })

    it('never writes tokens to the persisted session store', async () => {
        await setCardSession({ accessToken: 'super-secret', refreshToken: 'r' })

        const state = useCardSessionStore.getState()
        expect(JSON.stringify(state)).not.toContain('super-secret')
        expect('accessToken' in state).toBe(false)
    })

    it('clears both secrets and resets the auth flag on logout', async () => {
        await setCardSession({ accessToken: 'a', refreshToken: 'r' })

        await clearCardSession()

        expect(removeSecret).toHaveBeenCalledWith('baanx-access-token')
        expect(removeSecret).toHaveBeenCalledWith('baanx-refresh-token')
        expect(useCardSessionStore.getState().isAuthenticated).toBe(false)
    })

    it('reports a live session only while the access token is in the keystore', async () => {
        expect(hasCardSession()).toBe(false)

        await setCardSession({ accessToken: 'a', refreshToken: 'r' })
        expect(hasCardSession()).toBe(true)

        await clearCardSession()
        expect(hasCardSession()).toBe(false)
    })

    it('exchanges the refresh token (read via withSecret) and returns true', async () => {
        secretStore.set('baanx-refresh-token', 'refresh-1')
        refreshTokenRequest.mockResolvedValue({
            accessToken: 'new',
            refreshToken: 'refresh-2',
        })

        const refreshed = await refreshSession(ALGORAND_MAINNET)

        expect(refreshed).toBe(true)
        expect(refreshTokenRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                refreshToken: 'refresh-1',
                scope: ALGORAND_MAINNET,
            }),
        )
        expect(useCardSessionStore.getState().isAuthenticated).toBe(true)
        expect(secretStore.get('baanx-access-token')).toBe('new')
    })

    it('clears the session and returns false when there is no refresh token', async () => {
        const refreshed = await refreshSession(ALGORAND_MAINNET)

        expect(refreshed).toBe(false)
        expect(refreshTokenRequest).not.toHaveBeenCalled()
        expect(useCardSessionStore.getState().isAuthenticated).toBe(false)
    })

    describe('when the exchange fails', () => {
        const httpError = (status: number) =>
            Object.assign(new Error(`status ${status}`), {
                response: { status },
            })

        beforeEach(async () => {
            await setCardSession({ accessToken: 'a1', refreshToken: 'r1' })
        })

        it.each([400, 401])(
            'clears the session when Baanx refuses the token with a %i',
            async status => {
                refreshTokenRequest.mockRejectedValue(httpError(status))

                expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)
                expect(secretStore.size).toBe(0)
                expect(useCardSessionStore.getState().isAuthenticated).toBe(
                    false,
                )
            },
        )

        it.each([
            ['a timeout', new DOMException('timed out', 'TimeoutError')],
            ['a lost connection', new TypeError('Network request failed')],
            ['a 403 from a proxy', httpError(403)],
            ['a rate limit', httpError(429)],
            ['an outage', httpError(503)],
        ])('keeps the session after %s', async (_case, error) => {
            refreshTokenRequest.mockRejectedValue(error)

            expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)
            expect(secretStore.get('baanx-refresh-token')).toBe('r1')
            expect(useCardSessionStore.getState().isAuthenticated).toBe(true)
        })
    })

    describe('while an exchange is running', () => {
        const NEW_TOKENS = { accessToken: 'a2', refreshToken: 'r2' }
        const startRefresh = async () => {
            await setCardSession({ accessToken: 'a1', refreshToken: 'r1' })
            const exchange = Promise.withResolvers<typeof NEW_TOKENS>()
            refreshTokenRequest.mockReturnValue(exchange.promise)
            const refreshed = refreshSession(ALGORAND_MAINNET)
            await vi.waitFor(() =>
                expect(refreshTokenRequest).toHaveBeenCalled(),
            )
            return { exchange, refreshed }
        }

        it('lets requests that failed together share it, then allows another', async () => {
            const { exchange, refreshed } = await startRefresh()
            const second = refreshSession(ALGORAND_MAINNET)
            exchange.resolve(NEW_TOKENS)

            expect(await Promise.all([refreshed, second])).toEqual([true, true])
            expect(refreshTokenRequest).toHaveBeenCalledTimes(1)

            await refreshSession(ALGORAND_MAINNET)
            expect(refreshTokenRequest).toHaveBeenCalledTimes(2)
        })

        it('does not sign the user back in after a logout', async () => {
            const { exchange, refreshed } = await startRefresh()
            await clearCardSession()
            exchange.resolve(NEW_TOKENS)

            expect(await refreshed).toBe(false)
            expect(secretStore.size).toBe(0)
            expect(useCardSessionStore.getState().isAuthenticated).toBe(false)
        })

        it('stays signed out after a logout while the new tokens are being stored', async () => {
            const { exchange, refreshed } = await startRefresh()
            const store = commitSecret.getMockImplementation()!
            let finishWrite = () => {}
            commitSecret.mockImplementationOnce(async secret => {
                await new Promise<void>(resolve => {
                    finishWrite = resolve
                })
                await store(secret)
            })
            const writesBefore = commitSecret.mock.calls.length
            exchange.resolve(NEW_TOKENS)
            await vi.waitFor(() =>
                expect(commitSecret.mock.calls.length).toBe(writesBefore + 1),
            )

            const loggedOut = clearCardSession()
            finishWrite()
            await Promise.all([loggedOut, refreshed])

            expect(secretStore.size).toBe(0)
            expect(useCardSessionStore.getState().isAuthenticated).toBe(false)
        })

        it('keeps a session stored meanwhile when the old token is refused', async () => {
            const { exchange, refreshed } = await startRefresh()
            await setCardSession(NEW_TOKENS)
            exchange.reject(
                Object.assign(new Error('refused'), {
                    response: { status: 400 },
                }),
            )

            expect(await refreshed).toBe(true)
            expect(secretStore.get('baanx-refresh-token')).toBe('r2')
            expect(useCardSessionStore.getState().isAuthenticated).toBe(true)
        })
    })

    it('returns false and keeps the session when the keystore cannot be read', async () => {
        await setCardSession({ accessToken: 'a', refreshToken: 'r' })
        withSecret.mockRejectedValueOnce(new Error('keystore unavailable'))

        expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)

        expect(hasCardSession()).toBe(true)
        expect(secretStore.get('baanx-refresh-token')).toBe('r')
    })

    it('clears the session when the transport reports a rejected refreshed token', async () => {
        await setCardSession({ accessToken: 'a', refreshToken: 'r' })

        await sessionLostHandler()

        expect(hasCardSession()).toBe(false)
        expect(secretStore.has('baanx-refresh-token')).toBe(false)
        expect(useCardSessionStore.getState().isAuthenticated).toBe(false)
    })
})
