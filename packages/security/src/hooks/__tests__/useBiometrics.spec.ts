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
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { createHash } from 'crypto'
import { bytesToHex } from '@perawallet/wallet-core-shared'
import { MemoryMonotonicClockService } from '@test-utils/monotonic-clock'

const kmsMocks = vi.hoisted(() => ({
    pinBytes: null as Uint8Array | null,
    biometricBytes: null as Uint8Array | null,
    commitSecret: vi.fn(),
    withSecret: vi.fn(),
    hasSecret: vi.fn(),
    removeSecret: vi.fn(),
    getSecretMetadata: vi.fn().mockReturnValue(null),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret: kmsMocks.commitSecret,
    withSecret: kmsMocks.withSecret,
    hasSecret: kmsMocks.hasSecret,
    removeSecret: kmsMocks.removeSecret,
    getSecretMetadata: kmsMocks.getSecretMetadata,
}))

const mockCheckBiometricsAvailable = vi.fn()
const mockGetAvailability = vi.fn()
const mockGetSecurityLevel = vi.fn()
const mockCheckEnrollmentBinding = vi.fn()
const mockClearEnrollmentBinding = vi.fn()
const mockCheckLegacyEnrollmentBinding = vi.fn()

const mockBiometricsService = {
    checkBiometricsAvailable: mockCheckBiometricsAvailable,
    getAvailability: mockGetAvailability,
    getSecurityLevel: mockGetSecurityLevel,
    checkEnrollmentBinding: mockCheckEnrollmentBinding,
    clearEnrollmentBinding: mockClearEnrollmentBinding,
    checkLegacyEnrollmentBinding: mockCheckLegacyEnrollmentBinding,
    beginBiometricUnwrap: vi.fn(),
}

type CeremonyResult = { success: true } | { success: false; reason: string }

/** Stands in for the native session. A cancel settles a pending ceremony. */
const unlockSession = (
    ceremony: CeremonyResult | Promise<CeremonyResult>,
    token: Uint8Array = new Uint8Array(),
) => {
    let dismiss: (result: CeremonyResult) => void = () => undefined
    const session = {
        authenticated: Promise.race([
            Promise.resolve(ceremony),
            new Promise<CeremonyResult>(resolve => {
                dismiss = resolve
            }),
        ]),
        finish: vi.fn().mockResolvedValue({ success: true, token }),
        cancel: vi.fn(async () => {
            dismiss({ success: false, reason: 'system-cancel' })
        }),
    }
    mockBiometricsService.beginBiometricUnwrap.mockReturnValue(session)
    return session
}

const keystoreMock = vi.hoisted(() => ({
    ready: Promise.resolve() as Promise<unknown>,
}))

const clockMock = vi.hoisted(() => ({
    current: null as { now: () => unknown } | null,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        biometrics: mockBiometricsService,
        monotonicClock: { now: () => clockMock.current?.now() ?? null },
    }),
    getKeystore: () => keystoreMock,
}))

// The migration step has its own spec; here the hydration is just the record read.
vi.mock('../../lockoutHydration', async () => {
    const { parsePinRecord } = await import('../../pinRecord')
    const { PIN_RECORD_KEY_ID: id } = await import('../../constants')
    const { getLiveLockout, readLockoutClocks, resolveLockout } =
        await import('../../lockout')
    return {
        hydrateLockoutState: ({
            withSecret,
        }: {
            withSecret: <T>(
                id: string,
                handler: (bytes: Uint8Array) => T,
            ) => Promise<T | null>
        }) =>
            withSecret(id, bytes => {
                const record = parsePinRecord(bytes)
                return record
                    ? {
                          failedAttempts: record.failedAttempts,
                          lockout: getLiveLockout(
                              record,
                              resolveLockout(record, readLockoutClocks()),
                          ),
                      }
                    : null
            }),
    }
})

import { useBiometrics } from '../useBiometrics'
import {
    PIN_RECORD_KEY_ID,
    BIOMETRIC_BLOB_KEY_ID,
    LEGACY_BIOMETRIC_BLOB_KEY_ID,
} from '../../constants'
import type { MonotonicLockout } from '../../lockout'
import { PIN_RECORD_VERSION, serializePinRecord } from '../../pinRecord'
import { useSecurityStore } from '../../store'

const sha256Hex = (bytes: Uint8Array): string =>
    bytesToHex(new Uint8Array(createHash('sha256').update(bytes).digest()))

const PROMPT = { title: 'Unlock', cancelLabel: 'Cancel' }

