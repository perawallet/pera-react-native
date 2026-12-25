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

import type { Nullable } from '@perawallet/wallet-core-shared'

export type BiometricType = 'face' | 'fingerprint' | 'biometrics' | null

/**
 * The strongest authentication the device currently has enrolled.
 *
 * - `none`   — no screen lock at all.
 * - `secret` — PIN / pattern / password only, no biometric.
 * - `weak`   — class-2 biometric (e.g. 2D face unlock). Not sufficient for
 *              hardware-backed credential providers that require
 *              `BIOMETRIC_STRONG`.
 * - `strong` — class-3 biometric (fingerprint / 3D face).
 *
 * Maps directly onto Android's `BiometricManager` strength classes. iOS only
 * ever reports `none` / `secret` / `strong` (Face ID & Touch ID are strong;
 * there is no weak tier).
 */
export type BiometricSecurityLevel = 'none' | 'secret' | 'weak' | 'strong'

/**
 * Translated copy for the OS sheet. Both fields are required: the platform
 * layer holds no fallback copy, and AndroidX BiometricPrompt rejects a
 * PromptInfo without a title or a negative button text.
 */
export type BiometricsAuthenticatePrompt = {
    title: string
    cancelLabel: string
}

/**
 * Why a biometric ceremony failed. Only `system-cancel` (the OS dropping a
 * prompt without user action, e.g. the app was not active yet) is safe to
 * retry; every other reason is terminal. Android folds its OS cancel into
 * `user-cancel`, so `system-cancel` is effectively iOS-only.
 */
export type BiometricsAuthenticateFailureReason =
    | 'user-cancel'
    | 'system-cancel'
    | 'lockout'
    | 'unavailable'
    | 'failed'
    | 'unknown'

/**
 * Whether the biometric set enrolled right now is the one the user opted in
 * with. Neither {@link BiometricsService.checkBiometricsAvailable} nor
 * {@link BiometricsService.getSecurityLevel} can answer this: remove-then-add
 * of a fingerprint never passes through an observable bad state, so both keep
 * reporting an enrolled strong biometric across the change.
 *
 * - `valid`       — the key pair is present and intact.
 * - `changed`     — a biometric was added, or all of them removed. Android
 *                   only; iOS removes the key instead and reports `absent`.
 * - `absent`      — no key pair: a restored backup, a keystore reset, or an
 *                   iOS re-enrollment. Affirmative, unlike `unavailable`.
 * - `unavailable` — no reading could be taken (no native module, a native
 *                   failure). Not a revocation.
 */
export type BiometricEnrollmentBinding =
    | 'valid'
    | 'changed'
    | 'absent'
    | 'unavailable'

/**
 * Why biometrics cannot be used right now, at the granularity the *user-facing*
 * decision needs: whether they have to go and fix something, or whether it will
 * come back on its own.
 *
 * {@link BiometricsService.checkBiometricsAvailable} cannot answer that. On
 * Android it reduces to `canAuthenticate(BIOMETRIC_WEAK) == SUCCESS`, which
 * collapses a fingerprint lockout in with "nothing enrolled" — so acting on it
 * either nags users through a state that clears itself, or says nothing about
 * one that never will.
 *
 * - `available`    — usable now.
 * - `none-enrolled`— no biometric is enrolled. Persistent until the user
 *                    enrolls one.
 * - `denied`       — enrolled, but this app may not use it (iOS per-app Face ID
 *                    permission). Persistent until the user grants it. Android
 *                    has no equivalent and never reports this.
 * - `unavailable`  — temporarily unusable: sensor busy, or locked out after too
 *                    many attempts. Clears itself; must not be surfaced as a
 *                    problem the user has to solve.
 * - `unknown`      — the platform declined to say. Treated as `unavailable`.
 */
export type BiometricAvailability =
    | 'available'
    | 'none-enrolled'
    | 'denied'
    | 'unavailable'
    | 'unknown'

/**
 * The wrapped unlock token and the SHA-256 of its plaintext, hex-encoded. The
 * token itself is minted natively and never crosses the bridge on the way in —
 * only an unwrap returns it, during an unlock.
 */
export type BiometricArmResult = {
    blob: string
    tokenHash: string
}

