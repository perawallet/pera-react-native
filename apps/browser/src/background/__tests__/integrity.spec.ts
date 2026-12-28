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
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { createLocalChromeFake, type LocalChromeFake } from './chrome-fake'

const mockRequestChallenge = vi.fn()
const mockAttestDevice = vi.fn()
const mockVerifyIntegrityToken = vi.fn()
const mockSignChallenge = vi.fn()
const mockExportPublicKey = vi.fn()
const mockClearInstallKey = vi.fn()
const mockClearSessionIntegrityToken = vi.fn()
const mockSetIntegrityTokenProvider = vi.fn()
const mockClearEnrolmentMarker = vi.fn()
const mockGetEnrolmentMarker = vi.fn(
    async (): Promise<{ kid: string; enrolledAt: string } | null> => null,
)
const mockGetInstallKeyId = vi.fn(async () => 'kid-current')

// integrity.ts imports the /api subpath, not the package root — the root
// barrel also re-exports the Zustand store, which this suite must not import
// (see packages/app-integrity/src/api.ts for why). Spread the actual module
// so the real readIntegrityErrorCode runs against the 403 fixtures below.
vi.mock('@perawallet/wallet-core-app-integrity/api', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-app-integrity/api')
    >('@perawallet/wallet-core-app-integrity/api')
    return {
        ...actual,
        requestChallenge: mockRequestChallenge,
        attestDevice: mockAttestDevice,
        verifyIntegrityToken: mockVerifyIntegrityToken,
    }
})

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared')
    >('@perawallet/wallet-core-shared')
    return {
        ...actual,
        // Wraps rather than replaces: readIntegrityToken (imported directly
        // in some tests below) must still observe whatever this registers.
        setIntegrityTokenProvider: (
            ...args: Parameters<typeof actual.setIntegrityTokenProvider>
        ) => {
            mockSetIntegrityTokenProvider(...args)
            return actual.setIntegrityTokenProvider(...args)
        },
    }
})

vi.mock('@perawallet/wallet-extension-platform-chrome', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-extension-platform-chrome')
    >('@perawallet/wallet-extension-platform-chrome')
    return {
        ...actual,
        ensureDeviceInstallationID: async () => 'install-1',
    }
})

vi.mock('@perawallet/wallet-core-browser-runtime', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-browser-runtime')
    >('@perawallet/wallet-core-browser-runtime')
    return {
        ...actual,
        signChallenge: mockSignChallenge,
        exportInstallPublicKey: mockExportPublicKey,
        // Real implementations touch IndexedDB / chrome.storage internals this
        // suite doesn't otherwise exercise — mocked so the 403 tests can assert
        // on call counts directly instead of inspecting storage side effects.
        clearInstallKey: mockClearInstallKey,
        clearSessionIntegrityToken: mockClearSessionIntegrityToken,
        clearEnrolmentMarker: mockClearEnrolmentMarker,
        getEnrolmentMarker: mockGetEnrolmentMarker,
        getInstallKeyId: mockGetInstallKeyId,
    }
})

vi.mock('@perawallet/wallet-core-config', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-config')
    >('@perawallet/wallet-core-config')
    return {
        ...actual,
        config: {
            ...actual.config,
            webIntegrityMintEnabled: true,
            webIntegrityEnrolEnabled: true,
        },
    }
})

const NOW = Date.parse('2026-08-04T12:00:00.000Z')

const jwt = (claims: Record<string, unknown>): string =>
    `header.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.signature`
const ENROLLED_JWT = jwt({ platform: 'web', enr: true })
const UNENROLLED_JWT = jwt({ platform: 'web' })

const forbidden = (code?: string) =>
    Object.assign(new Error('forbidden'), {
        status: 403,
        originalError: code ? { data: { error: 'x', code } } : undefined,
    })

// vi.doMock isn't scoped to one test — it persists for every subsequent
// dynamic import in the file until something re-registers the factory.
// withMintFlagOff and withEnrolFlagOff wrap the tests that need a flag off in a
// try/finally, so the leak can never reach whatever test runs next. A
// file-level afterEach restoring it makes an unrelated vitest mock-timing race
// in this file fire more often.
const mockMintFlag = (enabled: boolean, isEnrolEnabled = true): void => {
    vi.doMock('@perawallet/wallet-core-config', async () => {
        const actual = await vi.importActual<
            typeof import('@perawallet/wallet-core-config')
        >('@perawallet/wallet-core-config')
        return {
            ...actual,
            config: {
                ...actual.config,
                webIntegrityMintEnabled: enabled,
                webIntegrityEnrolEnabled: isEnrolEnabled,
            },
        }
    })
}

const withMintFlagOff = async (fn: () => Promise<void>): Promise<void> => {
    mockMintFlag(false)
    try {
        await fn()
    } finally {
        mockMintFlag(true)
    }
}

const withEnrolFlagOff = async (fn: () => Promise<void>): Promise<void> => {
    mockMintFlag(true, false)
    try {
        await fn()
    } finally {
        mockMintFlag(true)
    }
}