// A framed v2 blob, as `encodeBiometricBlob` writes it.
const framed = (blob: string) =>
    Uint8Array.from([2, ...new TextEncoder().encode(blob)])

const wireBlobMocks = () => {
    kmsMocks.commitSecret.mockImplementation(
        async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
            if (id === PIN_RECORD_KEY_ID) kmsMocks.pinBytes = bytes
            else kmsMocks.biometricBytes = bytes
        },
    )
    kmsMocks.withSecret.mockImplementation(
        async (id: string, handler: (bytes: Uint8Array) => unknown) => {
            const bytes =
                id === PIN_RECORD_KEY_ID
                    ? kmsMocks.pinBytes
                    : kmsMocks.biometricBytes
            if (!bytes) return null
            try {
                return await handler(bytes)
            } finally {
                bytes.fill(0)
            }
        },
    )
    kmsMocks.hasSecret.mockImplementation((id: string) => {
        if (id === PIN_RECORD_KEY_ID) return kmsMocks.pinBytes !== null
        if (id === BIOMETRIC_BLOB_KEY_ID)
            return kmsMocks.biometricBytes !== null
        return false
    })
    kmsMocks.removeSecret.mockImplementation(async (id: string) => {
        if (id === PIN_RECORD_KEY_ID) kmsMocks.pinBytes = null
        else kmsMocks.biometricBytes = null
    })
}

/**
 * Helper to render the hook and flush the initial useEffect that reads
 * isEnabled / isAvailable from storage on mount.
 */
const renderAndSettle = async () => {
    const hook = renderHook(() => useBiometrics())
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
    })
    return hook
}

