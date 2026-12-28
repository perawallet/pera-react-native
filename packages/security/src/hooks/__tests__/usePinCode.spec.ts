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
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

const kmsMocks = vi.hoisted(() => ({
    pinBytes: null as Uint8Array | null,
    legacyDuressBytes: null as Uint8Array | null,
    biometricBytes: null as Uint8Array | null,
    commitSecret: vi.fn(),
    withSecret: vi.fn(),
    hasSecret: vi.fn(),
    removeSecret: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    useKMSService: () => ({
        commitSecret: kmsMocks.commitSecret,
        withSecret: kmsMocks.withSecret,
        hasSecret: kmsMocks.hasSecret,
        removeSecret: kmsMocks.removeSecret,
    }),
    // pinRecord.ts (transitively imported by usePinCode) calls
    // `zeroBytes` from this module inside the PBKDF2 callback. Without
    // it the callback throws as an uncaught exception and savePin /
    // verifyPin hang forever.
    zeroBytes: (...buffers: Array<Uint8Array | undefined | null>) => {
        for (const buf of buffers) {
            if (buf) buf.fill(0)
        }
    },
}))

const clockMock = vi.hoisted(() => ({
    current: null as { now: () => unknown } | null,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        monotonicClock: { now: () => clockMock.current?.now() ?? null },
    }),
}))

vi.mock('../../pbkdf2', async importOriginal =>
    (await import('../../__tests__/fastPbkdf2')).fastPbkdf2(
        await importOriginal(),
    ),
)

vi.mock('../../pinRecord', async importOriginal => {
    const actual = await importOriginal<typeof import('../../pinRecord')>()
    return {
        ...actual,
        verifyPinAgainstRecord: vi.fn(actual.verifyPinAgainstRecord),
        verifyPinAgainstDuressSlot: vi.fn(actual.verifyPinAgainstDuressSlot),
    }
})

import { MemoryMonotonicClockService } from '@test-utils/monotonic-clock'
import { usePinCode } from '../usePinCode'
import { useSecurityStore } from '../../store'
import { PinRecordUnreadableError } from '../../errors'
import {
    PIN_RECORD_KEY_ID,
    LEGACY_DURESS_PIN_RECORD_KEY_ID,
    MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
    INITIAL_LOCKOUT_SECONDS,
    AUTO_LOCK_TIMEOUT_MS,
} from '../../constants'
import { logger } from '@perawallet/wallet-core-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    PIN_RECORD_VERSION,
    applyDuressPin,
    createPinRecord,
    parsePinRecord,
    serializePinRecord,
    verifyPinAgainstDuressSlot,
    verifyPinAgainstRecord,
    type PinRecord,
} from '../../pinRecord'
import type { AutoLockStart } from '../../autoLock'
import type { MonotonicLockout } from '../../lockout'

vi.mock('../../store', () => ({
    useSecurityStore: vi.fn(),
}))

const biometricsMocks = vi.hoisted(() => ({
    disableBiometrics: vi.fn(),
    completePendingBiometricRearm: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../useBiometrics', () => ({
    useBiometrics: vi.fn(() => ({
        checkBiometricsEnabled: vi.fn().mockResolvedValue(false),
        disableBiometrics: biometricsMocks.disableBiometrics,
        completePendingBiometricRearm:
            biometricsMocks.completePendingBiometricRearm,
    })),
}))

const wireBlobMocks = () => {
    kmsMocks.commitSecret.mockImplementation(
        async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
            // Snapshot bytes via a defensive copy (mirroring production
            // commitSecret behavior). Callers now zero their input
            // buffer once commit resolves; without copying here the
            // mock's stashed reference would be wiped out from under
            // the test.
            const copy = new Uint8Array(bytes)
            if (id === PIN_RECORD_KEY_ID) kmsMocks.pinBytes = copy
            else if (id === LEGACY_DURESS_PIN_RECORD_KEY_ID)
                kmsMocks.legacyDuressBytes = copy
            else kmsMocks.biometricBytes = copy
        },
    )
    kmsMocks.withSecret.mockImplementation(
        async (id: string, handler: (bytes: Uint8Array) => unknown) => {
            const stash =
                id === PIN_RECORD_KEY_ID
                    ? kmsMocks.pinBytes
                    : id === LEGACY_DURESS_PIN_RECORD_KEY_ID
                      ? kmsMocks.legacyDuressBytes
                      : kmsMocks.biometricBytes
            if (!stash) return null
            // Mirror production `withSecret`: hand the handler a fresh
            // decrypted copy and zero THAT copy in finally. The stashed
            // bytes represent the persisted encrypted form — they must
            // survive across calls so the next `loadRecord` can read
            // them again. Zeroing `stash` directly here would wipe the
            // persisted state out from under subsequent calls (the bug
            // that broke 19 of these tests).
            const bytes = new Uint8Array(stash)
            try {
                return await handler(bytes)
            } finally {
                bytes.fill(0)
            }
        },
    )
    kmsMocks.hasSecret.mockImplementation((id: string) =>
        id === PIN_RECORD_KEY_ID
            ? kmsMocks.pinBytes !== null
            : id === LEGACY_DURESS_PIN_RECORD_KEY_ID
              ? kmsMocks.legacyDuressBytes !== null
              : kmsMocks.biometricBytes !== null,
    )
    kmsMocks.removeSecret.mockImplementation(async (id: string) => {
        if (id === PIN_RECORD_KEY_ID) kmsMocks.pinBytes = null
        else if (id === LEGACY_DURESS_PIN_RECORD_KEY_ID)
            kmsMocks.legacyDuressBytes = null
        else kmsMocks.biometricBytes = null
    })
}