describe('ensureIntegrityToken', () => {
    let fake: LocalChromeFake

    beforeAll(() => {
        vi.useFakeTimers()
    })

    afterAll(() => {
        vi.useRealTimers()
    })

    beforeEach(async () => {
        vi.clearAllMocks()
        vi.resetModules()
        vi.setSystemTime(NOW)
        fake = createLocalChromeFake()
        globalThis.chrome = fake.chrome
        mockGetEnrolmentMarker.mockResolvedValue(null)
        mockRequestChallenge.mockResolvedValue('challenge-value')
        mockSignChallenge.mockResolvedValue('sig-base64')
        mockExportPublicKey.mockResolvedValue('spki-base64')
        mockAttestDevice.mockResolvedValue({
            integrityToken: 'jwt-value',
            expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
        })
        // The backend's own check refuses the token unless a test says otherwise.
        mockVerifyIntegrityToken.mockRejectedValue(
            Object.assign(new Error('Unauthorized'), { status: 401 }),
        )
    })

    it('mints and persists a token when none exists', async () => {
        const { ensureIntegrityToken } = await import('../integrity')
        const { getSessionIntegrityToken } =
            await import('@perawallet/wallet-core-browser-runtime')

        await ensureIntegrityToken()

        expect(mockAttestDevice).toHaveBeenCalledWith(
            expect.objectContaining({
                payload: {
                    deviceInstallationId: 'install-1',
                    platform: 'web',
                    publicKey: 'spki-base64',
                    signature: 'sig-base64',
                },
            }),
        )
        const stored = await getSessionIntegrityToken()
        expect(stored?.integrityToken).toBe('jwt-value')
        expect(stored?.mintedAt).toBe(new Date(NOW).toISOString())
    })

    it("mints against the wallet mode's deployment, whatever the Algorand override", async () => {
        fake.local.set(
            'kv:network-store',
            JSON.stringify({
                state: {
                    mode: 'developer',
                    network: 'betanet',
                    selectedNetworkByChain: { algorand: 'betanet' },
                },
                version: 3,
            }),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockRequestChallenge).toHaveBeenCalledWith(
            expect.objectContaining({ deployment: 'developer' }),
        )
        expect(mockAttestDevice).toHaveBeenCalledWith(
            expect.objectContaining({ deployment: 'developer' }),
        )
    })

    it('does nothing when a fresh token is already present', async () => {
        const { ensureIntegrityToken } = await import('../integrity')
        await ensureIntegrityToken()
        mockAttestDevice.mockClear()

        await ensureIntegrityToken()

        expect(mockAttestDevice).not.toHaveBeenCalled()
    })

    it('re-mints once the token passes 60% of its lifetime', async () => {
        const { ensureIntegrityToken } = await import('../integrity')
        await ensureIntegrityToken()
        mockAttestDevice.mockClear()

        // 15-minute TTL, refresh threshold at 9 minutes.
        vi.setSystemTime(NOW + 10 * 60 * 1000)
        await ensureIntegrityToken()

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
    })

    it('is single-flight under concurrent callers', async () => {
        const { ensureIntegrityToken } = await import('../integrity')

        await Promise.all([
            ensureIntegrityToken(),
            ensureIntegrityToken(),
            ensureIntegrityToken(),
        ])

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
    })

    // The default succeeding mock above can't reach this path: single-flight
    // alone only proves the freshness re-check works. This proves the backoff
    // gate is ALSO re-checked inside the lock, so a caller queued behind a
    // failing mint doesn't fire its own doomed attempt once it's their turn.
    it('does not let a queued caller retry a still-active backoff set by a concurrent failure', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await Promise.all([
            ensureIntegrityToken(),
            ensureIntegrityToken(),
            ensureIntegrityToken(),
        ])

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
    })

    it('does not throw when minting fails', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await expect(ensureIntegrityToken()).resolves.toBeUndefined()
    })

    it('backs off after a failure instead of retrying immediately', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()
        mockAttestDevice.mockClear()
        await ensureIntegrityToken()

        // A permanently-4xx backend is the EXPECTED steady state of this step;
        // without backoff every install would attempt a doomed mint per tick.
        expect(mockAttestDevice).not.toHaveBeenCalled()
    })

    it('retries once the backoff window elapses', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')
        await ensureIntegrityToken()
        mockAttestDevice.mockClear()

        vi.setSystemTime(NOW + 6 * 60 * 1000)
        await ensureIntegrityToken()

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
    })

    it('clears the install key and session token on a 403 (revoked) failure', async () => {
        mockAttestDevice.mockRejectedValue(
            Object.assign(new Error('revoked'), { status: 403 }),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearInstallKey).toHaveBeenCalledTimes(1)
        expect(mockClearSessionIntegrityToken).toHaveBeenCalledTimes(1)
    })

    // Companion to the 403 case above: without this, a regression that fires
    // the clears on ANY failure (rather than only a 403) would pass both
    // tests, since the 403 test alone can't tell "cleared because 403" apart
    // from "cleared unconditionally".
    it('does not clear identity on a non-403 failure', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearInstallKey).not.toHaveBeenCalled()
        expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
    })

    it('keeps the key and asks for enrolment on APP_INTEGRITY_ENROLMENT_REQUIRED', async () => {
        mockAttestDevice.mockRejectedValueOnce(
            forbidden('APP_INTEGRITY_ENROLMENT_REQUIRED'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearInstallKey).not.toHaveBeenCalled()
        expect(mockClearEnrolmentMarker).toHaveBeenCalledWith('live')
        expect(fake.session.has('integrity:enrol-needed')).toBe(true)
        expect(fake.session.has('integrity:backoff')).toBe(true)
    })

    it('backs enrolment off when ENROLMENT_REQUIRED contradicts a marker for this key', async () => {
        mockGetEnrolmentMarker.mockResolvedValue({
            kid: 'kid-current',
            enrolledAt: 'x',
        })
        mockAttestDevice.mockRejectedValueOnce(
            forbidden('APP_INTEGRITY_ENROLMENT_REQUIRED'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockGetEnrolmentMarker).toHaveBeenCalledWith('live')
        expect(fake.session.has('integrity:enrol-backoff')).toBe(true)
        expect(mockClearEnrolmentMarker).toHaveBeenCalledWith('live')
        expect(fake.session.has('integrity:enrol-needed')).toBe(true)
    })

    it('keeps an enrolment that landed while a refused attest was in flight', async () => {
        mockAttestDevice.mockImplementationOnce(async () => {
            vi.setSystemTime(NOW + 1000)
            mockGetEnrolmentMarker.mockResolvedValue({
                kid: 'kid-current',
                enrolledAt: new Date().toISOString(),
            })
            throw forbidden('APP_INTEGRITY_ENROLMENT_REQUIRED')
        })
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearEnrolmentMarker).not.toHaveBeenCalled()
        expect(fake.session.has('integrity:enrol-needed')).toBe(false)
        expect(fake.session.has('integrity:enrol-backoff')).toBe(false)
        // A mint backoff here would hold the mint the enrolment queued.
        expect(fake.session.has('integrity:backoff')).toBe(false)
    })

    it.each([
        ['no marker', null],
        // Dated inside the mint, so only the key id tells it apart from an
        // enrolment that just landed.
        [
            'a marker for another key',
            { kid: 'kid-old', enrolledAt: new Date(NOW + 1000).toISOString() },
        ],
    ])(
        'leaves enrolment unthrottled on ENROLMENT_REQUIRED with %s',
        async (_label, marker) => {
            mockGetEnrolmentMarker.mockResolvedValue(marker)
            mockAttestDevice.mockImplementationOnce(async () => {
                vi.setSystemTime(NOW + 1000)
                throw forbidden('APP_INTEGRITY_ENROLMENT_REQUIRED')
            })
            const { ensureIntegrityToken } = await import('../integrity')

            await ensureIntegrityToken()

            expect(fake.session.has('integrity:enrol-backoff')).toBe(false)
            expect(fake.session.has('integrity:enrol-needed')).toBe(true)
        },
    )

    it('drops the key and asks for enrolment on APP_INTEGRITY_REVOKED', async () => {
        mockAttestDevice.mockRejectedValueOnce(
            forbidden('APP_INTEGRITY_REVOKED'),
        )
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearInstallKey).toHaveBeenCalledTimes(1)
        expect(mockClearSessionIntegrityToken).toHaveBeenCalledTimes(1)
        expect(fake.session.has('integrity:enrol-needed')).toBe(true)
    })

    it('drops the key without asking for enrolment on any other 403', async () => {
        mockAttestDevice.mockRejectedValueOnce(forbidden())
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(mockClearInstallKey).toHaveBeenCalledTimes(1)
        expect(fake.session.has('integrity:enrol-needed')).toBe(false)
    })

    it('clears the backoff and mints again when enrolment resumes it', async () => {
        fake.session.set('integrity:backoff', {
            failures: 3,
            nextAttemptAt: Date.now() + 3_600_000,
        })
        const { resumeIntegrityMint } = await import('../integrity')

        await resumeIntegrityMint()

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
        expect(fake.session.has('integrity:backoff')).toBe(false)
    })

    it('clears backoff state once a mint succeeds after a prior failure', async () => {
        mockAttestDevice.mockRejectedValueOnce(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')
        const { INTEGRITY_BACKOFF_SESSION_KEY } =
            await import('@perawallet/wallet-core-browser-runtime')

        await ensureIntegrityToken()
        expect(fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY)).toBeDefined()

        // Past the 5-minute floor set by the failure above; attestDevice now
        // resolves (the mockRejectedValueOnce above was already consumed).
        vi.setSystemTime(NOW + 6 * 60 * 1000)
        await ensureIntegrityToken()

        expect(fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY)).toBeUndefined()
    })

    it('caps the backoff delay at 60 minutes after enough consecutive failures', async () => {
        mockAttestDevice.mockRejectedValue(
            new Error('backend has no web branch'),
        )
        const { ensureIntegrityToken } = await import('../integrity')
        const { INTEGRITY_BACKOFF_SESSION_KEY } =
            await import('@perawallet/wallet-core-browser-runtime')

        // Delays double each time (5, 10, 20, 40min); the 5th failure would be
        // 80min uncapped — this only proves the clamp if driven far enough.
        let now = NOW
        for (let i = 0; i < 4; i += 1) {
            // oxlint-disable-next-line no-await-in-loop -- each iteration must
            // observe the previous failure's persisted nextAttemptAt.
            await ensureIntegrityToken()
            const state = fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY) as {
                nextAttemptAt: number
            }
            now = state.nextAttemptAt
            vi.setSystemTime(now)
        }

        await ensureIntegrityToken()
        const state = fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY) as {
            failures: number
            nextAttemptAt: number
        }

        expect(state.failures).toBe(5)
        expect(state.nextAttemptAt - now).toBe(60 * 60 * 1000)
    })

    it('does nothing at all when the mint flag is off', async () =>
        withMintFlagOff(async () => {
            vi.resetModules()
            const { ensureIntegrityToken } = await import('../integrity')

            await ensureIntegrityToken()

            expect(mockRequestChallenge).not.toHaveBeenCalled()
        }))
})