/**
 * Why an unwrap failed.
 *
 * - `invalidated`    — the OS destroyed the key because the enrolled biometric
 *                      set changed. Affirmative; the opt-in is gone. Android
 *                      only: iOS removes the key instead, which reads as
 *                      `no-binding`.
 * - `decrypt-failed` — the ceremony passed, or the cipher could not be set up,
 *                      and the key still did not release the token. Usually a
 *                      dead key/blob pair, occasionally a keystore operation
 *                      pruned under load, so callers count it rather than act
 *                      on a single one.
 * - `no-binding`     — there is no key to unwrap with: a restored backup, a
 *                      keystore reset, or an iOS re-enrollment.
 *
 * Everything else is a prompt outcome. `system-cancel` in particular must
 * survive: it is the only reason the lock screen retries on, and it exists for
 * the deeplink cold start.
 */
export type BiometricUnwrapFailureReason =
    | BiometricsAuthenticateFailureReason
    | 'invalidated'
    | 'decrypt-failed'
    | 'no-binding'

export type BiometricUnwrapResult =
    | { success: true; token: Uint8Array }
    | { success: false; reason: BiometricUnwrapFailureReason }

export type BiometricCeremonyResult =
    | { success: true }
    | { success: false; reason: BiometricUnwrapFailureReason }

/**
 * One unwrap split around the ceremony, so the prompt does not wait for the
 * keystore read that produces the blob. A passed ceremony holds the authorised
 * key natively until `finish` or `cancel`; only one session exists at a time,
 * and beginning another cancels the last.
 */
export type BiometricUnwrapSession = {
    /** Settles when the ceremony ends. Never rejects. */
    authenticated: Promise<BiometricCeremonyResult>
    /** Releases the token from `blob` with the key the ceremony authorised. */
    finish(blob: string): Promise<BiometricUnwrapResult>
    /**
     * Dismisses the prompt if it is still up and drops an authorised key. A
     * dismissal settles `authenticated` with `system-cancel`. Safe to call at
     * any point, including after `finish`.
     */
    cancel(): Promise<void>
}

export type DeviceOwnerCheckResult =
    | 'confirmed'
    | 'cancelled'
    | 'no-passcode'
    | 'failed'

export interface BiometricsService {
    /**
     * Asks for a biometric or the device passcode. Proves the device's owner and
     * nothing about the wallet, so it never replaces the app PIN. Never rejects.
     */
    confirmDeviceOwner(prompt: string): Promise<DeviceOwnerCheckResult>
    getSupportedBiometricType(): Promise<BiometricType>
    checkBiometricsAvailable(): Promise<boolean>
    /**
     * The reason behind {@link checkBiometricsAvailable} returning false.
     * Prefer this wherever the answer drives something the user sees.
     */
    getAvailability(): Promise<BiometricAvailability>
    /**
     * The strongest enrolled authentication level. Distinct from
     * {@link checkBiometricsAvailable}, which only reports whether *some*
     * biometric exists — callers needing a hardware-backed (`strong`)
     * authenticator, such as the passkey credential provider, must check this.
     */
    getSecurityLevel(): Promise<BiometricSecurityLevel>
    /**
     * Never prompts: it runs on every mount of the biometrics hook, so it has
     * to be silent.
     */
    checkEnrollmentBinding(): Promise<BiometricEnrollmentBinding>
    /**
     * Compares the enrollment evidence a build from before OS-bound keys left
     * (Android's AES canary, iOS's stored domain-state digest) against the
     * current enrollment. Read-only and silent, so it has to run before
     * {@link clearEnrollmentBinding} destroys that evidence. Only `changed` is
     * affirmative; `absent` is the normal reading on most upgrades.
     */
    checkLegacyEnrollmentBinding(): Promise<BiometricEnrollmentBinding>
    clearEnrollmentBinding(): Promise<void>
    /**
     * Creates the OS-bound key pair, mints a random unlock token, wraps it, and
     * returns the ciphertext with the token's hash. Requires no biometric
     * ceremony — the wrap uses the public half — so it is safe on paths with no
     * user present, such as the legacy import. Resolves null when no key could
     * be created. Idempotent: it destroys any existing binding first.
     */
    armBiometricBinding(): Promise<Nullable<BiometricArmResult>>
    /**
     * Releases the unlock token, which requires a real biometric ceremony
     * against the Secure Enclave or TEE. Returns the token rather than a
     * verdict on purpose: a boolean here would be the defect this exists to
     * close.
     */
    unwrapBiometricToken(
        blob: string,
        prompt: BiometricsAuthenticatePrompt,
    ): Promise<BiometricUnwrapResult>
    /**
     * {@link unwrapBiometricToken} without the blob up front: the prompt goes
     * up now, and the caller supplies the blob once its read lands.
     */
    beginBiometricUnwrap(
        prompt: BiometricsAuthenticatePrompt,
    ): BiometricUnwrapSession
}