// The rules are covered in createBiometricsController.spec. This is what the
// hook adds on top: the store selectors, the mount effect and the wiring of the
// app's controller.
describe('useBiometrics', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        clockMock.current = null
        kmsMocks.pinBytes = null
        kmsMocks.biometricBytes = null
        wireBlobMocks()
        keystoreMock.ready = Promise.resolve()
        // isEnabled lives in the module-level store, so it outlives a render
        // and would leak into the next test.
        useSecurityStore.getState().resetState()
        mockCheckBiometricsAvailable.mockResolvedValue(true)
        mockGetAvailability.mockResolvedValue('available')
        mockGetSecurityLevel.mockResolvedValue('strong')
        mockCheckEnrollmentBinding.mockResolvedValue('valid')
        mockCheckLegacyEnrollmentBinding.mockResolvedValue('absent')
    })

    test('initializes isEnabled from secure storage on mount', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')

        const { result } = renderHook(() => useBiometrics())

        expect(result.current.isEnabled).toBe(false)

        await waitFor(() => {
            expect(result.current.isEnabled).toBe(true)
        })
    })

    test('initializes isAvailable from biometrics service on mount', async () => {
        mockCheckBiometricsAvailable.mockResolvedValue(true)

        const { result } = renderHook(() => useBiometrics())

        expect(result.current.isAvailable).toBe(false)

        await waitFor(() => {
            expect(result.current.isAvailable).toBe(true)
        })
    })

    test('concurrent mounts share one reconcile and one availability read', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')

        const { result } = renderHook(() => [
            useBiometrics(),
            useBiometrics(),
            useBiometrics(),
            useBiometrics(),
        ])

        await waitFor(() => {
            expect(result.current.every(hook => hook.isAvailable)).toBe(true)
        })
        expect(mockCheckEnrollmentBinding).toHaveBeenCalledTimes(1)
        expect(mockCheckBiometricsAvailable).toHaveBeenCalledTimes(1)
    })

    test('reads the legacy evidence ahead of the availability read on mount', async () => {
        kmsMocks.hasSecret.mockImplementation(
            (id: string) => id === LEGACY_BIOMETRIC_BLOB_KEY_ID,
        )

        await renderAndSettle()

        const [evidenceRead] =
            mockCheckLegacyEnrollmentBinding.mock.invocationCallOrder
        const [availabilityRead] =
            mockCheckBiometricsAvailable.mock.invocationCallOrder
        expect(evidenceRead).toBeLessThan(availabilityRead!)
    })

    // The QA gap in the first revision: the reconcile cleared the blob but only
    // the calling screen's copy of isEnabled, so Settings kept showing ON while
    // the lock screen had already fallen back to PIN.
    test('a revoked blob clears isEnabled for every mounted consumer', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')

        const settings = await renderAndSettle()
        const lockScreen = await renderAndSettle()

        expect(settings.result.current.isEnabled).toBe(true)
        expect(lockScreen.result.current.isEnabled).toBe(true)

        // Enrollment replaced in OS settings while the app was running. Keyed on
        // the binding rather than on availability, which no longer revokes.
        mockCheckEnrollmentBinding.mockResolvedValue('changed')

        await act(async () => {
            await lockScreen.result.current.checkBiometricsEnabled()
        })

        expect(lockScreen.result.current.isEnabled).toBe(false)
        expect(settings.result.current.isEnabled).toBe(false)
    })

    // A decline has to stick, or the sheet returns on every unlock.
    test('acknowledgeBiometricsDisabled clears the reason without re-enabling', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')
        mockCheckEnrollmentBinding.mockResolvedValue('changed')

        const { result } = await renderAndSettle()
        await act(async () => {
            await result.current.checkBiometricsEnabled()
        })

        act(() => {
            result.current.acknowledgeBiometricsDisabled()
        })

        expect(result.current.disabledReason).toBeNull()
        expect(result.current.isEnabled).toBe(false)
    })

    // Settings shows the toggle only while `isAvailable` holds, and can be
    // mounted under the lock screen when biometrics come back.
    test('isAvailable catches up on every mounted hook once declined biometrics work again', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')
        mockCheckBiometricsAvailable.mockResolvedValue(false)
        mockGetAvailability.mockResolvedValue('none-enrolled')

        const settings = await renderAndSettle()
        const lockScreen = await renderAndSettle()
        await act(async () => {
            lockScreen.result.current.acknowledgeBiometricsDisabled()
            await new Promise(resolve => setTimeout(resolve, 0))
        })
        expect(settings.result.current.isAvailable).toBe(false)
        expect(lockScreen.result.current.isAvailable).toBe(false)

        mockCheckBiometricsAvailable.mockResolvedValue(true)
        mockGetAvailability.mockResolvedValue('available')
        await act(async () => {
            await lockScreen.result.current.checkBiometricsEnabled()
        })

        await waitFor(() => {
            expect(settings.result.current.isAvailable).toBe(true)
        })
        expect(lockScreen.result.current.isAvailable).toBe(true)
    })

    test('acknowledgeBiometricsDisabled records the reason of the render it came from', async () => {
        kmsMocks.biometricBytes = new TextEncoder().encode('123456')
        mockCheckEnrollmentBinding.mockResolvedValue('changed')

        const { result } = await renderAndSettle()
        const { acknowledgeBiometricsDisabled } = result.current
        expect(result.current.disabledReason).toBe('enrollment-changed')

        await act(async () => {
            useSecurityStore
                .getState()
                .setBiometricsDisabledReason('weak-biometric')
            acknowledgeBiometricsDisabled()
        })

        expect(
            useSecurityStore.getState().acknowledgedBiometricsDisabledReason,
        ).toBe('enrollment-changed')
        expect(result.current.disabledReason).toBeNull()
    })

    test('reports ok when the released token matches the stored hash', async () => {
        const token = new Uint8Array([4, 2])
        kmsMocks.biometricBytes = framed('ct')
        kmsMocks.getSecretMetadata.mockReturnValue({
            biometricTokenHash: sha256Hex(token),
        })
        const session = unlockSession({ success: true }, token)

        const { result } = renderHook(() => useBiometrics())
        const outcome = await act(() =>
            result.current.unlockWithBiometrics(PROMPT),
        )

        expect(outcome).toEqual({ kind: 'ok' })
        expect(session.finish).toHaveBeenCalledWith('ct')
    })

    test('refuses while the monotonic deadline holds, though the wall clock has passed it', async () => {
        clockMock.current = new MemoryMonotonicClockService({
            bootId: 'boot-1',
            elapsedMs: 1000,
        })
        const lockoutEndTime = Date.now() - 1000
        const monotonicLockout: MonotonicLockout = {
            bootId: 'boot-1',
            endElapsedMs: 60_000,
        }
        kmsMocks.biometricBytes = framed('ct')
        kmsMocks.pinBytes = serializePinRecord({
            version: PIN_RECORD_VERSION,
            salt: '00'.repeat(16),
            hash: '00'.repeat(32),
            duressSalt: '00'.repeat(16),
            duressHash: '00'.repeat(32),
            duressEnabled: 0,
            failedAttempts: 5,
            lockoutEndTime,
            monotonicLockout,
        })
        const session = unlockSession(new Promise(() => undefined))

        const { result } = renderHook(() => useBiometrics())
        const outcome = await act(() =>
            result.current.unlockWithBiometrics(PROMPT),
        )

        expect(outcome).toEqual({
            kind: 'locked',
            lockout: { lockoutEndTime, monotonicLockout },
        })
        expect(session.finish).not.toHaveBeenCalled()
    })
})