describe('integrity failures, recovery and control', () => {
    let fake: LocalChromeFake

    beforeAll(() => {
        vi.useFakeTimers()
    })

    afterAll(() => {
        vi.useRealTimers()
    })

    beforeEach(async () => {
        vi.clearAllMocks()
        vi.resetModules()
        vi.setSystemTime(NOW)
        fake = createLocalChromeFake()
        globalThis.chrome = fake.chrome
        mockGetEnrolmentMarker.mockResolvedValue(null)
        mockRequestChallenge.mockResolvedValue('challenge-value')
        mockSignChallenge.mockResolvedValue('sig-base64')
        mockExportPublicKey.mockResolvedValue('spki-base64')
        mockAttestDevice.mockResolvedValue({
            integrityToken: 'jwt-value',
            expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
        })
        // The backend's own check refuses the token unless a test says otherwise.
        mockVerifyIntegrityToken.mockRejectedValue(
            Object.assign(new Error('Unauthorized'), { status: 401 }),
        )
    })

    const keys = () => import('@perawallet/wallet-core-browser-runtime')
    const networkError = async (
        kind: 'offline' | 'server',
        status?: number,
    ) => {
        const { PeraNetworkError } =
            await import('@perawallet/wallet-core-shared')
        return new PeraNetworkError(kind, { status })
    }

    it('records a failure that never got an answer without advancing the backoff', async () => {
        mockAttestDevice.mockRejectedValue(await networkError('offline'))
        const { ensureIntegrityToken } = await import('../integrity')
        const {
            INTEGRITY_BACKOFF_SESSION_KEY,
            INTEGRITY_LAST_FAILURE_SESSION_KEY,
        } = await keys()

        await ensureIntegrityToken()

        expect(fake.session.get(INTEGRITY_LAST_FAILURE_SESSION_KEY)).toEqual({
            phase: 'mint',
            at: NOW,
            isTransport: true,
        })
        expect(fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY)).toBeUndefined()
    })

    it('records a 5xx with its status and advances the backoff', async () => {
        mockAttestDevice.mockRejectedValue(await networkError('server', 503))
        const { ensureIntegrityToken } = await import('../integrity')
        const {
            INTEGRITY_BACKOFF_SESSION_KEY,
            INTEGRITY_LAST_FAILURE_SESSION_KEY,
        } = await keys()

        await ensureIntegrityToken()

        expect(fake.session.get(INTEGRITY_LAST_FAILURE_SESSION_KEY)).toEqual({
            phase: 'mint',
            status: 503,
            at: NOW,
            isTransport: false,
        })
        expect(fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY)).toEqual({
            failures: 1,
            nextAttemptAt: NOW + 5 * 60 * 1000,
        })
    })

    it('records the attest code of a refused mint', async () => {
        mockAttestDevice.mockRejectedValue(
            forbidden('APP_INTEGRITY_ENROLMENT_REQUIRED'),
        )
        const { ensureIntegrityToken } = await import('../integrity')
        const { INTEGRITY_LAST_FAILURE_SESSION_KEY } = await keys()

        await ensureIntegrityToken()

        expect(
            fake.session.get(INTEGRITY_LAST_FAILURE_SESSION_KEY),
        ).toMatchObject({
            phase: 'mint',
            status: 403,
            code: 'APP_INTEGRITY_ENROLMENT_REQUIRED',
        })
    })

    it('clears the mint failure once a mint succeeds', async () => {
        mockAttestDevice.mockRejectedValueOnce(await networkError('offline'))
        const { ensureIntegrityToken } = await import('../integrity')
        const { INTEGRITY_LAST_FAILURE_SESSION_KEY } = await keys()
        await ensureIntegrityToken()

        await ensureIntegrityToken()

        expect(
            fake.session.get(INTEGRITY_LAST_FAILURE_SESSION_KEY),
        ).toBeUndefined()
    })

    it('backs off only a minute while the current token still lives', async () => {
        const { INTEGRITY_TOKEN_SESSION_KEY, INTEGRITY_BACKOFF_SESSION_KEY } =
            await keys()
        fake.session.set(INTEGRITY_TOKEN_SESSION_KEY, {
            integrityToken: 'old-jwt',
            mintedAt: new Date(NOW - 10 * 60 * 1000).toISOString(),
            expiresAt: new Date(NOW + 5 * 60 * 1000).toISOString(),
            deviceInstallationId: 'install-1',
        })
        mockAttestDevice.mockRejectedValue(await networkError('server', 502))
        const { ensureIntegrityToken } = await import('../integrity')

        await ensureIntegrityToken()

        expect(fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY)).toEqual({
            failures: 1,
            nextAttemptAt: NOW + 60 * 1000,
        })
    })

    it('blocks enrolment for the session at the second revocation', async () => {
        mockAttestDevice.mockRejectedValue(forbidden('APP_INTEGRITY_REVOKED'))
        const { ensureIntegrityToken } = await import('../integrity')
        const {
            INTEGRITY_REVOCATIONS_SESSION_KEY,
            INTEGRITY_ENROL_BACKOFF_SESSION_KEY,
            INTEGRITY_ENROL_NEEDED_SESSION_KEY,
        } = await keys()

        await ensureIntegrityToken()
        expect(fake.session.get(INTEGRITY_REVOCATIONS_SESSION_KEY)).toBe(1)
        expect(
            fake.session.get(INTEGRITY_ENROL_BACKOFF_SESSION_KEY),
        ).toBeUndefined()

        // The fresh key re-enrols, which clears the marker; the backend then
        // revokes it too.
        fake.session.delete(INTEGRITY_ENROL_NEEDED_SESSION_KEY)
        vi.setSystemTime(NOW + 6 * 60 * 1000)
        await ensureIntegrityToken()

        expect(fake.session.get(INTEGRITY_REVOCATIONS_SESSION_KEY)).toBe(2)
        expect(
            (
                fake.session.get(INTEGRITY_ENROL_BACKOFF_SESSION_KEY) as {
                    nextAttemptAt: number
                }
            ).nextAttemptAt,
        ).toBe(NOW + 6 * 60 * 1000 + 24 * 60 * 60 * 1000)
    })

    describe('an unenrolled attest answer', () => {
        const unenrolled = {
            integrityToken: UNENROLLED_JWT,
            expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
        }

        beforeEach(() => {
            mockAttestDevice.mockResolvedValue(unenrolled)
        })

        it('asks for enrolment instead of storing the token', async () => {
            const {
                INTEGRITY_TOKEN_SESSION_KEY,
                INTEGRITY_BACKOFF_SESSION_KEY,
                INTEGRITY_LAST_FAILURE_SESSION_KEY,
                INTEGRITY_ENROL_BACKOFF_SESSION_KEY,
                INTEGRITY_ENROL_NEEDED_SESSION_KEY,
            } = await keys()
            fake.session.set(INTEGRITY_BACKOFF_SESSION_KEY, {
                failures: 1,
                nextAttemptAt: NOW - 1,
            })
            fake.session.set(INTEGRITY_LAST_FAILURE_SESSION_KEY, {
                phase: 'mint',
                status: 503,
                at: NOW - 60 * 1000,
                isTransport: false,
            })
            const { ensureIntegrityToken } = await import('../integrity')
            const { readIntegrityToken } =
                await import('@perawallet/wallet-core-shared')
            const { installIntegrityRenewal } = await import('../integrity')
            installIntegrityRenewal()

            await ensureIntegrityToken()

            expect(fake.session.has(INTEGRITY_TOKEN_SESSION_KEY)).toBe(false)
            expect(readIntegrityToken()).toBeNull()
            expect(fake.session.get(INTEGRITY_ENROL_NEEDED_SESSION_KEY)).toBe(
                NOW,
            )
            expect(fake.session.has(INTEGRITY_BACKOFF_SESSION_KEY)).toBe(false)
            expect(fake.session.has(INTEGRITY_LAST_FAILURE_SESSION_KEY)).toBe(
                false,
            )
            expect(fake.session.has(INTEGRITY_ENROL_BACKOFF_SESSION_KEY)).toBe(
                false,
            )
        })

        it.each([
            ['an earlier enrolment', new Date(NOW - 60 * 1000).toISOString()],
            ['an unreadable enrolment date', 'x'],
            [
                'an enrolment dated by a clock since set back',
                new Date(NOW + 24 * 60 * 60 * 1000).toISOString(),
            ],
        ])(
            'backs enrolment off when it contradicts %s for this key',
            async (_label, enrolledAt) => {
                mockGetEnrolmentMarker.mockResolvedValue({
                    kid: 'kid-current',
                    enrolledAt,
                })
                const {
                    INTEGRITY_ENROL_BACKOFF_SESSION_KEY,
                    INTEGRITY_ENROL_NEEDED_SESSION_KEY,
                } = await keys()
                const { ensureIntegrityToken } = await import('../integrity')

                await ensureIntegrityToken()
                await ensureIntegrityToken()

                expect(
                    fake.session.has(INTEGRITY_ENROL_BACKOFF_SESSION_KEY),
                ).toBe(true)
                expect(mockClearEnrolmentMarker).toHaveBeenCalledWith('live')
                expect(
                    fake.session.has(INTEGRITY_ENROL_NEEDED_SESSION_KEY),
                ).toBe(true)
                expect(mockAttestDevice).toHaveBeenCalledTimes(1)
            },
        )

        it('keeps an enrolment that landed while the attest was in flight', async () => {
            mockAttestDevice.mockImplementation(async () => {
                vi.setSystemTime(NOW + 1000)
                mockGetEnrolmentMarker.mockResolvedValue({
                    kid: 'kid-current',
                    enrolledAt: new Date().toISOString(),
                })
                return unenrolled
            })
            const {
                INTEGRITY_TOKEN_SESSION_KEY,
                INTEGRITY_ENROL_BACKOFF_SESSION_KEY,
                INTEGRITY_ENROL_NEEDED_SESSION_KEY,
            } = await keys()
            const { ensureIntegrityToken } = await import('../integrity')

            await ensureIntegrityToken()

            expect(fake.session.has(INTEGRITY_TOKEN_SESSION_KEY)).toBe(false)
            expect(mockClearEnrolmentMarker).not.toHaveBeenCalled()
            expect(fake.session.has(INTEGRITY_ENROL_NEEDED_SESSION_KEY)).toBe(
                false,
            )
            expect(fake.session.has(INTEGRITY_ENROL_BACKOFF_SESSION_KEY)).toBe(
                false,
            )
        })

        it('keeps the live token when a renewal comes back unenrolled', async () => {
            const { INTEGRITY_TOKEN_SESSION_KEY } = await keys()
            const live = {
                integrityToken: ENROLLED_JWT,
                mintedAt: new Date(NOW - 10 * 60 * 1000).toISOString(),
                expiresAt: new Date(NOW + 5 * 60 * 1000).toISOString(),
                deviceInstallationId: 'install-1',
            }
            fake.session.set(INTEGRITY_TOKEN_SESSION_KEY, live)
            const { ensureIntegrityToken } = await import('../integrity')

            await ensureIntegrityToken()

            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
            expect(fake.session.get(INTEGRITY_TOKEN_SESSION_KEY)).toEqual(live)
            expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
        })

        it('stores the token when enrolment is not enabled', async () =>
            withEnrolFlagOff(async () => {
                const {
                    INTEGRITY_TOKEN_SESSION_KEY,
                    INTEGRITY_ENROL_NEEDED_SESSION_KEY,
                } = await keys()
                const { ensureIntegrityToken } = await import('../integrity')

                await ensureIntegrityToken()

                expect(
                    fake.session.get(INTEGRITY_TOKEN_SESSION_KEY),
                ).toMatchObject({ integrityToken: UNENROLLED_JWT })
                expect(
                    fake.session.has(INTEGRITY_ENROL_NEEDED_SESSION_KEY),
                ).toBe(false)
            }))
    })

    describe('control from extension pages', () => {
        const control = (message: Record<string, unknown>) => ({
            scope: 'pera-integrity-control',
            ...message,
        })

        it('clears the backoff and mints on a retry', async () => {
            mockAttestDevice.mockRejectedValueOnce(
                await networkError('server', 503),
            )
            const { ensureIntegrityToken, handleIntegrityControl } =
                await import('../integrity')
            await ensureIntegrityToken()
            mockAttestDevice.mockClear()

            await handleIntegrityControl(control({ kind: 'retry' }))

            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
        })

        it('ignores a second retry within thirty seconds', async () => {
            mockAttestDevice.mockRejectedValue(
                await networkError('server', 503),
            )
            const { handleIntegrityControl } = await import('../integrity')
            await handleIntegrityControl(control({ kind: 'retry' }))
            mockAttestDevice.mockClear()

            vi.setSystemTime(NOW + 20 * 1000)
            await handleIntegrityControl(control({ kind: 'retry' }))

            expect(mockAttestDevice).not.toHaveBeenCalled()
        })

        it("does not let an automatic soft retry hold back the user's Retry", async () => {
            mockAttestDevice.mockRejectedValue(
                await networkError('server', 503),
            )
            const { handleIntegrityControl } = await import('../integrity')
            await handleIntegrityControl(control({ kind: 'retry', soft: true }))
            mockAttestDevice.mockClear()

            vi.setSystemTime(NOW + 5 * 1000)
            await handleIntegrityControl(control({ kind: 'retry' }))

            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
        })

        it('answers an automatic retry at once after a failure that never got an answer', async () => {
            mockAttestDevice.mockRejectedValueOnce(
                await networkError('offline'),
            )
            const { ensureIntegrityToken, handleIntegrityControl } =
                await import('../integrity')
            await ensureIntegrityToken()
            mockAttestDevice.mockClear()

            vi.setSystemTime(NOW + 10 * 1000)
            await handleIntegrityControl(control({ kind: 'retry', soft: true }))

            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
        })

        it('honours a soft retry only once the last failure is a minute old', async () => {
            mockAttestDevice.mockRejectedValue(
                await networkError('server', 503),
            )
            const { ensureIntegrityToken, handleIntegrityControl } =
                await import('../integrity')
            await ensureIntegrityToken()
            mockAttestDevice.mockClear()

            vi.setSystemTime(NOW + 40 * 1000)
            await handleIntegrityControl(control({ kind: 'retry', soft: true }))
            expect(mockAttestDevice).not.toHaveBeenCalled()

            vi.setSystemTime(NOW + 61 * 1000)
            await handleIntegrityControl(control({ kind: 'retry', soft: true }))
            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
        })

        const storeToken = async (token: string, mintedAgoMs: number) => {
            const { INTEGRITY_TOKEN_SESSION_KEY } = await keys()
            const expiresAt = NOW + 14 * 60 * 1000
            fake.session.set(INTEGRITY_TOKEN_SESSION_KEY, {
                integrityToken: token,
                mintedAt: new Date(NOW - mintedAgoMs).toISOString(),
                expiresAt: new Date(expiresAt).toISOString(),
                deviceInstallationId: 'install-1',
            })
            mockClearSessionIntegrityToken.mockImplementation(async () => {
                fake.session.delete(INTEGRITY_TOKEN_SESSION_KEY)
            })
            return expiresAt
        }

        it('drops a rejected token and mints a new one, once per token', async () => {
            const expiresAt = await storeToken('refused-jwt', 5 * 60 * 1000)
            mockAttestDevice.mockRejectedValue(
                await networkError('server', 503),
            )
            const { handleIntegrityControl } = await import('../integrity')
            const rejected = control({
                kind: 'token-rejected',
                tokenExpiresAt: expiresAt,
            })

            await handleIntegrityControl(rejected)
            expect(mockClearSessionIntegrityToken).toHaveBeenCalledTimes(1)
            expect(mockAttestDevice).toHaveBeenCalledTimes(1)

            await storeToken('refused-jwt', 5 * 60 * 1000)
            await handleIntegrityControl(rejected)

            expect(mockClearSessionIntegrityToken).toHaveBeenCalledTimes(1)
        })

        it("takes the refusal of an enrolled token it just minted as the backend's answer, not a reason to mint again", async () => {
            const expiresAt = await storeToken(ENROLLED_JWT, 10 * 1000)
            const { handleIntegrityControl } = await import('../integrity')
            const {
                INTEGRITY_LAST_FAILURE_SESSION_KEY,
                INTEGRITY_BACKOFF_SESSION_KEY,
                INTEGRITY_TOKEN_SESSION_KEY,
            } = await keys()

            await handleIntegrityControl(
                control({ kind: 'token-rejected', tokenExpiresAt: expiresAt }),
            )

            expect(mockAttestDevice).not.toHaveBeenCalled()
            expect(fake.session.has(INTEGRITY_TOKEN_SESSION_KEY)).toBe(false)
            expect(
                fake.session.get(INTEGRITY_LAST_FAILURE_SESSION_KEY),
            ).toMatchObject({
                phase: 'mint',
                status: 401,
                isTransport: false,
            })
            expect(
                fake.session.get(INTEGRITY_BACKOFF_SESSION_KEY),
            ).toMatchObject({
                failures: 1,
            })
        })

        it("keeps an enrolled token the backend's own check still accepts: the refusal was that route's, not an outage", async () => {
            mockVerifyIntegrityToken.mockResolvedValue({
                ok: true,
                deviceInstallationId: 'install-1',
                platform: 'web',
            })
            const expiresAt = await storeToken(ENROLLED_JWT, 10 * 1000)
            const { handleIntegrityControl } = await import('../integrity')
            const {
                INTEGRITY_LAST_FAILURE_SESSION_KEY,
                INTEGRITY_BACKOFF_SESSION_KEY,
                INTEGRITY_TOKEN_SESSION_KEY,
            } = await keys()

            await handleIntegrityControl(
                control({ kind: 'token-rejected', tokenExpiresAt: expiresAt }),
            )

            expect(mockVerifyIntegrityToken).toHaveBeenCalledWith(
                expect.objectContaining({ integrityToken: ENROLLED_JWT }),
            )
            expect(mockAttestDevice).not.toHaveBeenCalled()
            expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
            expect(fake.session.get(INTEGRITY_TOKEN_SESSION_KEY)).toMatchObject(
                { integrityToken: ENROLLED_JWT },
            )
            expect(fake.session.has(INTEGRITY_LAST_FAILURE_SESSION_KEY)).toBe(
                false,
            )
            expect(fake.session.has(INTEGRITY_BACKOFF_SESSION_KEY)).toBe(false)
        })

        it("keeps an older enrolled token the backend's own check still accepts, rather than minting another", async () => {
            mockVerifyIntegrityToken.mockResolvedValue({
                ok: true,
                deviceInstallationId: 'install-1',
                platform: 'web',
            })
            const expiresAt = await storeToken(ENROLLED_JWT, 5 * 60 * 1000)
            const { handleIntegrityControl } = await import('../integrity')

            await handleIntegrityControl(
                control({ kind: 'token-rejected', tokenExpiresAt: expiresAt }),
            )

            expect(mockAttestDevice).not.toHaveBeenCalled()
            expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
        })

        it('asks the backend about a token only once, however many routes refuse it', async () => {
            mockVerifyIntegrityToken.mockResolvedValue({
                ok: true,
                deviceInstallationId: 'install-1',
                platform: 'web',
            })
            const expiresAt = await storeToken(ENROLLED_JWT, 10 * 1000)
            const { handleIntegrityControl } = await import('../integrity')
            const rejected = control({
                kind: 'token-rejected',
                tokenExpiresAt: expiresAt,
            })

            await handleIntegrityControl(rejected)
            await handleIntegrityControl(rejected)

            expect(mockVerifyIntegrityToken).toHaveBeenCalledTimes(1)
        })

        it('leaves alone a token minted while the backend checked the refused one', async () => {
            const expiresAt = await storeToken(ENROLLED_JWT, 10 * 1000)
            const {
                INTEGRITY_TOKEN_SESSION_KEY,
                INTEGRITY_LAST_FAILURE_SESSION_KEY,
            } = await keys()
            const successor = {
                integrityToken: 'successor-jwt',
                mintedAt: new Date(NOW).toISOString(),
                expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
                deviceInstallationId: 'install-1',
            }
            mockVerifyIntegrityToken.mockImplementation(async () => {
                fake.session.set(INTEGRITY_TOKEN_SESSION_KEY, successor)
                throw Object.assign(new Error('Unauthorized'), { status: 401 })
            })
            const { handleIntegrityControl } = await import('../integrity')

            await handleIntegrityControl(
                control({ kind: 'token-rejected', tokenExpiresAt: expiresAt }),
            )

            expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
            expect(fake.session.get(INTEGRITY_TOKEN_SESSION_KEY)).toEqual(
                successor,
            )
            expect(fake.session.has(INTEGRITY_LAST_FAILURE_SESSION_KEY)).toBe(
                false,
            )
        })

        it('mints no token while enrolment is still to do', async () => {
            const { INTEGRITY_ENROL_NEEDED_SESSION_KEY } = await keys()
            fake.session.set(INTEGRITY_ENROL_NEEDED_SESSION_KEY, NOW)
            const { ensureIntegrityToken } = await import('../integrity')

            await ensureIntegrityToken()

            expect(mockAttestDevice).not.toHaveBeenCalled()
        })

        it('replaces a token that still lives once the install enrols', async () => {
            await storeToken(UNENROLLED_JWT, 2 * 60 * 1000)
            const { replaceTokenAfterEnrolment } = await import('../integrity')
            const { INTEGRITY_TOKEN_SESSION_KEY } = await keys()
            mockAttestDevice.mockResolvedValue({
                integrityToken: ENROLLED_JWT,
                expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
            })

            await replaceTokenAfterEnrolment()

            expect(mockAttestDevice).toHaveBeenCalledTimes(1)
            expect(fake.session.get(INTEGRITY_TOKEN_SESSION_KEY)).toMatchObject(
                { integrityToken: ENROLLED_JWT },
            )
        })

        it('ignores a rejection naming a token it has since replaced', async () => {
            const expiresAt = await storeToken('newer-jwt', 5 * 60 * 1000)
            const { handleIntegrityControl } = await import('../integrity')

            await handleIntegrityControl(
                control({
                    kind: 'token-rejected',
                    tokenExpiresAt: expiresAt - 60 * 1000,
                }),
            )

            expect(mockClearSessionIntegrityToken).not.toHaveBeenCalled()
            expect(mockAttestDevice).not.toHaveBeenCalled()
        })

        it('takes control from an extension page', async () => {
            mockAttestDevice.mockRejectedValueOnce(
                await networkError('server', 503),
            )
            const { ensureIntegrityToken, installIntegrityControlRoute } =
                await import('../integrity')
            const { EXTENSION_PAGE_SENDER } = await import('./chrome-fake')
            installIntegrityControlRoute()
            await ensureIntegrityToken()
            mockAttestDevice.mockClear()

            await fake
                .sendMessage(control({ kind: 'retry' }), EXTENSION_PAGE_SENDER)
                .catch(() => undefined)
            await vi.waitFor(() =>
                expect(mockAttestDevice).toHaveBeenCalledTimes(1),
            )
        })

        it('takes control only from extension pages', async () => {
            mockAttestDevice.mockRejectedValueOnce(
                await networkError('server', 503),
            )
            const { ensureIntegrityToken, installIntegrityControlRoute } =
                await import('../integrity')
            installIntegrityControlRoute()
            await ensureIntegrityToken()
            mockAttestDevice.mockClear()

            // Nobody answers a refused sender, so the port closes, as in Chrome.
            await fake
                .sendMessage(control({ kind: 'retry' }), {
                    id: 'ext-id',
                    url: 'https://dapp.example/',
                    tab: { id: 7 } as chrome.tabs.Tab,
                })
                .catch(() => undefined)

            expect(mockAttestDevice).not.toHaveBeenCalled()
        })
    })
})

