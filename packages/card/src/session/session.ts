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
    commitSecret,
    listSecretIds,
    removeSecret,
    withSecret,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import {
    toScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { bytesEqual, logger } from '@perawallet/wallet-core-shared'
import { setRefreshHandler, setSessionLostHandler } from '../api/transport'
import { refreshTokenRequest } from '../api/auth'
import { getCardApiError } from '../api/errors'
import { useCardSessionStore } from '../store/session-store'
import type { CardSessionTokens } from '../models'
import {
    ACCESS_TOKEN_SECRET_ID,
    cardSessionSlotFor,
    REFRESH_TOKEN_SECRET_ID,
} from './secret-ids'
import { hasCardSession, readableCardSessionSlot } from './session-slots'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

// Encodes a token, commits it to the keystore, then zeroes the byte buffer we
// created. (The source JS string can't be zeroed — strings are immutable — but
// it's never cached and is GC'd; the durable copy in the keystore is encrypted.)
const commitTokenSecret = async (id: string, token: string): Promise<void> => {
    const bytes = textEncoder.encode(token)
    try {
        await commitSecret({ id, bytes })
    } finally {
        zeroBytes(bytes)
    }
}

// Storing or clearing a session takes several keystore writes. Interleaved, a
// logout during a token refresh would leave the user half signed in.
let sessionWrites: Promise<unknown> = Promise.resolve()

const inTurn = <T>(write: () => Promise<T>): Promise<T> => {
    const run = sessionWrites.then(write)
    sessionWrites = run.catch(() => {})
    return run
}

/**
 * Persists a network's tokens to the encrypted keystore and marks it signed in.
 * The tokens are never cached in app memory: they are read back from the
 * keystore on demand (see baanx-client). Both login and registration finalize
 * complete the OAuth exchange, so sessions normally carry a refresh token; an
 * empty refreshToken occurs only via the exchange-failure fallback
 * (acquireCardSessionTokens) and yields a session that logs out on its first
 * 401. An empty refreshToken also REMOVES any prior refresh secret, since a
 * stale one from an earlier session must never be exchanged against this
 * session's access token.
 */
export const setCardSession = (
    tokens: CardSessionTokens,
    scope: ChainScope,
): Promise<void> => inTurn(() => storeSession(tokens, scope))

const storeSession = async (
    tokens: CardSessionTokens,
    scope: ChainScope,
): Promise<void> => {
    const { accessTokenId, refreshTokenId } = cardSessionSlotFor(scope)
    await commitTokenSecret(accessTokenId, tokens.accessToken)
    if (tokens.refreshToken) {
        await commitTokenSecret(refreshTokenId, tokens.refreshToken)
    } else {
        await removeSecret(refreshTokenId)
    }
    useCardSessionStore.getState().setAuthenticated(scope, true)
}

/** Removes one network's tokens from the keystore and marks it signed out. */
export const clearCardSession = (scope: ChainScope): Promise<void> =>
    inTurn(() => removeSession(scope))

const removeSession = async (scope: ChainScope): Promise<void> => {
    const { accessTokenId, refreshTokenId } = cardSessionSlotFor(scope)
    await removeSecret(accessTokenId)
    await removeSecret(refreshTokenId)
    useCardSessionStore.getState().setAuthenticated(scope, false)
}

/** Signs out every network. */
export const clearAllCardSessions = (): Promise<void> =>
    inTurn(async () => {
        // By prefix, so a slot the store no longer lists goes too.
        const ids = [
            ...listSecretIds(ACCESS_TOKEN_SECRET_ID),
            ...listSecretIds(REFRESH_TOKEN_SECRET_ID),
        ]
        for (const id of ids) {
            await removeSecret(id)
        }
        // Not back to `unknown`: removeSecret swallows its errors, and the
        // next launch only removes a leftover it knows was signed out.
        useCardSessionStore.setState({
            authenticatedScopeKeys: [],
            legacySession: 'signed-out',
        })
    })

// A timeout, an outage or a proxy's 403 says nothing about the refresh token.
const isRefreshTokenRefused = async (error: unknown): Promise<boolean> => {
    const { status } = await getCardApiError(error)
    return status === 400 || status === 401
}

const exchangeRefreshToken = async (scope: ChainScope): Promise<boolean> => {
    const slot = readableCardSessionSlot(scope)
    // Not ours to send or clear until the slot's network is known.
    if (slot === null) return false

    const isRefreshed = await withSecret(
        slot.refreshTokenId,
        async exchanged => {
            // The user can log out, or sign in again, while Baanx answers: the
            // reply is about this token only, not the session that is there now.
            const isStillStored = async (): Promise<boolean> =>
                (await withSecret(slot.refreshTokenId, stored =>
                    bytesEqual(stored, exchanged),
                )) === true

            try {
                const tokens = await refreshTokenRequest({
                    // lanekeep-ignore-next-line pera/no-secret-strings reason: the refresh-token request body takes a string
                    refreshToken: textDecoder.decode(exchanged),
                    scope,
                })
                const isStored = await inTurn(async () => {
                    if (!(await isStillStored())) return false
                    await storeSession(tokens, scope)
                    return true
                })
                if (isStored) return true
            } catch (error) {
                logger.warn('Baanx session refresh failed', { error })
                if (!(await isRefreshTokenRefused(error))) return false
                const isCleared = await inTurn(async () => {
                    if (!(await isStillStored())) return false
                    await removeSession(scope)
                    return true
                })
                if (isCleared) return false
            }
            return hasCardSession(scope)
        },
    )
    if (isRefreshed === null) {
        await clearCardSession(scope)
        return false
    }
    return isRefreshed
}

const refreshesInFlight = new Map<ChainScopeKey, Promise<boolean>>()

/**
 * Refresh handler invoked by the transport on a 401. Exchanges the network's
 * stored refresh token and returns whether a usable session is now in place.
 * Requests that fail together share one exchange per network, since each reply
 * replaces the token. The session is cleared, which routes the user to login,
 * only when there is no refresh token (e.g. a registration-finalize session
 * that predates the OAuth exchange) or Baanx refuses it.
 */
export const refreshSession = (scope: ChainScope): Promise<boolean> => {
    const key = toScopeKey(scope)
    const existing = refreshesInFlight.get(key)
    if (existing) return existing

    const exchange = exchangeRefreshToken(scope)
        .catch(error => {
            logger.warn('Baanx session refresh failed', { error })
            return false
        })
        .finally(() => {
            refreshesInFlight.delete(key)
        })
    refreshesInFlight.set(key, exchange)
    return exchange
}

// Register the refresh handler with the transport on module load (avoids a
// transport → session import cycle, and removes the need for an app-startup
// bootstrap that reads the keystore).
setRefreshHandler(refreshSession)
setSessionLostHandler(async scope => {
    logger.warn('Baanx rejected a freshly refreshed session token')
    await clearCardSession(scope)
})
