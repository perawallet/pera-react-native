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

import { useCallback, useEffect, useRef } from 'react'
import { useSecurityStore } from '../store'
import {
    PIN_RECORD_KEY_ID,
    LEGACY_DURESS_PIN_RECORD_KEY_ID,
    MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT,
} from '../constants'
import { hasAutoLockExpired } from '../autoLock'
import {
    CLEARED_LOCKOUT,
    calculateLockoutSeconds,
    createLockoutDeadline,
    getLiveLockout,
    getLockoutRemainingMs,
    readLockoutClocks,
    resolveLockout,
    type LockoutDeadline,
} from '../lockout'
import {
    type PinRecord,
    applyDuressPin,
    createPinRecord,
    parsePinRecord,
    serializePinRecord,
    verifyPinAgainstDuressSlot,
    verifyPinAgainstRecord,
} from '../pinRecord'
import { hydrateLockoutState } from '../lockoutHydration'
import { withPinRecordLock } from '../pinRecordLock'
import { migrateLockedPinRecordToV3 } from '../pinRecordMigration'
import { useBiometrics } from './useBiometrics'
import {
    DuressPinAlreadySetError,
    PinMatchesDuressPinError,
    PinMatchesRegularPinError,
    PinRecordUnreadableError,
} from '../errors'
import { useKMSService, zeroBytes } from '@perawallet/wallet-core-kms'
import { logger } from '@perawallet/wallet-core-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'

type VerifyPinResult = { kind: 'ok' } | { kind: 'duress' } | { kind: 'fail' }

type UsePinCodeResult = {
    failedAttempts: number
    lockout: Nullable<LockoutDeadline>
    isLockedOut: boolean
    getRemainingLockoutSeconds: () => number
    /** Re-reads the lockout from the PIN record, persisting an expiry or re-anchor. */
    refreshLockout: () => Promise<void>
    /** Store only: for a deadline already read from the PIN record. */
    setLockout: (lockout: Nullable<LockoutDeadline>) => void
    checkAutoLock: () => Promise<boolean>
    checkPinEnabled: () => Promise<boolean>
    savePin: (pin: Nullable<string>) => Promise<void>
    /**
     * Compares the entered PIN against both the regular and duress records.
     *
     * - `ok`: matches the regular PIN. Caller should unlock normally.
     * - `duress`: matches the duress PIN. Caller is responsible for triggering
     *   the duress wipe + decoy provisioning. Costs no attempt, so the duress
     *   path is always reachable, even when failed attempts have triggered a
     *   lockout — the duress comparison also bypasses the lockout gate.
     * - `fail`: matches neither.
     *
     * Throws `PinRecordUnreadableError`, charging nothing, when a PIN record is
     * stored but can't be read.
     *
     * Attempt bookkeeping is owned here, not by the caller: the attempt is
     * charged to the record before the comparison runs and refunded on
     * success, so killing the app mid-attempt cannot buy a free guess.
     */
    verifyPin: (pin: string) => Promise<VerifyPinResult>
    resetFailedAttempts: () => Promise<void>
    getLockoutDuration: () => number
    startAutoLockTimer: () => void
    clearAutoLockTimer: () => void
    /**
     * Charges no attempt. Throws `DuressPinAlreadySetError` while one is set,
     * and `PinMatchesRegularPinError` for the regular PIN.
     */
    saveDuressPin: (pin: Nullable<string>) => Promise<void>
    checkDuressPinEnabled: () => Promise<boolean>
}