describe('installIntegrityRenewal', () => {
    let fake: LocalChromeFake

    beforeAll(() => {
        vi.useFakeTimers()
    })

    afterAll(() => {
        vi.useRealTimers()
    })

    beforeEach(() => {
        vi.clearAllMocks()
        vi.resetModules()
        vi.setSystemTime(NOW)
        fake = createLocalChromeFake()
        globalThis.chrome = fake.chrome
        mockRequestChallenge.mockResolvedValue('challenge-value')
        mockSignChallenge.mockResolvedValue('sig-base64')
        mockExportPublicKey.mockResolvedValue('spki-base64')
        mockAttestDevice.mockResolvedValue({
            integrityToken: 'jwt-value',
            expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
        })
    })

    it('arms the renewal alarm', async () => {
        const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        installIntegrityRenewal()
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )

        expect(fake.alarms.get(INTEGRITY_RENEW_ALARM)).toEqual({
            periodInMinutes: 5,
        })

        // installIntegrityRenewal also fires an opportunistic mint as a
        // second, independent fire-and-forget chain — draining it before
        // this test returns keeps its trailing chrome.* calls off whatever
        // fake the next test's beforeEach installs.
        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
    })

    it('registers a token provider synchronously, before any mint completes', async () => {
        const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        installIntegrityRenewal()

        // The spy assertion is what makes this falsifiable — a missing or
        // deferred registration would leave the count at 0, whereas
        // readIntegrityToken() reads null either way (registered-but-empty
        // and never-registered are indistinguishable through it alone).
        // Registered synchronously at install time so a request on an early
        // wake is not silently unauthenticated. installIntegrityRenewal also
        // fires an opportunistic mint, but that mint's first await hasn't
        // yielded yet at this point in the microtask queue.
        expect(mockSetIntegrityTokenProvider).toHaveBeenCalledTimes(1)
        expect(readIntegrityToken()).toBeNull()

        // Drain BOTH of installIntegrityRenewal's fire-and-forget chains —
        // the alarm-arm and the opportunistic mint are independent, so
        // waiting on only one leaves the other free to run a stray chrome.*
        // call against the NEXT test's fresh fake once its beforeEach
        // reassigns globalThis.chrome.
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )
        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
    })

    it('registers the provider even when the mint flag is off', async () =>
        withMintFlagOff(async () => {
            vi.resetModules()
            const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
                await import('../integrity')

            installIntegrityRenewal()

            expect(mockSetIntegrityTokenProvider).toHaveBeenCalledTimes(1)
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(false)
        }))

    it('mints on the alarm tick', async () => {
        const { handleIntegrityAlarm, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')

        await handleIntegrityAlarm({
            name: INTEGRITY_RENEW_ALARM,
        } as chrome.alarms.Alarm)

        expect(mockAttestDevice).toHaveBeenCalledTimes(1)
    })

    it('ignores alarms it does not own', async () => {
        const { handleIntegrityAlarm } = await import('../integrity')

        await handleIntegrityAlarm({
            name: 'pera-wc-heartbeat',
        } as chrome.alarms.Alarm)

        expect(mockAttestDevice).not.toHaveBeenCalled()
    })
})

