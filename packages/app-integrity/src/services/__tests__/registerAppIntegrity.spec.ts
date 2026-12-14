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

import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'

const attestDeviceMock = vi.fn()
const requestChallengeMock = vi.fn()
vi.mock('../../api/integrity', () => ({
    requestChallenge: (...a: unknown[]) => requestChallengeMock(...a),
    attestDevice: (...a: unknown[]) => attestDeviceMock(...a),
}))

const providerMock = {
    deviceInfo: {
        getDeviceInstallationID: vi.fn().mockResolvedValue('device-1'),
        getDevicePlatform: vi.fn().mockReturnValue('android'),
        getAppEnvironment: vi.fn().mockReturnValue('production'),
        isStoreBuild: vi.fn().mockReturnValue(true),
    },
    appIntegrity: {
        isSupported: vi.fn().mockResolvedValue(true),
        attest: vi.fn(),
    },
    // Importing the real store triggers zustand persist hydration via
    // getProvider().keyValueStorage, so this stub must exist.
    keyValueStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
    },
}
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => providerMock,
}))

// Only the logger is stubbed — isConnectivityError stays real so the offline
// classification under test is the one that ships.
const loggerMocks = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn() }))
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { warn: loggerMocks.warn, error: loggerMocks.error },
}))

import {
    isExpectedError,
    PeraNetworkError,
} from '@perawallet/wallet-core-shared'
import {
    readPlayStoreUnavailableCode,
    registerAppIntegrity,
    waitForIntegrityRegistration,
} from '../registerAppIntegrity'
import { PlayStoreUnavailableError } from '../../errors'
import { useAppIntegrityStore } from '../../store'

const nativeIntegrityError = (code: string): Error =>
    Object.assign(new Error(`[ExpoAppIntegrity]: ${code}`), { code })

describe('readPlayStoreUnavailableCode', () => {
    it.each([
        ['-2', 'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'],
        ['-9', 'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE'],
    ])('returns the code for Play Integrity %s', (_, code) => {
        expect(readPlayStoreUnavailableCode(nativeIntegrityError(code))).toBe(
            code,
        )
    })

    it.each([
        ['-100', nativeIntegrityError('ERR_APP_INTEGRITY_INTERNAL_ERROR')],
        [
            'an unknown code',
            nativeIntegrityError('ERR_APP_INTEGRITY_SOMETHING_NEW'),
        ],
        ['an error without a code', new Error('boom')],
        ['a non-string code', Object.assign(new Error('boom'), { code: -2 })],
        ['a string rejection', 'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'],
    ])('returns undefined for %s', (_, error) => {
        expect(readPlayStoreUnavailableCode(error)).toBeUndefined()
    })

    it('returns undefined when reading the code throws', () => {
        const error = new Error('boom')
        Object.defineProperty(error, 'code', {
            get: () => {
                throw new Error('accessor failed')
            },
        })

        expect(() => readPlayStoreUnavailableCode(error)).not.toThrow()
        expect(readPlayStoreUnavailableCode(error)).toBeUndefined()
    })
})

