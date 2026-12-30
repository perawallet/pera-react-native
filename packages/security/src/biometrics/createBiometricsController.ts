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

import { createHash } from 'crypto'
import type {
    BiometricsAuthenticatePrompt,
    BiometricsService,
    BiometricUnwrapFailureReason,
    BiometricUnwrapSession,
} from '@perawallet/wallet-extension-platform'
import type {
    commitSecret,
    getSecretMetadata,
    hasSecret,
    removeSecret,
    withSecret,
} from '@perawallet/wallet-core-kms'
import { bytesToHex, type Nullable } from '@perawallet/wallet-core-shared'
import {
    BIOMETRIC_BLOB_KEY_ID,
    BIOMETRIC_TOKEN_HASH_METADATA_KEY,
    LEGACY_BIOMETRIC_BLOB_KEY_ID,
    MAX_BIOMETRIC_UNWRAP_FAILURES,
} from '../constants'
import { decodeBiometricBlob, encodeBiometricBlob } from '../biometricBlob'
import {
    getLockoutRemainingMs,
    type LockoutClocks,
    type LockoutDeadline,
} from '../lockout'
import type { BiometricsDisabledReason, SecurityState } from '../models'
import { constantTimeEqual } from '../pinRecord'

/**
 * - `weak-biometric` — only a class-2 biometric (e.g. 2D face unlock) is
 *   enrolled and unlock needs class-3. The opt-in is dropped.
 * - `unconfirmed` — enrolled, but the level cannot be confirmed right now:
 *   iOS reports 'secret' during a Face ID lockout. The opt-in is kept.
 * - `declined` — the user dismissed or failed the confirmation ceremony.
 */
export type EnableBiometricsFailureReason =
    | 'unavailable'
    | 'weak-biometric'
    | 'unconfirmed'
    | 'declined'
    | 'error'

export type EnableBiometricsResult =
    | { ok: true }
    | { ok: false; reason: EnableBiometricsFailureReason }

export type BiometricUnlockOptions = {
    /**
     * Fires once the user passes the ceremony, before the checks that turn it
     * into an unlock, so the caller can stop offering the PIN pad meanwhile.
     * The outcome still decides: it can be anything but `ok` after this.
     */
    onAuthenticated?: () => void
}

export type BiometricUnlockOutcome =
    | { kind: 'ok' }
    | { kind: 'locked'; lockout: LockoutDeadline }
    | { kind: 'mismatch' }
    | { kind: 'failed'; reason: BiometricUnwrapFailureReason }

/** The keystore records the controller reads and writes. */
export type BiometricSecrets = {
    commitSecret: typeof commitSecret
    withSecret: typeof withSecret
    hasSecret: typeof hasSecret
    removeSecret: typeof removeSecret
    getSecretMetadata: typeof getSecretMetadata
}

/**
 * All read at the moment of use: the provider is registered at boot, after
 * module evaluation.
 */
export type BiometricsControllerDeps = {
    biometrics: () => BiometricsService
    /** Settles once `hasSecret` can be trusted. */
    keystoreReady: () => Promise<unknown>
    secrets: () => BiometricSecrets
    securityState: () => SecurityState
    /** The lockout on the PIN record, which outranks the store on a cold start. */
    readRecordLockout: () => Promise<Nullable<LockoutDeadline>>
    readLockoutClocks: () => LockoutClocks
}

const sha256Hex = (bytes: Uint8Array): string =>
    bytesToHex(new Uint8Array(createHash('sha256').update(bytes).digest()))

// Compared as encoded hex because `constantTimeEqual` takes bytes and the
// stored hash is a string.
const matchesHash = (token: Uint8Array, expected: string): boolean => {
    const encoder = new TextEncoder()
    return constantTimeEqual(
        encoder.encode(sha256Hex(token)),
        encoder.encode(expected),
    )
}