describe('the module-scoped token cache backing the provider', () => {
    let fake: LocalChromeFake

    beforeAll(() => {
        vi.useFakeTimers()
    })

    afterAll(() => {
        vi.useRealTimers()
    })

    beforeEach(() => {
        vi.clearAllMocks()
        vi.resetModules()
        vi.setSystemTime(NOW)
        fake = createLocalChromeFake()
        globalThis.chrome = fake.chrome
        mockRequestChallenge.mockResolvedValue('challenge-value')
        mockSignChallenge.mockResolvedValue('sig-base64')
        mockExportPublicKey.mockResolvedValue('spki-base64')
        mockAttestDevice.mockResolvedValue({
            integrityToken: 'jwt-value',
            expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
        })
    })

    it('returns null before any mint has happened', async () => {
        const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        installIntegrityRenewal()

        expect(readIntegrityToken()).toBeNull()

        // Drain installIntegrityRenewal's fire-and-forget chains before
        // returning — see the identical comment in the installIntegrityRenewal
        // describe above for why a straggler here can corrupt a later test.
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )
        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
    })

    it('returns the token once a mint succeeds', async () => {
        const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        // installIntegrityRenewal's own fire-and-forget ensureIntegrityToken()
        // is the only mint triggered here. Awaiting via polling — rather than
        // a second, explicit ensureIntegrityToken() call — keeps this test
        // isolated to mint()'s own cache write: a second call would also pass
        // through ensureIntegrityToken's "seed cachedToken from the read-back
        // storage value" line and mask a missing write inside mint() itself.
        installIntegrityRenewal()

        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
        // Also drain the independent alarm-arm chain — see the identical
        // comment in the installIntegrityRenewal describe above.
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )
    })

    it('returns null once the cached token has expired', async () => {
        const { installIntegrityRenewal, INTEGRITY_RENEW_ALARM } =
            await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        installIntegrityRenewal()
        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )

        // Past the mocked token's expiresAt (NOW + 15min); no further mint is
        // triggered here, so this isolates the provider's own freshness check
        // from ensureIntegrityToken's re-mint logic.
        vi.setSystemTime(NOW + 16 * 60 * 1000)

        expect(readIntegrityToken()).toBeNull()
    })

    it('drops the cached token on a 403 (revoked) re-mint failure', async () => {
        const {
            installIntegrityRenewal,
            ensureIntegrityToken,
            INTEGRITY_RENEW_ALARM,
        } = await import('../integrity')
        const { readIntegrityToken } =
            await import('@perawallet/wallet-core-shared')

        installIntegrityRenewal()
        await vi.waitFor(() => expect(readIntegrityToken()).toBe('jwt-value'))
        await vi.waitFor(() =>
            expect(fake.alarms.has(INTEGRITY_RENEW_ALARM)).toBe(true),
        )

        // Past the 60% refresh threshold (15-minute TTL) so the next
        // ensureIntegrityToken call re-reads the still-cached token as
        // "existing" — the exact path that re-warms cachedToken from storage
        // before the revoked re-mint fails — rather than expiring it away and
        // masking the bug this test exists to catch.
        vi.setSystemTime(NOW + 10 * 60 * 1000)
        mockAttestDevice.mockRejectedValueOnce(
            Object.assign(new Error('revoked'), { status: 403 }),
        )

        await ensureIntegrityToken()

        expect(readIntegrityToken()).toBeNull()
    })
})

describe('isIntegrityTokenStale', () => {
    beforeEach(() => {
        vi.resetModules()
        globalThis.chrome = createLocalChromeFake().chrome
    })

    // Unparseable dates must read as stale, not fresh — the opposite reading
    // would wedge a permanently-stale-looking token as permanently fresh.
    it('treats an unparseable mintedAt as stale', async () => {
        const { isIntegrityTokenStale } = await import('../integrity')

        expect(
            isIntegrityTokenStale(
                {
                    integrityToken: 'jwt',
                    expiresAt: new Date(NOW + 15 * 60 * 1000).toISOString(),
                    mintedAt: 'not-a-date',
                    deviceInstallationId: 'install-1',
                },
                NOW,
            ),
        ).toBe(true)
    })

    it('treats an unparseable expiresAt as stale', async () => {
        const { isIntegrityTokenStale } = await import('../integrity')

        expect(
            isIntegrityTokenStale(
                {
                    integrityToken: 'jwt',
                    expiresAt: 'not-a-date',
                    mintedAt: new Date(NOW).toISOString(),
                    deviceInstallationId: 'install-1',
                },
                NOW,
            ),
        ).toBe(true)
    })
})