describe('registerAppIntegrity', () => {
    const arrange = () => {
        loggerMocks.warn.mockReset()
        loggerMocks.error.mockReset()
        useAppIntegrityStore.getState().resetState()
        requestChallengeMock.mockReset().mockResolvedValue('challenge-1')
        attestDeviceMock.mockReset().mockResolvedValue({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
        })
        providerMock.deviceInfo.getDevicePlatform.mockReturnValue('android')
        providerMock.deviceInfo.getAppEnvironment.mockReturnValue('production')
        providerMock.appIntegrity.isSupported.mockResolvedValue(true)
        providerMock.appIntegrity.attest
            .mockReset()
            .mockResolvedValue({ attestation: 'play-token' })
    }

    beforeEach(async () => {
        arrange()
        // The module counts failures in a row across tests, and logs only the
        // first of a streak as an error; a success starts each test from none.
        await registerAppIntegrity({ deployment: 'live' })
        arrange()
    })

    it('runs the android handshake and stores the token', async () => {
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('success')
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledWith(
            'challenge-1',
        )
        expect(attestDeviceMock).toHaveBeenCalledWith(
            expect.objectContaining({
                payload: expect.objectContaining({
                    platform: 'android',
                    attestation: 'play-token',
                }),
            }),
        )
        expect(useAppIntegrityStore.getState().integrityToken).toBe('jwt')
    })

    it('runs the iOS handshake with the attested key and attestation', async () => {
        providerMock.deviceInfo.getDevicePlatform.mockReturnValue('ios')
        providerMock.appIntegrity.attest.mockResolvedValue({
            attestation: 'attestation-1',
            keyId: 'key-1',
        })
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('success')
        expect(attestDeviceMock).toHaveBeenCalledWith(
            expect.objectContaining({
                payload: expect.objectContaining({
                    platform: 'ios',
                    keyId: 'key-1',
                    attestation: 'attestation-1',
                }),
            }),
        )
        expect(useAppIntegrityStore.getState().keyId).toBe('key-1')
    })

    it('skips on development builds without attesting', async () => {
        providerMock.deviceInfo.getAppEnvironment.mockReturnValue('development')
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('skipped')
        expect(requestChallengeMock).not.toHaveBeenCalled()
        expect(attestDeviceMock).not.toHaveBeenCalled()
        expect(useAppIntegrityStore.getState().status).toBe('skipped')
    })

    it('attests on staging builds (production flow)', async () => {
        providerMock.deviceInfo.getAppEnvironment.mockReturnValue('staging')
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('success')
        expect(attestDeviceMock).toHaveBeenCalled()
    })

    it('skips when attestation is unsupported', async () => {
        providerMock.deviceInfo.getDevicePlatform.mockReturnValue('ios')
        providerMock.appIntegrity.isSupported.mockResolvedValueOnce(false)
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('skipped')
        expect(attestDeviceMock).not.toHaveBeenCalled()
        expect(useAppIntegrityStore.getState().status).toBe('skipped')
    })

    it('records errors without throwing', async () => {
        requestChallengeMock.mockRejectedValueOnce(new Error('network down'))
        const result = await registerAppIntegrity({ deployment: 'live' })
        expect(result.status).toBe('error')
        expect(useAppIntegrityStore.getState().status).toBe('error')
        expect(useAppIntegrityStore.getState().lastError).toContain(
            'network down',
        )
    })

    // Reporting the error object rather than a fixed message is what lets the
    // crash reporter separate a native attestation failure from a backend
    // rejection instead of merging every cause into one issue.
    it('reports the underlying error so causes stay distinguishable', async () => {
        const cause = new Error('play integrity unavailable')
        providerMock.appIntegrity.attest.mockRejectedValueOnce(cause)

        await registerAppIntegrity({ deployment: 'live' })

        expect(loggerMocks.error).toHaveBeenCalledWith(cause, {
            step: 'registerAppIntegrity',
        })
        expect(loggerMocks.warn).not.toHaveBeenCalled()
    })

    it.each([
        ['-2', 'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'],
        ['-9', 'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE'],
    ])(
        'logs Play Integrity %s as an expected condition and fails the registration as before',
        async (_, code) => {
            const native = nativeIntegrityError(code)
            providerMock.appIntegrity.attest.mockRejectedValueOnce(native)

            const result = await registerAppIntegrity({ deployment: 'live' })

            expect(loggerMocks.error).toHaveBeenCalledOnce()
            expect(loggerMocks.error).toHaveBeenCalledWith(
                expect.any(PlayStoreUnavailableError),
                { step: 'registerAppIntegrity' },
            )
            const logged = loggerMocks.error.mock.calls[0][0]
            expect(logged.originalError).toBe(native)
            expect(isExpectedError(logged)).toBe(true)
            expect(loggerMocks.warn).not.toHaveBeenCalled()
            expect(result).toEqual({ status: 'error', error: native.message })
            expect(useAppIntegrityStore.getState().lastError).toBe(
                native.message,
            )
        },
    )

    it.each([
        ['-100', 'ERR_APP_INTEGRITY_INTERNAL_ERROR'],
        ['an unknown code', 'ERR_APP_INTEGRITY_SOMETHING_NEW'],
    ])('still logs %s as an error', async (_, code) => {
        const native = nativeIntegrityError(code)
        providerMock.appIntegrity.attest.mockRejectedValueOnce(native)

        await registerAppIntegrity({ deployment: 'live' })

        expect(loggerMocks.error).toHaveBeenCalledWith(native, {
            step: 'registerAppIntegrity',
        })
        expect(isExpectedError(loggerMocks.error.mock.calls[0][0])).toBe(false)
    })

    it('keeps an offline boot off the crash reporter', async () => {
        requestChallengeMock.mockRejectedValueOnce(
            new PeraNetworkError('offline'),
        )

        const result = await registerAppIntegrity({ deployment: 'live' })

        expect(result.status).toBe('error')
        expect(loggerMocks.error).not.toHaveBeenCalled()
        expect(loggerMocks.warn).toHaveBeenCalled()
    })
})

