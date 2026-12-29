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
    listSecretIds,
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
        listSecretIds: vi.fn((prefix: string) =>
            [...secretStore.keys()].filter(id => id.startsWith(prefix)),
        ),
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
    listSecretIds,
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
    clearAllCardSessions,
    refreshSession,
} from '../session'
import { hasCardSession } from '../session-slots'
import { useCardSessionStore } from '../../store/session-store'

const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const MAINNET_ACCESS = 'baanx-access-token'
const MAINNET_REFRESH = 'baanx-refresh-token'
const TESTNET_ACCESS = 'baanx-access-token/algorand/testnet'
const TESTNET_REFRESH = 'baanx-refresh-token/algorand/testnet'

// Registered when the module loads, so it has to be captured before the
// per-test clearAllMocks wipes the call record.
const sessionLostHandler = setSessionLostHandler.mock.calls[0][0] as (
    scope: typeof ALGORAND_MAINNET | typeof ALGORAND_TESTNET,
) => Promise<void>

const signedInScopeKeys = () =>
    useCardSessionStore.getState().authenticatedScopeKeys

const httpError = (status: number) =>
    Object.assign(new Error(`status ${status}`), { response: { status } })

describe('card session', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        secretStore.clear()
        useCardSessionStore.getState().resetState()
    })

    it('stores both tokens in the keystore and flips the auth flag', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )

        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-access-token' }),
        )
        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-refresh-token' }),
        )
        expect(signedInScopeKeys()).toContain('algorand/mainnet')
    })

    it('does not store a refresh secret when none is provided', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: '' },
            ALGORAND_MAINNET,
        )

        expect(commitSecret).toHaveBeenCalledTimes(1)
        expect(commitSecret).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'baanx-access-token' }),
        )
    })

    it('removes a stale refresh secret when the new session has none', async () => {
        // A fallback (refresh-less) session must not leave an earlier
        // session's refresh token behind — refreshSession would otherwise
        // exchange a stale credential against the new access token.
        await setCardSession(
            { accessToken: 'a1', refreshToken: 'r1' },
            ALGORAND_MAINNET,
        )

        await setCardSession(
            { accessToken: 'a2', refreshToken: '' },
            ALGORAND_MAINNET,
        )

        expect(removeSecret).toHaveBeenCalledWith('baanx-refresh-token')
        expect(hasSecret('baanx-refresh-token')).toBe(false)
    })

    it('never writes tokens to the persisted session store', async () => {
        await setCardSession(
            { accessToken: 'super-secret', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )

        const state = useCardSessionStore.getState()
        expect(JSON.stringify(state)).not.toContain('super-secret')
        expect('accessToken' in state).toBe(false)
    })

    it('clears both secrets and resets the auth flag on logout', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )

        await clearCardSession(ALGORAND_MAINNET)

        expect(removeSecret).toHaveBeenCalledWith('baanx-access-token')
        expect(removeSecret).toHaveBeenCalledWith('baanx-refresh-token')
        expect(signedInScopeKeys()).toEqual([])
    })

    it('reports a live session only while the access token is in the keystore', async () => {
        expect(hasCardSession(ALGORAND_MAINNET)).toBe(false)

        await setCardSession(
            { accessToken: 'a', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )
        expect(hasCardSession(ALGORAND_MAINNET)).toBe(true)

        await clearCardSession(ALGORAND_MAINNET)
        expect(hasCardSession(ALGORAND_MAINNET)).toBe(false)
    })

    it('exchanges the refresh token (read via withSecret) and returns true', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: 'refresh-1' },
            ALGORAND_MAINNET,
        )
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
        expect(signedInScopeKeys()).toContain('algorand/mainnet')
        expect(secretStore.get('baanx-access-token')).toBe('new')
    })

    it('clears the session and returns false when there is no refresh token', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: '' },
            ALGORAND_MAINNET,
        )

        const refreshed = await refreshSession(ALGORAND_MAINNET)

        expect(refreshed).toBe(false)
        expect(refreshTokenRequest).not.toHaveBeenCalled()
        expect(signedInScopeKeys()).toEqual([])
    })

    describe('when the exchange fails', () => {
        beforeEach(async () => {
            await setCardSession(
                { accessToken: 'a1', refreshToken: 'r1' },
                ALGORAND_MAINNET,
            )
        })

        it.each([400, 401])(
            'clears the session when Baanx refuses the token with a %i',
            async status => {
                refreshTokenRequest.mockRejectedValue(httpError(status))

                expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)
                expect(secretStore.size).toBe(0)
                expect(signedInScopeKeys()).toEqual([])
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
            expect(signedInScopeKeys()).toContain('algorand/mainnet')
        })
    })

    describe('while an exchange is running', () => {
        const NEW_TOKENS = { accessToken: 'a2', refreshToken: 'r2' }
        const startRefresh = async () => {
            await setCardSession(
                { accessToken: 'a1', refreshToken: 'r1' },
                ALGORAND_MAINNET,
            )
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
            await clearCardSession(ALGORAND_MAINNET)
            exchange.resolve(NEW_TOKENS)

            expect(await refreshed).toBe(false)
            expect(secretStore.size).toBe(0)
            expect(signedInScopeKeys()).toEqual([])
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

            const loggedOut = clearCardSession(ALGORAND_MAINNET)
            finishWrite()
            await Promise.all([loggedOut, refreshed])

            expect(secretStore.size).toBe(0)
            expect(signedInScopeKeys()).toEqual([])
        })

        it('keeps a session stored meanwhile when the old token is refused', async () => {
            const { exchange, refreshed } = await startRefresh()
            await setCardSession(NEW_TOKENS, ALGORAND_MAINNET)
            exchange.reject(httpError(400))

            expect(await refreshed).toBe(true)
            expect(secretStore.get('baanx-refresh-token')).toBe('r2')
            expect(signedInScopeKeys()).toContain('algorand/mainnet')
        })
    })

    describe('one session per network', () => {
        const signInBoth = async () => {
            await setCardSession(
                { accessToken: 'main-a', refreshToken: 'main-r' },
                ALGORAND_MAINNET,
            )
            await setCardSession(
                { accessToken: 'test-a', refreshToken: 'test-r' },
                ALGORAND_TESTNET,
            )
        }

        const expectMainnetUntouched = () => {
            expect(secretStore.get(MAINNET_ACCESS)).toBe('main-a')
            expect(secretStore.get(MAINNET_REFRESH)).toBe('main-r')
            expect(signedInScopeKeys()).toContain('algorand/mainnet')
        }

        it('keeps mainnet under the old ids and testnet under its own', async () => {
            await signInBoth()

            expect(Object.fromEntries(secretStore)).toEqual({
                [MAINNET_ACCESS]: 'main-a',
                [MAINNET_REFRESH]: 'main-r',
                [TESTNET_ACCESS]: 'test-a',
                [TESTNET_REFRESH]: 'test-r',
            })
            expect(signedInScopeKeys()).toEqual([
                'algorand/mainnet',
                'algorand/testnet',
            ])
        })

        it('leaves the other network signed in when one is cleared', async () => {
            await signInBoth()

            await clearCardSession(ALGORAND_TESTNET)

            expect(hasCardSession(ALGORAND_TESTNET)).toBe(false)
            expect(signedInScopeKeys()).toEqual(['algorand/mainnet'])
            expectMainnetUntouched()
        })

        it('stores a testnet refresh only on testnet, whatever happened on mainnet meanwhile', async () => {
            await signInBoth()
            const exchange = Promise.withResolvers<{
                accessToken: string
                refreshToken: string
            }>()
            refreshTokenRequest.mockReturnValue(exchange.promise)
            const refreshed = refreshSession(ALGORAND_TESTNET)
            await vi.waitFor(() =>
                expect(refreshTokenRequest).toHaveBeenCalledWith({
                    refreshToken: 'test-r',
                    scope: ALGORAND_TESTNET,
                }),
            )

            await setCardSession(
                { accessToken: 'main-a', refreshToken: 'main-r' },
                ALGORAND_MAINNET,
            )
            exchange.resolve({
                accessToken: 'test-a2',
                refreshToken: 'test-r2',
            })

            expect(await refreshed).toBe(true)
            expect(secretStore.get(TESTNET_ACCESS)).toBe('test-a2')
            expect(secretStore.get(TESTNET_REFRESH)).toBe('test-r2')
            expectMainnetUntouched()
        })

        it('refreshes two networks at once, each with its own token', async () => {
            await signInBoth()
            refreshTokenRequest.mockImplementation(
                async ({ refreshToken }: { refreshToken: string }) => ({
                    accessToken: `${refreshToken}-next-a`,
                    refreshToken: `${refreshToken}-next-r`,
                }),
            )

            expect(
                await Promise.all([
                    refreshSession(ALGORAND_MAINNET),
                    refreshSession(ALGORAND_TESTNET),
                ]),
            ).toEqual([true, true])

            expect(refreshTokenRequest).toHaveBeenCalledTimes(2)
            expect(secretStore.get(MAINNET_ACCESS)).toBe('main-r-next-a')
            expect(secretStore.get(TESTNET_ACCESS)).toBe('test-r-next-a')
        })

        it('keeps mainnet when the testnet refresh is refused', async () => {
            await signInBoth()
            refreshTokenRequest.mockRejectedValue(httpError(401))

            expect(await refreshSession(ALGORAND_TESTNET)).toBe(false)

            expect(secretStore.has(TESTNET_ACCESS)).toBe(false)
            expect(secretStore.has(TESTNET_REFRESH)).toBe(false)
            expectMainnetUntouched()
        })

        it('clears only testnet when testnet has no refresh token', async () => {
            await setCardSession(
                { accessToken: 'main-a', refreshToken: 'main-r' },
                ALGORAND_MAINNET,
            )
            await setCardSession(
                { accessToken: 'test-a', refreshToken: '' },
                ALGORAND_TESTNET,
            )

            expect(await refreshSession(ALGORAND_TESTNET)).toBe(false)

            expect(secretStore.has(TESTNET_ACCESS)).toBe(false)
            expectMainnetUntouched()
        })

        it('clears only the network the transport reports as lost', async () => {
            await signInBoth()

            await sessionLostHandler(ALGORAND_TESTNET)

            expect(secretStore.has(TESTNET_ACCESS)).toBe(false)
            expectMainnetUntouched()
        })

        it('clears every network on sign out, listed or not', async () => {
            await signInBoth()
            secretStore.set('baanx-access-token/algorand/custom-1', 'custom')
            secretStore.set('baanx-onboarding-password', 'kept')

            await clearAllCardSessions()

            expect([...secretStore.keys()]).toEqual([
                'baanx-onboarding-password',
            ])
            expect(signedInScopeKeys()).toEqual([])
        })

        it('leaves a token it could not remove as a sign-out leftover', async () => {
            await signInBoth()
            removeSecret.mockImplementationOnce(async () => {})

            await clearAllCardSessions()

            expect(useCardSessionStore.getState().legacySession).toBe(
                'signed-out',
            )
            expect(hasCardSession(ALGORAND_MAINNET)).toBe(false)
        })
    })

    describe('while the old slot is not known to be mainnet', () => {
        beforeEach(() => {
            secretStore.set(MAINNET_ACCESS, 'old-a')
            secretStore.set(MAINNET_REFRESH, 'old-r')
        })

        it('does not count it as a session', () => {
            expect(hasCardSession(ALGORAND_MAINNET)).toBe(false)
        })

        it('neither sends nor clears its refresh token', async () => {
            expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)

            expect(refreshTokenRequest).not.toHaveBeenCalled()
            expect(secretStore.get(MAINNET_REFRESH)).toBe('old-r')
        })

        it('is not settled by a sign-in on another network', async () => {
            await setCardSession(
                { accessToken: 'test-a', refreshToken: 'test-r' },
                ALGORAND_TESTNET,
            )

            expect(useCardSessionStore.getState().legacySession).toBe('unknown')
        })

        it('is replaced and settled by a sign-in on mainnet', async () => {
            await setCardSession(
                { accessToken: 'new-a', refreshToken: 'new-r' },
                ALGORAND_MAINNET,
            )

            expect(useCardSessionStore.getState().legacySession).toBe('settled')
            expect(hasCardSession(ALGORAND_MAINNET)).toBe(true)
        })
    })

    it('returns false and keeps the session when the keystore cannot be read', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )
        withSecret.mockRejectedValueOnce(new Error('keystore unavailable'))

        expect(await refreshSession(ALGORAND_MAINNET)).toBe(false)

        expect(hasCardSession(ALGORAND_MAINNET)).toBe(true)
        expect(secretStore.get('baanx-refresh-token')).toBe('r')
    })

    it('clears the session when the transport reports a rejected refreshed token', async () => {
        await setCardSession(
            { accessToken: 'a', refreshToken: 'r' },
            ALGORAND_MAINNET,
        )

        await sessionLostHandler(ALGORAND_MAINNET)

        expect(hasCardSession(ALGORAND_MAINNET)).toBe(false)
        expect(secretStore.has('baanx-refresh-token')).toBe(false)
        expect(signedInScopeKeys()).toEqual([])
    })
})
