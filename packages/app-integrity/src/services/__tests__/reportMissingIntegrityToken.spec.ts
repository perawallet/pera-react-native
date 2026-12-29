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

import { describe, expect, it, vi } from 'vitest'

// Once-per-launch is module state, so each test loads its own copy.
const load = async () => {
    vi.resetModules()
    const shared = await import('@perawallet/wallet-core-shared')
    const report = await import('../reportMissingIntegrityToken')
    const { useAppIntegrityStore: store } = await import('../../store')
    const { IntegrityTokenMissingError } = await import('../../errors')
    const logError = vi
        .spyOn(shared.logger, 'error')
        .mockReset()
        .mockImplementation(() => {})
    return { ...shared, ...report, store, IntegrityTokenMissingError, logError }
}

type Shared = typeof import('@perawallet/wallet-core-shared')

const nativeError = (code: string): Error =>
    Object.assign(new Error(code), { code })

describe('reportMissingIntegrityToken', () => {
    it('stays silent on the first failure', async () => {
        const { reportMissingIntegrityToken, logError } = await load()

        reportMissingIntegrityToken({
            error: new Error('denied'),
            nativeCode: undefined,
            failureStreak: 1,
        })

        expect(logError).not.toHaveBeenCalled()
    })

    it('stays silent while a valid token is still held', async () => {
        const { reportMissingIntegrityToken, store, logError } = await load()
        store.getState().restoreToken({
            integrityToken: 'jwt',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
        })

        reportMissingIntegrityToken({
            error: new Error('denied'),
            nativeCode: undefined,
            failureStreak: 2,
        })

        expect(logError).not.toHaveBeenCalled()
    })

    it.each([
        [
            '-2',
            () => nativeError('ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'),
            'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND',
            'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND',
        ],
        [
            '-9',
            () => nativeError('ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE'),
            'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE',
            'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE',
        ],
        [
            '-100',
            () => nativeError('ERR_APP_INTEGRITY_INTERNAL_ERROR'),
            'ERR_APP_INTEGRITY_INTERNAL_ERROR',
            'ERR_APP_INTEGRITY_INTERNAL_ERROR',
        ],
        [
            'a backend 403',
            ({ PeraNetworkError }: Shared) =>
                new PeraNetworkError('client', {
                    status: 403,
                    backendCode: 'APP_INTEGRITY_ATTESTATION_INVALID',
                }),
            undefined,
            'APP_INTEGRITY_ATTESTATION_INVALID',
        ],
        [
            'a backend 503',
            ({ PeraNetworkError }: Shared) =>
                new PeraNetworkError('server', { status: 503 }),
            undefined,
            'http_503',
        ],
        [
            'a cause with no code',
            () => new Error('denied'),
            undefined,
            'unknown',
        ],
    ])(
        'reports %s once, on the second failure',
        async (_, makeError, nativeCode, reason) => {
            const loaded = await load()
            const { reportMissingIntegrityToken, logError } = loaded
            const error = makeError(loaded)

            reportMissingIntegrityToken({
                error,
                nativeCode,
                failureStreak: 2,
            })
            reportMissingIntegrityToken({
                error,
                nativeCode,
                failureStreak: 3,
            })

            expect(logError).toHaveBeenCalledOnce()
            const [logged, context, options] = logError.mock.calls[0]
            expect(logged).toBeInstanceOf(loaded.IntegrityTokenMissingError)
            expect(loaded.reportCodeOf(logged)).toBe(
                'app_integrity.token_missing',
            )
            expect(context).toEqual({
                step: 'registerAppIntegrity',
                reason,
                failureStreak: 2,
            })
            expect(options).toEqual({ force: true })
        },
    )
})