export const usePinCode = (): UsePinCodeResult => {
    const forceRefresh = useRef(0)
    const { commitSecret, withSecret, hasSecret, removeSecret } =
        useKMSService()
    const failedAttempts = useSecurityStore(state => state.failedAttempts)
    const setFailedAttemptsInStore = useSecurityStore(
        state => state.setFailedAttempts,
    )
    const resetFailedAttemptsInStore = useSecurityStore(
        state => state.resetFailedAttempts,
    )
    const lockout = useSecurityStore(state => state.lockout)
    const setLockoutInStore = useSecurityStore(state => state.setLockout)
    const settleLegacyPinImport = useSecurityStore(
        state => state.settleLegacyPinImport,
    )
    const autoLockStartedAt = useSecurityStore(state => state.autoLockStartedAt)
    const setAutoLockStartedAt = useSecurityStore(
        state => state.setAutoLockStartedAt,
    )

    const { disableBiometrics, completePendingBiometricRearm } = useBiometrics()

    // Short-circuits before the clock read: every render of every consumer
    // calls this, and the native read is a synchronous bridge call.
    const getRemainingLockoutSeconds = useCallback(
        () =>
            lockout
                ? Math.ceil(
                      getLockoutRemainingMs(
                          lockout,
                          failedAttempts,
                          readLockoutClocks(),
                      ) / 1000,
                  )
                : 0,
        [lockout, failedAttempts],
    )

    // Read on every render, not memoized: the deadline doesn't change while
    // the time left on it does.
    const isLockedOut = getRemainingLockoutSeconds() > 0

    const loadRecord = useCallback(async (): Promise<Nullable<PinRecord>> => {
        return withSecret(PIN_RECORD_KEY_ID, parsePinRecord)
    }, [withSecret])

    const writeRecord = useCallback(
        async (record: PinRecord): Promise<void> => {
            const bytes = serializePinRecord(record)
            try {
                await commitSecret({
                    id: PIN_RECORD_KEY_ID,
                    bytes,
                })
            } finally {
                zeroBytes(bytes)
            }
        },
        [commitSecret],
    )

    // Hydrate in-memory lockout state from the authoritative secure record.
    // The store is no longer persisted to MMKV for these fields, so clearing
    // MMKV cannot reset the lockout counter.
    //
    // The legacy-record migration runs first, eagerly: the separate v2 duress
    // record's key id sits in the keystore's plaintext metadata bucket, so it
    // must disappear at launch, not on the next PIN interaction. Rewriting the
    // record does not touch biometrics: the blob holds a random token sealed by
    // an OS-bound key, not a mirror of these bytes, so it stays valid.
    useEffect(() => {
        let cancelled = false
        void (async () => {
            const lockout = await hydrateLockoutState({
                withSecret,
                commitSecret,
                removeSecret,
            })
            if (cancelled || !lockout) return
            setFailedAttemptsInStore(lockout.failedAttempts)
            setLockoutInStore(lockout.lockout)
        })().catch((error: unknown) => {
            // `verifyPin` reads the record itself and retries a failed upgrade.
            logger.error('Reading the PIN lockout at launch failed', { error })
        })
        return () => {
            cancelled = true
        }
    }, [
        withSecret,
        commitSecret,
        removeSecret,
        setFailedAttemptsInStore,
        setLockoutInStore,
    ])

    const refreshLockout = useCallback(async () => {
        const state = await hydrateLockoutState({
            withSecret,
            commitSecret,
            removeSecret,
        })
        if (!state) {
            setLockoutInStore(null)
            return
        }
        setFailedAttemptsInStore(state.failedAttempts)
        setLockoutInStore(state.lockout)
    }, [
        withSecret,
        commitSecret,
        removeSecret,
        setFailedAttemptsInStore,
        setLockoutInStore,
    ])

    const checkPinEnabled = useCallback(async (): Promise<boolean> => {
        return hasSecret(PIN_RECORD_KEY_ID)
    }, [hasSecret])

    const getLockoutDuration = useCallback(
        () => calculateLockoutSeconds(failedAttempts),
        [failedAttempts],
    )

    const resetFailedAttempts = useCallback(async () => {
        resetFailedAttemptsInStore()
        setLockoutInStore(null)
        await withPinRecordLock(async () => {
            const record = await loadRecord()
            if (!record) return
            if (
                record.failedAttempts === 0 &&
                record.lockoutEndTime === null &&
                record.monotonicLockout === null
            )
                return
            await writeRecord({
                ...record,
                failedAttempts: 0,
                ...CLEARED_LOCKOUT,
            })
        })
    }, [resetFailedAttemptsInStore, setLockoutInStore, loadRecord, writeRecord])

    const savePin = useCallback(
        async (pin: Nullable<string>) => {
            if (pin) {
                await withPinRecordLock(async () => {
                    const existing = await loadRecord()
                    // A regular match unlocks before the duress result is
                    // read, so a shared PIN would silently disarm duress.
                    if (
                        existing?.duressEnabled === 1 &&
                        (await verifyPinAgainstDuressSlot(pin, existing))
                    ) {
                        throw new PinMatchesDuressPinError()
                    }
                    let record = await createPinRecord(pin)
                    // A PIN change must not silently disarm the duress PIN,
                    // which now lives inside the same record.
                    if (existing?.duressEnabled === 1) {
                        record = {
                            ...record,
                            duressSalt: existing.duressSalt,
                            duressHash: existing.duressHash,
                            duressEnabled: 1,
                        }
                    }
                    await writeRecord(record)
                })
                settleLegacyPinImport()
                setFailedAttemptsInStore(0)
                setLockoutInStore(null)
                // Nothing to re-bind: the biometric blob holds a random token, not a copy of
                // the PIN record, so a new PIN neither invalidates nor needs to touch it.
            } else {
                // Locked so an attempt in flight can't write its charge back
                // over the removal and resurrect the record.
                await withPinRecordLock(async () => {
                    await removeSecret(PIN_RECORD_KEY_ID)
                    // The duress slot lives inside the record just removed;
                    // this clears the pre-migration standalone record, should
                    // teardown run before the launch migration has.
                    await removeSecret(LEGACY_DURESS_PIN_RECORD_KEY_ID)
                })
                setFailedAttemptsInStore(0)
                setLockoutInStore(null)
                // Unconditional: `checkBiometricsEnabled` reporting false no
                // longer implies the blob is gone — it keeps one whose
                // enrollment it could not confirm — and `disableBiometrics` is
                // an idempotent delete. Guarding here would strand a blob
                // whose PIN just got removed above, unreachable until the
                // next unlock ceremony revokes it.
                await disableBiometrics()
            }
            forceRefresh.current += 1
        },
        [
            loadRecord,
            removeSecret,
            writeRecord,
            setFailedAttemptsInStore,
            setLockoutInStore,
            settleLegacyPinImport,
            disableBiometrics,
        ],
    )

    const verifyPin = useCallback(
        (pin: string): Promise<VerifyPinResult> =>
            withPinRecordLock(async () => {
                let record = await loadRecord()
                if (!record) {
                    if (!(await checkPinEnabled())) {
                        return { kind: 'fail' as const }
                    }
                    // A v2 record stays unparseable when its upgrade failed at launch.
                    await migrateLockedPinRecordToV3({
                        withSecret,
                        commitSecret,
                        removeSecret,
                    })
                    record = await loadRecord()
                }
                if (!record) {
                    const error = new PinRecordUnreadableError()
                    logger.error('The PIN record is unreadable', { error })
                    throw error
                }
                // Enforce lockout from the authoritative record itself, not
                // just the async-hydrated store flag — closes the startup race
                // where a guess slips through before the in-memory lockout
                // state loads. Fail closed: when the record says locked, the
                // regular PIN cannot succeed. The duress slot below stays
                // reachable on purpose.
                const clocks = readLockoutClocks()
                const resolution = resolveLockout(record, clocks)
                const lockedByRecord = resolution.remainingMs > 0
                // The record as it stands once a reboot re-anchor or an expiry
                // is applied; every write below builds on it, so a refund or
                // duress revert can't drop the re-anchor.
                const base: PinRecord = resolution.update
                    ? { ...record, ...resolution.update }
                    : record

                // Only the record is charged up front; the store waits for a
                // `fail`, or a correct PIN on a lockout boundary would flash
                // the lockout screen while the hashes run.
                const newAttempts = base.failedAttempts + 1
                const triggerLockout =
                    newAttempts % MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT === 0
                const charged: PinRecord = {
                    ...base,
                    failedAttempts: newAttempts,
                    ...(triggerLockout
                        ? createLockoutDeadline(
                              calculateLockoutSeconds(newAttempts) * 1000,
                              clocks,
                          )
                        : {}),
                }
                await writeRecord(charged)

                // Both slots are hashed on EVERY attempt — the duress slot
                // holds random fill when no duress PIN is set — so an
                // attempt's cost never reveals whether the feature is
                // configured. Do not short-circuit either comparison,
                // including on a regular match: a duress unlock must be
                // timing-indistinguishable from a normal one to someone
                // watching the user enter it.
                const regularOk = lockedByRecord
                    ? false
                    : await verifyPinAgainstRecord(pin, record)
                // Overlaps the duress hash instead of lengthening the unlock,
                // but settles before `ok` returns: a put awaits the Keychain
                // and a remove does not, so a late refund would restore a
                // removed record.
                const refund = regularOk
                    ? writeRecord({
                          ...base,
                          failedAttempts: 0,
                          ...CLEARED_LOCKOUT,
                      }).catch(error => {
                          logger.warn(
                              'PIN attempt refund failed; the attempt stays charged',
                              { error },
                          )
                      })
                    : null
                const duressOk = await verifyPinAgainstDuressSlot(pin, record)

                if (regularOk) {
                    await refund
                    resetFailedAttemptsInStore()
                    setLockoutInStore(null)
                    // Not awaited, though that only helps so much: arming
                    // holds the Android keystore while it runs, so anything the
                    // unlock reads from it queues behind arming either way.
                    void completePendingBiometricRearm()
                    return { kind: 'ok' as const }
                }
                // The duress comparison deliberately bypasses the lockout gate
                // (the caller's `isLockedOut` check) — duress must be
                // reachable even mid-lockout, otherwise an attacker could lock
                // the user out and then demand the regular PIN. The charge is
                // reverted to the pre-attempt counter rather than zeroed:
                // zeroing would let a duress entry clear an accumulated
                // lockout on the settings path, where duress does not wipe.
                // duress: do not emit telemetry on this branch.
                if (duressOk) {
                    // Best effort like the refund above: a match must count
                    // even when the attempt can't be given back.
                    await writeRecord(base).catch(() => undefined)
                    return { kind: 'duress' as const }
                }
                setFailedAttemptsInStore(newAttempts)
                setLockoutInStore(
                    getLiveLockout(charged, resolveLockout(charged, clocks)),
                )
                return { kind: 'fail' as const }
            }),
        [
            loadRecord,
            checkPinEnabled,
            withSecret,
            commitSecret,
            removeSecret,
            writeRecord,
            resetFailedAttemptsInStore,
            setFailedAttemptsInStore,
            setLockoutInStore,
            completePendingBiometricRearm,
        ],
    )

    const checkAutoLock = useCallback(async () => {
        if (!(await checkPinEnabled())) return false
        if (autoLockStartedAt === null) return false
        return hasAutoLockExpired(autoLockStartedAt, readLockoutClocks())
    }, [autoLockStartedAt, checkPinEnabled])

    const startAutoLockTimer = useCallback(
        () => setAutoLockStartedAt(readLockoutClocks()),
        [setAutoLockStartedAt],
    )

    const clearAutoLockTimer = useCallback(
        () => setAutoLockStartedAt(null),
        [setAutoLockStartedAt],
    )

    const checkDuressPinEnabled = useCallback(async (): Promise<boolean> => {
        const record = await loadRecord()
        return record?.duressEnabled === 1
    }, [loadRecord])

    const saveDuressPin = useCallback(
        async (pin: Nullable<string>) => {
            await withPinRecordLock(async () => {
                const record = await loadRecord()
                if (!record) {
                    // Disarming with nothing stored is a no-op; arming without
                    // a regular PIN would strand a duress slot no lock screen
                    // can ever reach.
                    if (!pin) return
                    throw new Error(
                        'Cannot configure a duress PIN before a regular PIN exists',
                    )
                }
                // Before the comparison below, which charges no attempt.
                if (pin && record.duressEnabled === 1) {
                    throw new DuressPinAlreadySetError()
                }
                // Compared here, not through `verifyPin`: that charges a failed
                // unlock attempt for every PIN that differs.
                if (pin && (await verifyPinAgainstRecord(pin, record))) {
                    throw new PinMatchesRegularPinError()
                }
                await writeRecord(await applyDuressPin(record, pin))
            })
            forceRefresh.current += 1
        },
        [loadRecord, writeRecord],
    )

    return {
        checkPinEnabled,
        failedAttempts,
        lockout,
        isLockedOut,
        getRemainingLockoutSeconds,
        refreshLockout,
        setLockout: setLockoutInStore,
        checkAutoLock,
        savePin,
        verifyPin,
        resetFailedAttempts,
        getLockoutDuration,
        startAutoLockTimer,
        clearAutoLockTimer,
        saveDuressPin,
        checkDuressPinEnabled,
    }
}