describe('usePinCode', () => {
    const mockIncrementFailedAttempts = vi.fn()
    const mockSetFailedAttempts = vi.fn()
    const mockResetFailedAttempts = vi.fn()
    const mockSetLockout = vi.fn()
    let clock: MemoryMonotonicClockService
    const mockSetAutoLockStartedAt = vi.fn()
    const mockSettleLegacyPinImport = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        clock = new MemoryMonotonicClockService({
            bootId: 'boot-1',
            elapsedMs: 1000,
        })
        clockMock.current = clock
        kmsMocks.pinBytes = null
        kmsMocks.legacyDuressBytes = null
        kmsMocks.biometricBytes = null
        wireBlobMocks()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    const setupMock = (state: {
        failedAttempts: number
        lockoutEndTime: Nullable<number>
        monotonicLockout?: Nullable<MonotonicLockout>
        autoLockStartedAt?: Nullable<AutoLockStart>
    }) => {
        vi.mocked(useSecurityStore).mockImplementation(
            (selector: (state: unknown) => unknown) => {
                const fullState = {
                    failedAttempts: state.failedAttempts,
                    lockout:
                        state.lockoutEndTime === null
                            ? null
                            : {
                                  lockoutEndTime: state.lockoutEndTime,
                                  monotonicLockout:
                                      state.monotonicLockout ?? null,
                              },
                    autoLockStartedAt: state.autoLockStartedAt ?? null,
                    incrementFailedAttempts: mockIncrementFailedAttempts,
                    setFailedAttempts: mockSetFailedAttempts,
                    resetFailedAttempts: mockResetFailedAttempts,
                    setLockout: mockSetLockout,
                    setAutoLockStartedAt: mockSetAutoLockStartedAt,
                    settleLegacyPinImport: mockSettleLegacyPinImport,
                    reset: vi.fn(),
                }
                return selector(fullState)
            },
        )
    }

    test('returns correct PIN enabled state', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord(await createPinRecord('123456'))

        const { result } = renderHook(() => usePinCode())

        let isEnabled = false
        await act(async () => {
            isEnabled = await result.current.checkPinEnabled()
        })
        expect(isEnabled).toBe(true)
    }, 30_000)

    test('isLockedOut is true when lockout time is in future', () => {
        vi.useFakeTimers()
        const futureTime = Date.now() + 30000
        setupMock({ failedAttempts: 5, lockoutEndTime: futureTime })

        const { result } = renderHook(() => usePinCode())
        expect(result.current.isLockedOut).toBe(true)
    })

    test('isLockedOut is false when lockout time is in past', () => {
        vi.useFakeTimers()
        const pastTime = Date.now() - 1000
        setupMock({ failedAttempts: 5, lockoutEndTime: pastTime })

        const { result } = renderHook(() => usePinCode())
        expect(result.current.isLockedOut).toBe(false)
    })

    test('getRemainingLockoutSeconds calculates correctly', () => {
        vi.useFakeTimers()
        const futureTime = Date.now() + 45000
        setupMock({ failedAttempts: 5, lockoutEndTime: futureTime })

        const { result } = renderHook(() => usePinCode())
        expect(result.current.getRemainingLockoutSeconds()).toBe(45)
    })

    test('getRemainingLockoutSeconds is 0 when not locked out', () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        const { result } = renderHook(() => usePinCode())
        expect(result.current.getRemainingLockoutSeconds()).toBe(0)
    })

    test('stays locked out on the monotonic deadline after the wall clock jumps past it', () => {
        vi.useFakeTimers()
        const now = Date.now()
        setupMock({
            failedAttempts: 5,
            lockoutEndTime: now + 30_000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
        })
        vi.setSystemTime(now + 3_600_000)
        clock.advance(10_000)

        const { result } = renderHook(() => usePinCode())

        expect(result.current.isLockedOut).toBe(true)
        expect(result.current.getRemainingLockoutSeconds()).toBe(20)
    })

    test('savePin stores a hashed PinRecord, not the raw PIN', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.savePin('123456')
        })

        expect(kmsMocks.commitSecret).toHaveBeenCalledTimes(1)
        const arg = kmsMocks.commitSecret.mock.calls[0][0]
        expect(arg.id).toBe(PIN_RECORD_KEY_ID)
        // Read from the mock's snapshotted copy — `writeRecord` zeros
        // the source `bytes` Uint8Array once commit resolves, so
        // `arg.bytes` (the same reference) is now all zeros. The mock
        // mirrors production by deep-copying into `pinBytes` at call
        // time; that's the persisted form callers actually see.
        const persisted = kmsMocks.pinBytes!
        const record = parsePinRecord(persisted)
        expect(record).not.toBeNull()
        expect(record?.version).toBe(PIN_RECORD_VERSION)
        expect(record?.salt).toMatch(/^[0-9a-f]{32}$/)
        expect(record?.hash).toMatch(/^[0-9a-f]{64}$/)
        // The raw PIN must never appear in the serialized bytes.
        expect(new TextDecoder().decode(persisted)).not.toContain('123456')
        expect(mockSetFailedAttempts).toHaveBeenCalledWith(0)
        expect(mockSetLockout).toHaveBeenCalledWith(null)
    }, 30_000)

    test('savePin settles an owed Pera 6 PIN only once the new one is stored', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        const { result } = renderHook(() => usePinCode())

        kmsMocks.commitSecret.mockRejectedValueOnce(new Error('disk full'))
        await expect(result.current.savePin('123456')).rejects.toThrow()
        expect(mockSettleLegacyPinImport).not.toHaveBeenCalled()

        await act(() => result.current.savePin('123456'))
        expect(mockSettleLegacyPinImport).toHaveBeenCalledOnce()
    })

    test('leaves biometrics untouched when the PIN changes', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const { result } = renderHook(() => usePinCode())

        await act(() => result.current.savePin('123456'))

        expect(biometricsMocks.disableBiometrics).not.toHaveBeenCalled()
    })

    test('savePin(null) removes the PIN and disables biometrics when enabled', async () => {
        const disableBiometrics = vi.fn()
        const { useBiometrics } = await import('../useBiometrics')
        vi.mocked(useBiometrics).mockReturnValue({
            checkBiometricsEnabled: vi.fn().mockResolvedValue(true),
            disableBiometrics,
            completePendingBiometricRearm:
                biometricsMocks.completePendingBiometricRearm,
            checkBiometricsAvailable: vi.fn(),
            enableBiometrics: vi.fn(),
            unlockWithBiometrics: vi.fn(),
            isEnabled: true,
            isAvailable: true,
        })
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord(await createPinRecord('123456'))

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.savePin(null)
        })

        expect(kmsMocks.removeSecret).toHaveBeenCalledWith(PIN_RECORD_KEY_ID)
        expect(disableBiometrics).toHaveBeenCalled()
    }, 30_000)

    // `checkBiometricsEnabled` false no longer implies the blob is gone: it also
    // reports false while keeping the blob for an unconfirmable enrollment (iOS
    // Face ID lockout). Gating the teardown on it would strand the blob holding
    // a copy of the PinRecord just deleted here — the only remaining copy.
    test('savePin(null) tears down biometrics even when the enrollment cannot be confirmed', async () => {
        const disableBiometrics = vi.fn()
        const { useBiometrics } = await import('../useBiometrics')
        vi.mocked(useBiometrics).mockReturnValue({
            checkBiometricsEnabled: vi.fn().mockResolvedValue(false),
            disableBiometrics,
            completePendingBiometricRearm:
                biometricsMocks.completePendingBiometricRearm,
            checkBiometricsAvailable: vi.fn(),
            enableBiometrics: vi.fn(),
            unlockWithBiometrics: vi.fn(),
            isEnabled: false,
            isAvailable: true,
        })
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord(await createPinRecord('123456'))

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.savePin(null)
        })

        expect(disableBiometrics).toHaveBeenCalled()
    }, 30_000)

    test('verifyPin returns `ok` for correct PIN against a hashed record', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const record = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord(record)

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('123456')
        })
        expect(outcome).toEqual({ kind: 'ok' })
    }, 30_000)

    test('verifyPin completes a pending biometric re-arm after a correct PIN', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const record = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord(record)

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('123456')
        })
        expect(
            biometricsMocks.completePendingBiometricRearm,
        ).toHaveBeenCalledTimes(1)
    }, 30_000)

    test('verifyPin does not re-arm biometrics on a wrong PIN', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const record = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord(record)

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('654321')
        })
        expect(
            biometricsMocks.completePendingBiometricRearm,
        ).not.toHaveBeenCalled()
    }, 30_000)

    test('verifyPin returns `fail` for incorrect PIN against a hashed record', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const record = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord(record)

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('654321')
        })
        expect(outcome).toEqual({ kind: 'fail' })
    }, 30_000)

    test('verifyPin fails closed for the correct PIN when the record itself is locked', async () => {
        // Store flag deliberately NOT set (simulates the startup race) — the
        // lockout must be honored from the persisted record, not the store.
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const base = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...base,
            failedAttempts: 5,
            lockoutEndTime: Date.now() + 60_000,
        })

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('123456')
        })
        expect(outcome).toEqual({ kind: 'fail' })
    }, 30_000)

    test('verifyPin still returns `duress` when the record is locked (escape hatch preserved)', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const base = await applyDuressPin(
            await createPinRecord('123456'),
            '111111',
        )
        kmsMocks.pinBytes = serializePinRecord({
            ...base,
            failedAttempts: 5,
            lockoutEndTime: Date.now() + 60_000,
        })

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('111111')
        })
        expect(outcome).toEqual({ kind: 'duress' })
    }, 30_000)

    test.each([
        ['is not valid JSON', new TextEncoder().encode('{"version":3')],
        [
            'fails validation',
            new TextEncoder().encode(JSON.stringify({ version: 3, salt: 'x' })),
        ],
        ['holds no bytes', null],
    ])(
        'verifyPin tells a stored record that %s apart from a wrong PIN and charges nothing',
        async (_name, bytes) => {
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            kmsMocks.pinBytes = bytes
            kmsMocks.hasSecret.mockReturnValue(true)
            const { result } = renderHook(() => usePinCode())

            for (let i = 0; i <= MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT; i += 1) {
                await expect(
                    result.current.verifyPin('123456'),
                ).rejects.toBeInstanceOf(PinRecordUnreadableError)
            }

            expect(kmsMocks.commitSecret).not.toHaveBeenCalled()
            expect(mockSetFailedAttempts).not.toHaveBeenCalled()
        },
    )

    describe('with a v2 record whose upgrade failed at launch', () => {
        const writeFailure = new Error('keystore write failed')

        const renderAfterFailedUpgrade = async () => {
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            const { salt, hash } = await createPinRecord('123456')
            kmsMocks.pinBytes = new TextEncoder().encode(
                JSON.stringify({
                    version: 2,
                    salt,
                    hash,
                    failedAttempts: 0,
                    lockoutEndTime: null,
                }),
            )
            kmsMocks.commitSecret.mockRejectedValueOnce(writeFailure)
            const { result } = renderHook(() => usePinCode())
            await waitFor(() =>
                expect(kmsMocks.commitSecret).toHaveBeenCalledTimes(1),
            )
            return result
        }

        test('verifyPin upgrades it and accepts the correct PIN', async () => {
            const result = await renderAfterFailedUpgrade()

            await expect(result.current.verifyPin('123456')).resolves.toEqual({
                kind: 'ok',
            })
            expect(parsePinRecord(kmsMocks.pinBytes!)).not.toBeNull()
        })

        test('verifyPin reports a second failed write as itself, not as damage', async () => {
            const result = await renderAfterFailedUpgrade()
            kmsMocks.commitSecret.mockRejectedValueOnce(writeFailure)

            await expect(result.current.verifyPin('123456')).rejects.toBe(
                writeFailure,
            )
        })
    })

    test('verifyPin returns `fail` when no PIN stored', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('123456')
        })
        expect(outcome).toEqual({ kind: 'fail' })
    })

    test('hydrates lockout state from the stored record on mount', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })

        const baseRecord = await createPinRecord('123456')
        const lockout = {
            lockoutEndTime: Date.now() + 60_000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 61_000 },
        }
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: 5,
            ...lockout,
        })

        renderHook(() => usePinCode())

        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledWith(5)
            expect(mockSetLockout).toHaveBeenCalledWith(lockout)
        })
        // The migration's version check carries the counters out; a second
        // read would queue ahead of the biometric prompt's own reads.
        const pinReads = kmsMocks.withSecret.mock.calls.filter(
            ([id]) => id === PIN_RECORD_KEY_ID,
        )
        expect(pinReads).toHaveLength(1)
    }, 30_000)

    test('hydrates the counters of a v2 record from the migrated record', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        const base = await createPinRecord('123456')
        const lockoutEndTime = Date.now() + 60_000
        kmsMocks.pinBytes = new TextEncoder().encode(
            JSON.stringify({
                version: 2,
                salt: base.salt,
                hash: base.hash,
                failedAttempts: 5,
                lockoutEndTime,
            }),
        )

        renderHook(() => usePinCode())

        // A v2 record predates the monotonic deadline: its wall-clock one is
        // honoured and anchored on the monotonic clock.
        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledWith(5)
            expect(mockSetLockout).toHaveBeenCalledWith({
                lockoutEndTime,
                monotonicLockout: { bootId: 'boot-1', endElapsedMs: 61_000 },
            })
        })
        expect(parsePinRecord(kmsMocks.pinBytes!)).not.toBeNull()
    }, 30_000)

    test('concurrent mounts share one record read instead of one each', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord({
            ...(await createPinRecord('123456')),
            failedAttempts: 2,
        })

        renderHook(() => {
            usePinCode()
            usePinCode()
            usePinCode()
            usePinCode()
        })

        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledTimes(4)
        })
        const pinReads = kmsMocks.withSecret.mock.calls.filter(
            ([id]) => id === PIN_RECORD_KEY_ID,
        )
        expect(pinReads).toHaveLength(1)
    }, 30_000)

    test('a mount after hydration settles reads the record afresh', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        const base = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({ ...base, failedAttempts: 1 })

        renderHook(() => usePinCode())
        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledWith(1)
        })

        const lockout = {
            lockoutEndTime: Date.now() + 30_000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
        }
        kmsMocks.pinBytes = serializePinRecord({
            ...base,
            failedAttempts: 5,
            ...lockout,
        })
        renderHook(() => usePinCode())

        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenLastCalledWith(5)
            expect(mockSetLockout).toHaveBeenLastCalledWith(lockout)
        })
    }, 30_000)

    test('a failed verify increments and persists the attempt to the record', async () => {
        setupMock({ failedAttempts: 2, lockoutEndTime: null })

        const baseRecord = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: 2,
            lockoutEndTime: null,
        })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('654321')
        })

        expect(mockSetFailedAttempts).toHaveBeenCalledWith(3)
        const persisted = parsePinRecord(kmsMocks.pinBytes!)
        expect(persisted?.failedAttempts).toBe(3)
        expect(persisted?.lockoutEndTime).toBeNull()
    }, 30_000)

    test('charges the record before comparing, so an interrupted attempt still counts', async () => {
        setupMock({ failedAttempts: 2, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord({
            ...(await createPinRecord('123456')),
            failedAttempts: 2,
        })
        vi.mocked(verifyPinAgainstRecord).mockRejectedValueOnce(
            new Error('interrupted'),
        )

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await expect(result.current.verifyPin('123456')).rejects.toThrow(
                'interrupted',
            )
        })

        expect(parsePinRecord(kmsMocks.pinBytes!)?.failedAttempts).toBe(3)
    }, 30_000)

    test('refunds a correct PIN with one write that overlaps the duress hash and lands before `ok`', async () => {
        setupMock({ failedAttempts: 3, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord({
            ...(await createPinRecord('123456')),
            failedAttempts: 3,
        })
        const { result } = renderHook(() => usePinCode())
        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledWith(3)
        })
        kmsMocks.withSecret.mockClear()
        kmsMocks.commitSecret.mockClear()

        const commit = kmsMocks.commitSecret.getMockImplementation()!
        let releaseRefund = () => {}
        kmsMocks.commitSecret
            .mockImplementationOnce(commit)
            .mockImplementationOnce(async args => {
                await new Promise<void>(resolve => {
                    releaseRefund = () => resolve()
                })
                await commit(args)
            })
        const hashDuressSlot = vi
            .mocked(verifyPinAgainstDuressSlot)
            .getMockImplementation()!
        let duressHashed: Promise<boolean> = Promise.resolve(false)
        const duressHashStarted = new Promise<void>(resolve => {
            vi.mocked(verifyPinAgainstDuressSlot).mockImplementationOnce(
                (...args) => {
                    duressHashed = hashDuressSlot(...args)
                    resolve()
                    return duressHashed
                },
            )
        })

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            const verifying = result.current.verifyPin('123456').then(o => {
                outcome = o
            })
            await duressHashStarted
            await duressHashed
            await new Promise(resolve => setTimeout(resolve, 0))
            expect(outcome).toBeNull()

            releaseRefund()
            await verifying
        })

        expect(outcome).toEqual({ kind: 'ok' })
        expect(kmsMocks.withSecret).toHaveBeenCalledTimes(1)
        expect(kmsMocks.commitSecret).toHaveBeenCalledTimes(2)
        expect(parsePinRecord(kmsMocks.pinBytes!)?.failedAttempts).toBe(0)
    }, 30_000)

    test('still unlocks when the refund write fails, leaving the attempt charged', async () => {
        setupMock({ failedAttempts: 0, lockoutEndTime: null })
        kmsMocks.pinBytes = serializePinRecord(await createPinRecord('123456'))
        const commit = kmsMocks.commitSecret.getMockImplementation()!
        kmsMocks.commitSecret
            .mockImplementationOnce(commit)
            .mockRejectedValueOnce(new Error('keystore unavailable'))
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

        const { result } = renderHook(() => usePinCode())

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('123456')
        })

        expect(outcome).toEqual({ kind: 'ok' })
        expect(parsePinRecord(kmsMocks.pinBytes!)?.failedAttempts).toBe(1)
        expect(warn).toHaveBeenCalledOnce()
        warn.mockRestore()
    }, 30_000)

    test('a correct PIN refunds the charged attempt', async () => {
        setupMock({ failedAttempts: 3, lockoutEndTime: null })

        const baseRecord = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: 3,
            lockoutEndTime: null,
        })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('123456')
        })

        expect(parsePinRecord(kmsMocks.pinBytes!)?.failedAttempts).toBe(0)
    }, 30_000)

    test('a failed verify triggers lockout after max attempts', async () => {
        vi.useFakeTimers()
        const now = Date.now()
        vi.setSystemTime(now)

        setupMock({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            lockoutEndTime: null,
        })

        const baseRecord = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            lockoutEndTime: null,
        })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('654321')
        })

        const lockout = {
            lockoutEndTime: now + INITIAL_LOCKOUT_SECONDS * 1000,
            monotonicLockout: {
                bootId: 'boot-1',
                endElapsedMs: 1000 + INITIAL_LOCKOUT_SECONDS * 1000,
            },
        }
        expect(mockSetLockout).toHaveBeenCalledWith(lockout)
        const persisted = parsePinRecord(kmsMocks.pinBytes!)
        expect(persisted).toMatchObject(lockout)
    }, 30_000)

    test('a failed verify doubles the lockout duration on the second lockout', async () => {
        vi.useFakeTimers()
        const now = Date.now()
        vi.setSystemTime(now)

        setupMock({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT * 2 - 1,
            lockoutEndTime: null,
        })

        const baseRecord = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT * 2 - 1,
            lockoutEndTime: null,
        })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.verifyPin('654321')
        })

        expect(mockSetLockout).toHaveBeenCalledWith({
            lockoutEndTime: now + INITIAL_LOCKOUT_SECONDS * 2 * 1000,
            monotonicLockout: {
                bootId: 'boot-1',
                endElapsedMs: 1000 + INITIAL_LOCKOUT_SECONDS * 2 * 1000,
            },
        })
    }, 30_000)

    test('never puts a lockout in the store for a correct PIN on a lockout boundary', async () => {
        setupMock({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            lockoutEndTime: null,
        })
        kmsMocks.pinBytes = serializePinRecord({
            ...(await createPinRecord('123456')),
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
        })
        const hashRegular = vi
            .mocked(verifyPinAgainstRecord)
            .getMockImplementation()!
        let recordDuringHash: Nullable<PinRecord> = null
        vi.mocked(verifyPinAgainstRecord).mockImplementationOnce((...args) => {
            recordDuringHash = parsePinRecord(kmsMocks.pinBytes!)
            return hashRegular(...args)
        })

        const { result } = renderHook(() => usePinCode())
        await waitFor(() => {
            expect(mockSetFailedAttempts).toHaveBeenCalledWith(
                MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            )
        })
        mockSetFailedAttempts.mockClear()
        mockSetLockout.mockClear()

        let outcome: Awaited<
            ReturnType<typeof result.current.verifyPin>
        > | null = null
        await act(async () => {
            outcome = await result.current.verifyPin('123456')
        })

        expect(outcome).toEqual({ kind: 'ok' })
        expect(recordDuringHash).toMatchObject({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
            lockoutEndTime: expect.any(Number),
        })
        expect(mockSetFailedAttempts).not.toHaveBeenCalledWith(
            MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
        )
        expect(mockSetLockout).not.toHaveBeenCalledWith(
            expect.objectContaining({ lockoutEndTime: expect.any(Number) }),
        )
    }, 30_000)

    test('getLockoutDuration returns 0 when no lockout', () => {
        setupMock({ failedAttempts: 3, lockoutEndTime: null })
        const { result } = renderHook(() => usePinCode())
        expect(result.current.getLockoutDuration()).toBe(0)
    })

    test('getLockoutDuration calculates exponential backoff correctly', () => {
        setupMock({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
            lockoutEndTime: Date.now() + 30000,
        })
        const { result } = renderHook(() => usePinCode())
        expect(result.current.getLockoutDuration()).toBe(
            INITIAL_LOCKOUT_SECONDS,
        )
    })

    test('getLockoutDuration doubles for second lockout block', () => {
        setupMock({
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT * 2,
            lockoutEndTime: Date.now() + 60000,
        })
        const { result } = renderHook(() => usePinCode())
        expect(result.current.getLockoutDuration()).toBe(
            INITIAL_LOCKOUT_SECONDS * 2,
        )
    })

    test('resetFailedAttempts resets store and persists to record', async () => {
        setupMock({ failedAttempts: 5, lockoutEndTime: null })

        const baseRecord = await createPinRecord('123456')
        kmsMocks.pinBytes = serializePinRecord({
            ...baseRecord,
            failedAttempts: 5,
            lockoutEndTime: Date.now() + 30_000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
        })

        const { result } = renderHook(() => usePinCode())

        await act(async () => {
            await result.current.resetFailedAttempts()
        })

        expect(mockResetFailedAttempts).toHaveBeenCalled()
        expect(mockSetLockout).toHaveBeenCalledWith(null)
        const persisted = parsePinRecord(kmsMocks.pinBytes!)
        expect(persisted?.failedAttempts).toBe(0)
        expect(persisted?.lockoutEndTime).toBeNull()
        expect(persisted?.monotonicLockout).toBeNull()
    }, 30_000)

    describe('auto-lock', () => {
        const HOUR_MS = 60 * 60 * 1000
        const startOf = (): AutoLockStart => ({
            wallNowMs: Date.now(),
            monotonic: clock.now(),
        })
        const enablePin = async () => {
            kmsMocks.pinBytes = serializePinRecord(
                await createPinRecord('123456'),
            )
        }
        const check = async (hook: {
            current: ReturnType<typeof usePinCode>
        }) => {
            let shouldLock: Nullable<boolean> = null
            await act(async () => {
                shouldLock = await hook.current.checkAutoLock()
            })
            return shouldLock
        }

        test('checkAutoLock returns false when PIN is not enabled', async () => {
            setupMock({ failedAttempts: 0, lockoutEndTime: null })

            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(false)
        })

        test('checkAutoLock returns false when no timer is running', async () => {
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: null,
            })
            await enablePin()
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(false)
        }, 30_000)

        test('checkAutoLock returns false when the monotonic clock is within the timeout', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            clock.advance(60_000)
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(false)
        }, 30_000)

        test('checkAutoLock returns true when the monotonic clock is past the timeout', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            clock.advance(AUTO_LOCK_TIMEOUT_MS + 1)
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(true)
        }, 30_000)

        test('moving the wall clock forward does not lock early', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            vi.setSystemTime(Date.now() + HOUR_MS)
            clock.advance(60_000)
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(false)
        }, 30_000)

        test('moving the wall clock back does not keep the app unlocked past the timeout', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            vi.setSystemTime(Date.now() - HOUR_MS)
            clock.advance(AUTO_LOCK_TIMEOUT_MS + 1)
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(true)
        }, 30_000)

        test('a reboot locks', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            clock.reboot()
            const { result } = renderHook(() => usePinCode())

            expect(await check(result)).toBe(true)
        }, 30_000)

        test('falls back to the wall clock when the platform has no monotonic source', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            clock.setUnavailable()
            setupMock({
                failedAttempts: 0,
                lockoutEndTime: null,
                autoLockStartedAt: startOf(),
            })
            await enablePin()
            const { result } = renderHook(() => usePinCode())

            vi.setSystemTime(Date.now() + 60_000)
            expect(await check(result)).toBe(false)

            vi.setSystemTime(Date.now() + AUTO_LOCK_TIMEOUT_MS)
            expect(await check(result)).toBe(true)
        }, 30_000)

        test('startAutoLockTimer stores the current clocks and clearAutoLockTimer clears them', () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            const { result } = renderHook(() => usePinCode())

            act(() => result.current.startAutoLockTimer())
            expect(mockSetAutoLockStartedAt).toHaveBeenLastCalledWith({
                wallNowMs: Date.now(),
                monotonic: { bootId: 'boot-1', elapsedMs: 1000 },
            })

            act(() => result.current.clearAutoLockTimer())
            expect(mockSetAutoLockStartedAt).toHaveBeenLastCalledWith(null)
        })
    })

    describe('lockout clock and attempt accounting', () => {
        const stored = () => parsePinRecord(kmsMocks.pinBytes!)

        const verify = async (
            hook: { current: ReturnType<typeof usePinCode> },
            pin: string,
        ) => {
            let outcome: Awaited<ReturnType<typeof hook.current.verifyPin>> = {
                kind: 'fail',
            }
            await act(async () => {
                outcome = await hook.current.verifyPin(pin)
            })
            return outcome
        }

        const lockedRecord = async (pin = '123456') => ({
            ...(await createPinRecord(pin)),
            failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
            lockoutEndTime: Date.now() + 30_000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
        })

        test('the lockout-triggering charge lands with both deadlines before the PIN is hashed', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
                lockoutEndTime: null,
            })
            kmsMocks.pinBytes = serializePinRecord({
                ...(await createPinRecord('123456')),
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            })
            vi.mocked(verifyPinAgainstRecord).mockRejectedValueOnce(
                new Error('process killed'),
            )
            const { result } = renderHook(() => usePinCode())

            await act(async () => {
                await expect(
                    result.current.verifyPin('123456'),
                ).rejects.toThrow('process killed')
            })

            expect(stored()).toMatchObject({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
                lockoutEndTime: Date.now() + INITIAL_LOCKOUT_SECONDS * 1000,
                monotonicLockout: {
                    bootId: 'boot-1',
                    endElapsedMs: 1000 + INITIAL_LOCKOUT_SECONDS * 1000,
                },
            })
        }, 30_000)

        test('moving the wall clock past the deadline does not let the correct PIN through', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            kmsMocks.pinBytes = serializePinRecord(await lockedRecord())
            vi.setSystemTime(Date.now() + 3_600_000)
            const { result } = renderHook(() => usePinCode())

            const outcome = await verify(result, '123456')

            expect(outcome).toEqual({ kind: 'fail' })
            expect(verifyPinAgainstRecord).not.toHaveBeenCalled()
            expect(verifyPinAgainstDuressSlot).toHaveBeenCalledTimes(1)
        }, 30_000)

        test('after a reboot the correct PIN is refused and the full window restarts', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            kmsMocks.pinBytes = serializePinRecord(await lockedRecord())
            clock.reboot()
            clock.advance(200)
            vi.setSystemTime(Date.now() + 3_600_000)
            const { result } = renderHook(() => usePinCode())

            const outcome = await verify(result, '123456')

            expect(outcome).toEqual({ kind: 'fail' })
            expect(stored()).toMatchObject({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT + 1,
                lockoutEndTime: Date.now() + INITIAL_LOCKOUT_SECONDS * 1000,
                monotonicLockout: {
                    bootId: 'boot-2',
                    endElapsedMs: 200 + INITIAL_LOCKOUT_SECONDS * 1000,
                },
            })
        }, 30_000)

        test('once the monotonic deadline passes the correct PIN unlocks and clears both deadlines', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            kmsMocks.pinBytes = serializePinRecord(await lockedRecord())
            clock.advance(30_000)
            vi.setSystemTime(Date.now() + 30_000)
            const { result } = renderHook(() => usePinCode())

            const outcome = await verify(result, '123456')

            expect(outcome).toEqual({ kind: 'ok' })
            expect(stored()).toMatchObject({
                failedAttempts: 0,
                lockoutEndTime: null,
                monotonicLockout: null,
            })
        }, 30_000)

        test('the duress PIN mid-lockout reverts to the pre-attempt counter and keeps a re-anchored deadline', async () => {
            vi.useFakeTimers({ toFake: ['Date'] })
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            const record = {
                ...(await applyDuressPin(await lockedRecord(), '111111')),
            }
            kmsMocks.pinBytes = serializePinRecord(record)
            clock.reboot()
            const { result } = renderHook(() => usePinCode())

            const outcome = await verify(result, '111111')

            expect(outcome).toEqual({ kind: 'duress' })
            expect(stored()).toMatchObject({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
                lockoutEndTime: Date.now() + INITIAL_LOCKOUT_SECONDS * 1000,
                monotonicLockout: {
                    bootId: 'boot-2',
                    endElapsedMs: INITIAL_LOCKOUT_SECONDS * 1000,
                },
            })
        }, 30_000)

        test('two concurrent wrong PINs from separate hooks are both charged', async () => {
            setupMock({ failedAttempts: 1, lockoutEndTime: null })
            kmsMocks.pinBytes = serializePinRecord({
                ...(await createPinRecord('123456')),
                failedAttempts: 1,
            })
            const lockScreen = renderHook(() => usePinCode()).result
            const settingsPrompt = renderHook(() => usePinCode()).result

            await act(async () => {
                await Promise.all([
                    lockScreen.current.verifyPin('000000'),
                    settingsPrompt.current.verifyPin('999999'),
                ])
            })

            expect(stored()?.failedAttempts).toBe(3)
        }, 60_000)

        test('an attempt racing the one that triggers the lockout is refused by it', async () => {
            setupMock({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
                lockoutEndTime: null,
            })
            kmsMocks.pinBytes = serializePinRecord({
                ...(await createPinRecord('123456')),
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT - 1,
            })
            const lockScreen = renderHook(() => usePinCode()).result
            const settingsPrompt = renderHook(() => usePinCode()).result

            let outcomes: Array<{ kind: string }> = []
            await act(async () => {
                outcomes = await Promise.all([
                    lockScreen.current.verifyPin('000000'),
                    settingsPrompt.current.verifyPin('123456'),
                ])
            })

            expect(outcomes).toEqual([{ kind: 'fail' }, { kind: 'fail' }])
            expect(stored()).toMatchObject({
                failedAttempts: MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT + 1,
                lockoutEndTime: expect.any(Number),
            })
        }, 60_000)

        test('a PIN attempt racing saveDuressPin keeps both the charge and the duress slot', async () => {
            setupMock({ failedAttempts: 0, lockoutEndTime: null })
            kmsMocks.pinBytes = serializePinRecord(
                await createPinRecord('123456'),
            )
            const { result } = renderHook(() => usePinCode())

            await act(async () => {
                await Promise.all([
                    result.current.verifyPin('000000'),
                    result.current.saveDuressPin('111111'),
                ])
            })

            const record = stored()!
            expect(record.failedAttempts).toBe(1)
            expect(record.duressEnabled).toBe(1)
            await expect(
                verifyPinAgainstDuressSlot('111111', record),
            ).resolves.toBe(true)
        }, 60_000)
    })
})