describe('waitForIntegrityRegistration', () => {
    beforeEach(() => {
        useAppIntegrityStore.getState().resetState()
        requestChallengeMock.mockReset().mockResolvedValue('challenge-1')
        attestDeviceMock.mockReset().mockResolvedValue({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
        })
        providerMock.deviceInfo.getDevicePlatform.mockReturnValue('android')
        providerMock.deviceInfo.getAppEnvironment.mockReturnValue('production')
        providerMock.appIntegrity.isSupported.mockResolvedValue(true)
        providerMock.appIntegrity.attest
            .mockReset()
            .mockResolvedValue({ attestation: 'play-token' })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    const isSettled = async (wait: Promise<void>): Promise<boolean> => {
        let settled = false
        void wait.then(() => {
            settled = true
        })
        await vi.advanceTimersByTimeAsync(0)
        return settled
    }

    it('resolves at once when nothing is in flight', async () => {
        await expect(waitForIntegrityRegistration()).resolves.toBeUndefined()
    })

    it('holds until the registration in flight succeeds', async () => {
        vi.useFakeTimers()
        let release: (value: { attestation: string }) => void = () => {}
        providerMock.appIntegrity.attest.mockReturnValue(
            new Promise(resolve => {
                release = resolve
            }),
        )
        const registration = registerAppIntegrity({ deployment: 'live' })

        const wait = waitForIntegrityRegistration()
        expect(await isSettled(wait)).toBe(false)

        release({ attestation: 'play-token' })
        await registration
        await expect(wait).resolves.toBeUndefined()
    })

    it('resolves, not rejects, when the registration in flight fails', async () => {
        providerMock.appIntegrity.attest.mockRejectedValue(new Error('denied'))
        const registration = registerAppIntegrity({ deployment: 'live' })

        await expect(waitForIntegrityRegistration()).resolves.toBeUndefined()
        await expect(registration).resolves.toMatchObject({ status: 'error' })
    })

    it('gives up after the timeout while the attestation hangs, and not again for later calls', async () => {
        vi.useFakeTimers()
        let release: (value: { attestation: string }) => void = () => {}
        providerMock.appIntegrity.attest.mockReturnValue(
            new Promise(resolve => {
                release = resolve
            }),
        )
        const registration = registerAppIntegrity({ deployment: 'live' })

        const wait = waitForIntegrityRegistration(5_000)
        await vi.advanceTimersByTimeAsync(4_999)
        expect(await isSettled(wait)).toBe(false)

        await vi.advanceTimersByTimeAsync(1)
        await expect(wait).resolves.toBeUndefined()

        // The deadline is the registration's: a later call doesn't wait again.
        await expect(
            waitForIntegrityRegistration(5_000),
        ).resolves.toBeUndefined()

        release({ attestation: 'play-token' })
        await registration
    })

    it('resolves at once again after the registration settled', async () => {
        await registerAppIntegrity({ deployment: 'live' })

        await expect(waitForIntegrityRegistration()).resolves.toBeUndefined()
    })
})

describe('ensureIntegrityRegistration', () => {
    // The module remembers its last registration, so each test loads its own copy.
    const load = async () => {
        vi.resetModules()
        const registration = await import('../registerAppIntegrity')
        const { useAppIntegrityStore: store } = await import('../../store')
        return { ...registration, store }
    }

    beforeEach(() => {
        vi.useFakeTimers()
        requestChallengeMock.mockReset().mockResolvedValue('challenge-1')
        attestDeviceMock.mockReset().mockResolvedValue({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
        })
        providerMock.deviceInfo.getDevicePlatform.mockReturnValue('android')
        providerMock.deviceInfo.getAppEnvironment.mockReturnValue('production')
        providerMock.appIntegrity.isSupported.mockResolvedValue(true)
        providerMock.appIntegrity.attest
            .mockReset()
            .mockResolvedValue({ attestation: 'play-token' })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('attests nothing before the launch registration has run', async () => {
        const { ensureIntegrityRegistration } = await load()

        await expect(ensureIntegrityRegistration()).resolves.toBeUndefined()
        expect(providerMock.appIntegrity.attest).not.toHaveBeenCalled()
    })

    it('attests again once a failed registration has cooled down, and holds for the token', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
            store,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValueOnce(
            new Error('denied'),
        )
        await register({ deployment: 'live' })
        expect(store.getState().integrityToken).toBeNull()

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(requestChallengeMock).toHaveBeenLastCalledWith(
            expect.objectContaining({ deployment: 'live' }),
        )
        expect(store.getState().integrityToken).toBe('jwt')
    })

    it('does not attest again while a failed registration is still cooling down', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValueOnce(
            new Error('denied'),
        )
        await register({ deployment: 'live' })

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS - 1)
        await ensureIntegrityRegistration()

        expect(providerMock.appIntegrity.attest).toHaveBeenCalledOnce()
    })

    it('waits longer after each failed attempt in a row', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValue(new Error('denied'))
        await register({ deployment: 'live' })

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(2)

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(2)

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(3)
    })

    it('never waits longer than the maximum cooldown', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValue(new Error('denied'))
        await register({ deployment: 'live' })
        for (let attempt = 0; attempt < 12; attempt++) {
            vi.advanceTimersByTime(INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS)
            await ensureIntegrityRegistration()
        }
        const attempts = providerMock.appIntegrity.attest.mock.calls.length

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(
            attempts + 1,
        )
    })

    it('reports only the first failure in a row as an error', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
        } = await load()
        loggerMocks.error.mockReset()
        loggerMocks.warn.mockReset()
        providerMock.appIntegrity.attest.mockRejectedValue(new Error('denied'))
        await register({ deployment: 'live' })

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(loggerMocks.error).toHaveBeenCalledOnce()
        expect(loggerMocks.warn).toHaveBeenCalledOnce()
    })

    it('counts a Play Store failure toward the reattempt backoff like any other', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValue(
            nativeIntegrityError('ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'),
        )
        await register({ deployment: 'live' })

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(2)

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(2)

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        expect(providerMock.appIntegrity.attest).toHaveBeenCalledTimes(3)
    })

    it('logs a later failure in the same streak as a repeat', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
        } = await load()
        loggerMocks.error.mockReset()
        loggerMocks.warn.mockReset()
        providerMock.appIntegrity.attest
            .mockRejectedValueOnce(
                nativeIntegrityError('ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND'),
            )
            .mockRejectedValueOnce(
                nativeIntegrityError('ERR_APP_INTEGRITY_INTERNAL_ERROR'),
            )
        await register({ deployment: 'live' })

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(loggerMocks.error).toHaveBeenCalledOnce()
        expect(loggerMocks.error).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({ expected: true }),
            }),
            { step: 'registerAppIntegrity' },
        )
        expect(loggerMocks.warn).toHaveBeenCalledOnce()
        expect(loggerMocks.warn).toHaveBeenCalledWith(
            'App integrity registration failed again',
            expect.objectContaining({ step: 'registerAppIntegrity' }),
        )
    })

    it('goes back to the shortest cooldown after a success', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
            store,
        } = await load()
        providerMock.appIntegrity.attest
            .mockRejectedValueOnce(new Error('denied'))
            .mockRejectedValueOnce(new Error('denied'))
        await register({ deployment: 'live' })
        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()
        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS * 2)
        await ensureIntegrityRegistration()
        expect(store.getState().integrityToken).toBe('jwt')
        providerMock.appIntegrity.attest.mockClear()

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(providerMock.appIntegrity.attest).toHaveBeenCalledOnce()
    })

    it('attests again once the token of a successful launch has expired', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            store,
        } = await load()
        const lifetimeMs = 60 * 60 * 1000
        attestDeviceMock.mockResolvedValueOnce({
            integrityToken: 'jwt-launch',
            expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
        })
        await register({ deployment: 'live' })
        expect(store.getState().integrityToken).toBe('jwt-launch')
        attestDeviceMock.mockResolvedValueOnce({
            integrityToken: 'jwt-renewed',
            expiresAt: new Date(Date.now() + 2 * lifetimeMs).toISOString(),
        })

        vi.advanceTimersByTime(lifetimeMs + 1)
        await ensureIntegrityRegistration()

        expect(store.getState().integrityToken).toBe('jwt-renewed')
    })

    it('does not run again after a registration the device skipped', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
            store,
        } = await load()
        providerMock.appIntegrity.isSupported.mockResolvedValue(false)
        await register({ deployment: 'live' })
        const { lastAttemptAt } = store.getState()
        providerMock.appIntegrity.isSupported.mockClear()

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(providerMock.appIntegrity.isSupported).not.toHaveBeenCalled()
        expect(store.getState().lastAttemptAt).toBe(lastAttemptAt)
    })

    it('gives up on a registration that never settles and attests again', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
            INTEGRITY_REGISTRATION_HANG_MS,
            store,
        } = await load()
        providerMock.appIntegrity.attest.mockReturnValueOnce(
            new Promise(() => {}),
        )
        void register({ deployment: 'live' })
        await vi.advanceTimersByTimeAsync(INTEGRITY_REGISTRATION_HANG_MS)
        await ensureIntegrityRegistration()

        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        await ensureIntegrityRegistration()

        expect(store.getState().integrityToken).toBe('jwt')
    })

    it('stops holding a request once the attestation it started runs past the wait cap', async () => {
        const {
            ensureIntegrityRegistration,
            registerAppIntegrity: register,
            INTEGRITY_REATTEMPT_COOLDOWN_MS,
            INTEGRITY_REGISTRATION_WAIT_MS,
        } = await load()
        providerMock.appIntegrity.attest.mockRejectedValueOnce(
            new Error('denied'),
        )
        await register({ deployment: 'live' })
        providerMock.appIntegrity.attest.mockReturnValueOnce(
            new Promise(() => {}),
        )
        vi.advanceTimersByTime(INTEGRITY_REATTEMPT_COOLDOWN_MS)
        let isSettled = false

        void ensureIntegrityRegistration().then(() => {
            isSettled = true
        })
        await vi.advanceTimersByTimeAsync(INTEGRITY_REGISTRATION_WAIT_MS - 1)
        expect(isSettled).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect(isSettled).toBe(true)
    })

    it('joins the registration in flight instead of starting a second one', async () => {
        const { ensureIntegrityRegistration, registerAppIntegrity: register } =
            await load()
        let release: (value: { attestation: string }) => void = () => {}
        providerMock.appIntegrity.attest.mockReturnValue(
            new Promise(resolve => {
                release = resolve
            }),
        )
        const registration = register({ deployment: 'live' })

        const wait = ensureIntegrityRegistration()
        release({ attestation: 'play-token' })
        await registration
        await wait

        expect(providerMock.appIntegrity.attest).toHaveBeenCalledOnce()
    })
})