export const createBiometricsController = (deps: BiometricsControllerDeps) => {
    // Shared by every caller, because every mounted hook reconciles on mount.
    // A caller that lands between the blob's removal and the flag being set
    // would see neither and skip the prompt, and a recovery that arms while
    // the sweep's clear is in flight would lose its fresh key.
    let legacySweep: Nullable<Promise<void>> = null

    // Every native call here shares one Expo queue with the unlock prompt, so
    // overlapping runs share one: the mounts with each other and the unlock
    // with them. Shared only while in flight, so a joiner reads what the OS
    // reported moments ago. An explicit `checkBiometricsEnabled` still runs
    // afresh.
    let inFlightReconcile: Nullable<Promise<boolean>> = null
    let inFlightAvailability: Nullable<Promise<boolean>> = null
    // A correct PIN starts the pending re-arm without awaiting it. An opt-in
    // that armed alongside it would destroy its key while its blob is still
    // being written, leaving a blob nothing can unwrap.
    let inFlightRearm: Nullable<Promise<void>> = null

    const checkAvailabilityShared = (): Promise<boolean> => {
        inFlightAvailability ??= deps
            .biometrics()
            .checkBiometricsAvailable()
            .finally(() => {
                inFlightAvailability = null
            })
        return inFlightAvailability
    }

    // The blob and its OS-bound key die together. `reason` is null when the
    // user disabled biometrics themselves; anything else is the app doing it
    // for them and owing an explanation.
    const dropOptIn = async (
        reason: Nullable<BiometricsDisabledReason>,
    ): Promise<void> => {
        const { removeSecret } = deps.secrets()
        await removeSecret(BIOMETRIC_BLOB_KEY_ID)
        await removeSecret(LEGACY_BIOMETRIC_BLOB_KEY_ID)
        await deps.biometrics().clearEnrollmentBinding()
        const state = deps.securityState()
        state.setBiometricsEnabled(false)
        state.setBiometricsDisabledReason(reason)
        // A fresh drop is a new event; an earlier decline must not swallow
        // its offer.
        state.setAcknowledgedBiometricsDisabledReason(null)
        state.setBiometricUnwrapFailures(0)
        state.setBiometricRearmPending(false)
    }

    /**
     * Reconciles, so not a pure read: it drops the opt-in on affirmative
     * reports (a class-2 enrollment, a probe reading `changed` or `absent`)
     * and on nothing else, so a returned false does not imply the blob is gone.
     */
    const checkBiometricsEnabled = async (): Promise<boolean> => {
        // Read before any wait: a decline made while this run is waiting on
        // the OS counts from the next one.
        const acknowledgedReason =
            deps.securityState().acknowledgedBiometricsDisabledReason

        // `hasSecret` reads keystore metadata that hydrates asynchronously, and
        // that hydration sits behind the keystore migrations — which only run
        // on the first launch after an update. Reading it early reports "no
        // blob", which silently disables the opt-in and skips the prompt. A
        // rejected hydration fails bootstrap on its own; here it just means
        // there is nothing to read.
        await deps.keystoreReady().catch(() => undefined)

        const { hasSecret, removeSecret } = deps.secrets()

        // A blob from before OS-bound keys existed: nothing can unwrap it, so
        // it is swept and re-armed once the user proves the PIN, unless the old
        // build's evidence shows a biometric enrolled since, which it would adopt.
        if (legacySweep || hasSecret(LEGACY_BIOMETRIC_BLOB_KEY_ID)) {
            legacySweep ??= (async () => {
                // First, because the clear below destroys the evidence.
                const evidence = await deps
                    .biometrics()
                    .checkLegacyEnrollmentBinding()
                    .catch(() => 'unavailable' as const)
                if (evidence === 'changed') {
                    // Ahead of `dropOptIn`, which sets these only after its
                    // removals: a kill mid-drop must not lose the explanation.
                    const state = deps.securityState()
                    state.setBiometricsEnabled(false)
                    state.setBiometricRearmPending(false)
                    state.setBiometricsDisabledReason('enrollment-changed')
                    state.setAcknowledgedBiometricsDisabledReason(null)
                    await dropOptIn('enrollment-changed')
                    return
                }
                // Flag first, so a kill mid-sweep cannot drop the opt-in
                // unflagged.
                deps.securityState().setBiometricsEnabled(false)
                deps.securityState().setBiometricRearmPending(true)
                await removeSecret(LEGACY_BIOMETRIC_BLOB_KEY_ID)
                await deps.biometrics().clearEnrollmentBinding()
            })().finally(() => {
                legacySweep = null
            })
            await legacySweep
            return false
        }
        if (!hasSecret(BIOMETRIC_BLOB_KEY_ID)) {
            deps.securityState().setBiometricsEnabled(false)
            return false
        }

        // Android folds a self-clearing lockout in with "nothing enrolled"
        // here, so this branch may report disabled but never destroy.
        if (!(await checkAvailabilityShared())) {
            deps.securityState().setBiometricsEnabled(false)
            // Only a persistent cause is worth explaining, and a decline has to
            // be remembered here because this is re-derived on every reconcile.
            const availability = await deps.biometrics().getAvailability()
            const isPersistent =
                availability === 'none-enrolled' || availability === 'denied'
            if (isPersistent && acknowledgedReason !== 'not-available') {
                deps.securityState().setBiometricsDisabledReason(
                    'not-available',
                )
            }
            return false
        }

        const level = await deps.biometrics().getSecurityLevel()
        if (level === 'strong') {
            // Remove-then-re-add of a fingerprint never passes through a state
            // the checks above can see; only the key-pair probe catches it.
            // `absent` is not adopted: a blob sealed under a key that is gone
            // would report enabled forever while every unlock failed.
            const binding = await deps.biometrics().checkEnrollmentBinding()
            if (binding === 'changed') {
                await dropOptIn('enrollment-changed')
                return false
            }
            if (binding === 'absent') {
                await dropOptIn('rebind-required')
                return false
            }
            if (binding === 'unavailable') {
                deps.securityState().setBiometricsEnabled(false)
                return false
            }
            const state = deps.securityState()
            state.setBiometricsEnabled(true)
            // Working again, so a standing explanation (a revoked permission
            // granted back) would offer to fix what the user just fixed.
            state.setBiometricsDisabledReason(null)
            state.setAcknowledgedBiometricsDisabledReason(null)
            return true
        }

        // Only an affirmative class-2 report destroys; 'secret' and 'none' are
        // ambiguous, as iOS reports 'secret' during a Face ID lockout.
        if (level === 'weak') {
            await dropOptIn('weak-biometric')
            return false
        }
        deps.securityState().setBiometricsEnabled(false)
        return false
    }

    const checkBiometricsAvailable = async (): Promise<boolean> =>
        deps.biometrics().checkBiometricsAvailable()

    const reconcile = (): Promise<boolean> => {
        inFlightReconcile ??= checkBiometricsEnabled().finally(() => {
            inFlightReconcile = null
        })
        return inFlightReconcile
    }

    // Behind hydration, as the reconcile's own availability read is, so the
    // two land together and share one.
    const readAvailability = (): Promise<boolean> =>
        deps
            .keystoreReady()
            .catch(() => undefined)
            .then(checkAvailabilityShared)

    const writeBiometricBlob = async (
        blob: string,
        tokenHash: string,
    ): Promise<void> => {
        await deps.secrets().commitSecret({
            id: BIOMETRIC_BLOB_KEY_ID,
            bytes: encodeBiometricBlob(blob),
            metadata: { [BIOMETRIC_TOKEN_HASH_METADATA_KEY]: tokenHash },
        })
    }

    const enableBiometrics = async (
        prompt: BiometricsAuthenticatePrompt,
    ): Promise<EnableBiometricsResult> => {
        try {
            if (inFlightRearm) {
                await inFlightRearm.catch(() => undefined)
                if (deps.securityState().isBiometricsEnabled) {
                    return { ok: true }
                }
            }

            const available = await deps.biometrics().checkBiometricsAvailable()
            if (!available) {
                return { ok: false, reason: 'unavailable' }
            }

            const level = await deps.biometrics().getSecurityLevel()
            if (level === 'weak') {
                // The reconcile's own branch; with the toggle reading OFF
                // this is the only user-driven moment where dropping is
                // unambiguous.
                await dropOptIn('weak-biometric')
                return { ok: false, reason: 'weak-biometric' }
            }
            // 'secret' / 'none' are ambiguous (iOS Face ID lockout), so the
            // opt-in is kept.
            if (level !== 'strong') {
                return { ok: false, reason: 'unconfirmed' }
            }

            const armed = await deps.biometrics().armBiometricBinding()
            if (!armed) return { ok: false, reason: 'error' }

            // Arming destroyed any previous key, so a blob still in the
            // keystore is sealed under a key that is gone; drop it before
            // a declined ceremony can orphan it.
            await deps.secrets().removeSecret(BIOMETRIC_BLOB_KEY_ID)

            // The confirmation ceremony is the unwrap: proving the OS will
            // release the token is what proves unlock will work later.
            const confirmed = await deps
                .biometrics()
                .unwrapBiometricToken(armed.blob, prompt)
            if (!confirmed.success) {
                // No blob backs the key, and the reconcile never reaches a
                // binding without a blob, so it has to go now.
                await deps.biometrics().clearEnrollmentBinding()
                return { ok: false, reason: 'declined' }
            }

            try {
                if (!matchesHash(confirmed.token, armed.tokenHash)) {
                    await deps.biometrics().clearEnrollmentBinding()
                    return { ok: false, reason: 'error' }
                }
            } finally {
                confirmed.token.fill(0)
            }

            try {
                await writeBiometricBlob(armed.blob, armed.tokenHash)
            } catch (err) {
                // Same orphan hazard as the decline above.
                await deps.biometrics().clearEnrollmentBinding()
                throw err
            }
            const state = deps.securityState()
            state.setBiometricsEnabled(true)
            state.setBiometricsDisabledReason(null)
            // A fresh key must not inherit the count of the one it replaces.
            state.setBiometricUnwrapFailures(0)
            state.setBiometricRearmPending(false)
            return { ok: true }
        } catch {
            return { ok: false, reason: 'error' }
        }
    }

    /**
     * Finishes the upgrade the reconcile started: arms a fresh binding for a
     * swept pre-binding blob, with no ceremony. Only call it after the user
     * has just proven the PIN; a no-op when nothing is pending.
     */
    const completePendingBiometricRearm = (): Promise<void> => {
        if (!deps.securityState().isBiometricRearmPending) {
            return Promise.resolve()
        }
        inFlightRearm ??= (async () => {
            // No ceremony, like the legacy import: the next unlock is the
            // proof, and the decrypt-failure counter bounds a key that
            // turns out dead.
            const armed = await deps.biometrics().armBiometricBinding()
            if (!armed) {
                deps.securityState().setBiometricRearmPending(false)
                deps.securityState().setBiometricsDisabledReason(
                    'rebind-required',
                )
                return
            }
            try {
                await writeBiometricBlob(armed.blob, armed.tokenHash)
            } catch {
                await deps.biometrics().clearEnrollmentBinding()
                deps.securityState().setBiometricRearmPending(false)
                deps.securityState().setBiometricsDisabledReason(
                    'rebind-required',
                )
                return
            }
            const state = deps.securityState()
            state.setBiometricRearmPending(false)
            state.setBiometricsEnabled(true)
            state.setBiometricsDisabledReason(null)
            state.setBiometricUnwrapFailures(0)
        })().finally(() => {
            inFlightRearm = null
        })
        return inFlightRearm
    }

    const disableBiometrics = async (): Promise<void> => {
        await dropOptIn(null)
    }

    // Remembered per drop, so the offer is shown once rather than on every
    // unlock until the user gives in. `reason` is the one the user was shown.
    const acknowledgeBiometricsDisabled = (
        reason: Nullable<BiometricsDisabledReason>,
    ): void => {
        const state = deps.securityState()
        if (reason) state.setAcknowledgedBiometricsDisabledReason(reason)
        state.setBiometricsDisabledReason(null)
    }

    const handleUnwrapFailure = async (
        reason: BiometricUnwrapFailureReason,
    ): Promise<BiometricUnlockOutcome> => {
        // The one reason that is affirmative rather than a prompt outcome:
        // the OS destroyed the key.
        if (reason === 'invalidated') {
            await dropOptIn('enrollment-changed')
            return { kind: 'mismatch' }
        }
        // A key that passes the ceremony and still cannot release the
        // token is dead in every case but a pruned keystore operation, so
        // it is dropped once that stops looking transient.
        if (reason === 'decrypt-failed') {
            const failures = deps.securityState().biometricUnwrapFailures + 1
            if (failures >= MAX_BIOMETRIC_UNWRAP_FAILURES) {
                await dropOptIn('rebind-required')
                return { kind: 'mismatch' }
            }
            deps.securityState().setBiometricUnwrapFailures(failures)
        }
        return { kind: 'failed', reason }
    }

    // The prompt goes up before the reconcile and the keystore reads settle,
    // because on a slow keystore they queue behind every other caller for
    // seconds. Nothing they decide is skipped, only reordered: a refusal
    // dismisses the prompt, and a passed ceremony only becomes an unlock once
    // both have agreed and the token checks out.
    const unlockWithBiometrics = async (
        prompt: BiometricsAuthenticatePrompt,
        options?: BiometricUnlockOptions,
    ): Promise<BiometricUnlockOutcome> => {
        let session: Nullable<BiometricUnwrapSession> = null
        let isFinishing = false
        try {
            // `hasSecret` needs the hydrated metadata.
            await deps.keystoreReady().catch(() => undefined)

            const { hasSecret, withSecret, getSecretMetadata } = deps.secrets()

            // With no current blob there is nothing to unwrap yet, and a
            // legacy one has to be swept first, so the reconcile runs
            // before any prompt; it may still find a blob written since.
            let enabled: Nullable<Promise<boolean>> = null
            const hasCurrentBlob =
                !legacySweep &&
                !hasSecret(LEGACY_BIOMETRIC_BLOB_KEY_ID) &&
                hasSecret(BIOMETRIC_BLOB_KEY_ID)
            if (!hasCurrentBlob) {
                enabled = reconcile()
                // A swept pre-binding opt-in waits here for the PIN
                // (`completePendingBiometricRearm`); a ceremony alone must
                // not re-arm it, or any OS-accepted face unlocks the app.
                if (!(await enabled)) {
                    return { kind: 'failed', reason: 'unavailable' }
                }
            }

            // First, so no reconcile call is queued ahead of it natively.
            const activeSession = deps.biometrics().beginBiometricUnwrap(prompt)
            session = activeSession
            enabled ??= reconcile()
            const verifiedEnabled = enabled

            // Wrapped so a failed keystore read (null) is distinguishable
            // from bytes that came back but did not decode; only the latter
            // says anything about the blob.
            const lockoutRead = deps.readRecordLockout()
            const blobRead = withSecret(BIOMETRIC_BLOB_KEY_ID, bytes => ({
                decoded: decodeBiometricBlob(bytes),
            }))
            // Only for reads a refusal abandons; an awaited one still
            // throws.
            lockoutRead.catch(() => undefined)
            blobRead.catch(() => undefined)

            const refusal = (async (): Promise<
                Nullable<BiometricUnlockOutcome>
            > => {
                if (!(await verifiedEnabled)) {
                    return { kind: 'failed', reason: 'unavailable' }
                }
                // The store's lockout flag is not hydrated yet on a cold
                // start; the record is the authority, and biometrics must
                // not outrank a PIN lockout.
                const lockout = await lockoutRead
                return lockout === null ? null : { kind: 'locked', lockout }
            })()
            // Dismissed as soon as the answer is no, not after the user
            // authenticates against a prompt that cannot unlock.
            refusal.then(
                outcome => {
                    if (outcome) void activeSession.cancel()
                },
                () => undefined,
            )

            // A refusal does not wait for the dismissed ceremony to report
            // back; a passed ceremony still waits for the refusal check.
            const first = await Promise.race([
                refusal.then(outcome =>
                    outcome
                        ? { refused: outcome }
                        : new Promise<never>(() => undefined),
                ),
                activeSession.authenticated.then(result => ({
                    ceremony: result,
                })),
            ])
            if ('refused' in first) return first.refused
            const { ceremony } = first
            // Before the refusal check, which on a slow keystore can still
            // be reading for seconds after the user has authenticated.
            if (ceremony.success) options?.onAuthenticated?.()
            const refused = await refusal
            if (refused) return refused
            if (!ceremony.success) {
                return await handleUnwrapFailure(ceremony.reason)
            }

            const expected = getSecretMetadata(BIOMETRIC_BLOB_KEY_ID)?.[
                BIOMETRIC_TOKEN_HASH_METADATA_KEY
            ]
            const blob = await blobRead
            if (!blob) {
                return { kind: 'failed', reason: 'unavailable' }
            }
            if (!blob.decoded || typeof expected !== 'string') {
                await dropOptIn('rebind-required')
                return { kind: 'mismatch' }
            }

            // A wrong PIN entered during the ceremony writes its lockout
            // after the record read; the store already has it.
            const { lockout: storeLockout, failedAttempts } =
                deps.securityState()
            if (
                storeLockout !== null &&
                getLockoutRemainingMs(
                    storeLockout,
                    failedAttempts,
                    deps.readLockoutClocks(),
                ) > 0
            ) {
                return { kind: 'locked', lockout: storeLockout }
            }

            isFinishing = true
            const released = await activeSession.finish(blob.decoded)
            if (!released.success) {
                return await handleUnwrapFailure(released.reason)
            }

            try {
                // Only reachable through corruption: the released token is
                // not the one that was sealed.
                if (!matchesHash(released.token, expected)) {
                    await dropOptIn('rebind-required')
                    return { kind: 'mismatch' }
                }
            } finally {
                released.token.fill(0)
            }

            deps.securityState().setBiometricUnwrapFailures(0)
            return { kind: 'ok' }
        } catch {
            return { kind: 'failed', reason: 'unknown' }
        } finally {
            // Every exit short of `finish` must release the key a passed
            // ceremony left authorised.
            if (session && !isFinishing) void session.cancel()
        }
    }

    return {
        checkBiometricsEnabled,
        checkBiometricsAvailable,
        reconcile,
        readAvailability,
        enableBiometrics,
        disableBiometrics,
        acknowledgeBiometricsDisabled,
        unlockWithBiometrics,
        completePendingBiometricRearm,
    }
}

export type BiometricsController = ReturnType<typeof createBiometricsController>
