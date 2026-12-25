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

import { zeroBytes } from '@perawallet/wallet-core-kms'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { DuressPinMatchesPinError, PinMatchesDuressPinError } from '../errors'
import { readLockoutClocks, resolveLockout } from '../lockout'
import { withPinRecordLock } from '../pinRecordLock'
import { readAttempts, sealAttempts, type AttemptState } from './attemptCounter'
import {
    AutofillKeyMissingError,
    BiometricSlotNeedsPinError,
    HardwareSecretExistsError,
    VaultExistsError,
    VaultUnreadableError,
} from './errors'
import {
    createHardwareSecret,
    getHardwareSecret,
    removeHardwareSecret,
} from './hardwareSecret'
import {
    dropMasterKey,
    holdMasterKey,
    requireMasterKeyCopy,
} from './sessionMasterKey'
import {
    KEY_LENGTH,
    ZERO_ATTEMPTS,
    opensPinSlot,
    patchSlotFile,
    randomBytes,
    requireSlotFile,
    sealAttemptState,
    sealDuressSlot,
    sealPinSlot,
    withHardwareSecret,
} from './slotAccess'
import {
    deriveAttemptKey,
    deriveBiometricKey,
    openKey,
    sealKey,
    type SealedKey,
} from './slotCrypto'
import { readSlotFile, removeSlotFile, writeSlotFile } from './slotFile'

export type VaultState = {
    exists: boolean
    hasPin: boolean
    hasBiometric: boolean
}

// A secret with no slot file means an earlier create stopped between its two
// writes. Nothing was sealed under that secret, so reusing it is safe.
const obtainHardwareSecret = async (): Promise<Uint8Array> => {
    try {
        return await createHardwareSecret()
    } catch (error) {
        if (error instanceof HardwareSecretExistsError) {
            return getHardwareSecret()
        }
        throw error
    }
}

const holdIfOpened = (key: Nullable<Uint8Array>): boolean => {
    if (!key) return false
    holdMasterKey(key)
    return true
}

// One write: a kill leaves either the previous file or the new one, never none.
const writeVault = async (
    key: Uint8Array,
    autofill: Nullable<SealedKey>,
): Promise<void> => {
    if (key.length !== KEY_LENGTH) {
        throw new Error(`master key must be ${KEY_LENGTH} bytes`)
    }
    const hardwareSecret = await obtainHardwareSecret()
    try {
        writeSlotFile({
            v: 1,
            device: await sealKey(hardwareSecret, key),
            pin: null,
            duress: await sealDuressSlot(hardwareSecret, null),
            duressEnabled: 0,
            biometric: null,
            autofill,
            attempts: await sealAttemptState(hardwareSecret, ZERO_ATTEMPTS),
        })
    } finally {
        zeroBytes(hardwareSecret)
    }
}

/** Takes ownership of `masterKey`, zeroing it if the vault cannot be created. */
export const createVault = (masterKey?: Uint8Array): Promise<void> =>
    withPinRecordLock(async () => {
        let key: Nullable<Uint8Array> = masterKey ?? randomBytes(KEY_LENGTH)
        try {
            if (readSlotFile()) throw new VaultExistsError()
            await writeVault(key, null)
            holdMasterKey(key)
            key = null
        } finally {
            zeroBytes(key)
        }
    })

/**
 * Rebuilds the vault around `masterKey` over the existing slot file. Refused
 * with a PIN slot: that would discard what only the PIN opens. The autofill slot is carried over: it
 * is sealed with the hardware secret, which stays, and the passkey records it
 * seals are unreadable without it. Takes ownership of `masterKey`.
 */
export const replaceVault = (masterKey: Uint8Array): Promise<void> =>
    withPinRecordLock(async () => {
        let key: Nullable<Uint8Array> = masterKey
        try {
            const { autofill, pin } = requireSlotFile()
            if (pin) throw new VaultExistsError()
            await writeVault(key, autofill)
            holdMasterKey(key)
            key = null
        } finally {
            zeroBytes(key)
        }
    })

export const openWithDevice = async (): Promise<boolean> => {
    const device = readSlotFile()?.device
    if (!device) return false
    return holdIfOpened(
        await withHardwareSecret(hardwareSecret =>
            openKey(hardwareSecret, device),
        ),
    )
}

const withBiometricKey = <T>(
    token: Uint8Array,
    fn: (biometricKey: Uint8Array) => Promise<T>,
): Promise<T> =>
    withHardwareSecret(async hardwareSecret => {
        const biometricKey = await deriveBiometricKey(hardwareSecret, token)
        try {
            return await fn(biometricKey)
        } finally {
            zeroBytes(biometricKey)
        }
    })

export type BiometricOpenResult =
    | { kind: 'ok' }
    | { kind: 'fail' }
    | { kind: 'locked-out'; remainingMs: number }

/**
 * Refused during a PIN lockout, or biometrics would be a way around it. A
 * success clears the PIN attempts, as a right PIN does; a failure charges
 * none, since the OS limits biometric guesses itself. Queued with the PIN
 * attempts, so one still being checked is counted first.
 */
export const openWithBiometricToken = (
    token: Uint8Array,
): Promise<BiometricOpenResult> =>
    withPinRecordLock(async () => {
        const file = readSlotFile()
        const biometric = file?.biometric
        if (!file || !biometric) return { kind: 'fail' }
        return withHardwareSecret(async hardwareSecret => {
            const attemptKey = await deriveAttemptKey(hardwareSecret)
            try {
                const { remainingMs } = resolveLockout(
                    await readAttempts(file, attemptKey),
                    readLockoutClocks(),
                )
                if (remainingMs > 0) return { kind: 'locked-out', remainingMs }

                const isOpened = holdIfOpened(
                    await withBiometricKey(token, biometricKey =>
                        openKey(biometricKey, biometric.sealed),
                    ),
                )
                if (!isOpened) return { kind: 'fail' }
                try {
                    patchSlotFile({
                        attempts: await sealAttempts(ZERO_ATTEMPTS, attemptKey),
                    })
                } catch (error) {
                    logger.warn(
                        'Clearing the PIN attempts failed; they stay charged',
                        { error },
                    )
                }
                return { kind: 'ok' }
            } finally {
                zeroBytes(attemptKey)
            }
        })
    })

const withMasterKeyCopy = async <T>(
    fn: (masterKey: Uint8Array) => Promise<T>,
): Promise<T> => {
    const masterKey = requireMasterKeyCopy()
    try {
        return await fn(masterKey)
    } finally {
        zeroBytes(masterKey)
    }
}

/**
 * Replaces the device slot; an armed duress slot stays armed. `attempts` seeds
 * the counter in the same write, for an import carrying a count and lockout
 * over (`lockoutEndTime` in epoch ms); otherwise it starts from zero.
 */
export const setPinSlot = (
    pin: string,
    attempts?: Pick<AttemptState, 'failedAttempts' | 'lockoutEndTime'>,
): Promise<void> =>
    withPinRecordLock(() =>
        withMasterKeyCopy(async masterKey => {
            const file = requireSlotFile()
            await withHardwareSecret(async hardwareSecret => {
                // A regular match unlocks before the duress result is read,
                // so a shared PIN would leave duress unreachable.
                if (
                    file.duressEnabled === 1 &&
                    (await opensPinSlot(hardwareSecret, pin, file.duress))
                ) {
                    throw new PinMatchesDuressPinError()
                }
                patchSlotFile({
                    device: null,
                    pin: await sealPinSlot(hardwareSecret, pin, masterKey),
                    attempts: await sealAttemptState(hardwareSecret, {
                        ...ZERO_ATTEMPTS,
                        ...attempts,
                    }),
                })
            })
        }),
    )

/** Biometrics and duress only make sense behind a PIN, so both go with it. */
export const removePinSlot = (): Promise<void> =>
    withPinRecordLock(() =>
        withMasterKeyCopy(async masterKey => {
            requireSlotFile()
            await withHardwareSecret(async hardwareSecret =>
                patchSlotFile({
                    device: await sealKey(hardwareSecret, masterKey),
                    pin: null,
                    biometric: null,
                    duress: await sealDuressSlot(hardwareSecret, null),
                    duressEnabled: 0,
                    attempts: await sealAttemptState(
                        hardwareSecret,
                        ZERO_ATTEMPTS,
                    ),
                }),
            )
        }),
    )

/**
 * `null` disarms. Arming needs a PIN slot: no lock screen could reach duress
 * without one. Needs the master key only as proof of an unlock: while locked,
 * the match error would tell a caller the PIN without charging an attempt.
 */
export const setDuressSlot = (pin: Nullable<string>): Promise<void> =>
    withPinRecordLock(() =>
        withMasterKeyCopy(async () => {
            const file = requireSlotFile()
            if (pin !== null && !file.pin) {
                throw new Error('a duress PIN needs a regular PIN first')
            }
            await withHardwareSecret(async hardwareSecret => {
                if (
                    pin !== null &&
                    file.pin &&
                    (await opensPinSlot(hardwareSecret, pin, file.pin))
                ) {
                    throw new DuressPinMatchesPinError()
                }
                patchSlotFile({
                    duress: await sealDuressSlot(hardwareSecret, pin),
                    duressEnabled: pin === null ? 0 : 1,
                })
            })
        }),
    )

export const isDuressArmed = (): boolean => readSlotFile()?.duressEnabled === 1

/** `blob` is stored as given: the native module's OS-wrapped token, base64. */
export const setBiometricSlot = (
    blob: string,
    token: Uint8Array,
): Promise<void> =>
    withPinRecordLock(() =>
        withMasterKeyCopy(async masterKey => {
            if (!requireSlotFile().pin) throw new BiometricSlotNeedsPinError()
            const sealed: SealedKey = await withBiometricKey(
                token,
                biometricKey => sealKey(biometricKey, masterKey),
            )
            patchSlotFile({ biometric: { blob, sealed } })
        }),
    )

/** The OS-wrapped token the native unwrap needs; readable while locked. */
export const readBiometricSlotBlob = (): Nullable<string> =>
    readSlotFile()?.biometric?.blob ?? null

export const removeBiometricSlot = (): void => {
    if (readSlotFile()) patchSlotFile({ biometric: null })
}

export const getVaultState = (): VaultState => {
    const file = readSlotFile()
    return {
        exists: file !== null,
        hasPin: Boolean(file?.pin),
        hasBiometric: Boolean(file?.biometric),
    }
}

/** Needs only the hardware secret, so the lock screen can read it before unlock. */
export const getAttemptState = async (): Promise<AttemptState> => {
    const file = readSlotFile()
    if (!file) return { ...ZERO_ATTEMPTS }
    return withHardwareSecret(async hardwareSecret => {
        const attemptKey = await deriveAttemptKey(hardwareSecret)
        try {
            return await readAttempts(file, attemptKey)
        } finally {
            zeroBytes(attemptKey)
        }
    })
}

/**
 * Writes back a reboot re-anchor or an expiry, so a relaunch on the same boot
 * keeps the anchored deadline instead of restarting the window each time.
 */
export const settleAttemptState = (): Promise<AttemptState> =>
    withPinRecordLock(async () => {
        const file = readSlotFile()
        if (!file) return { ...ZERO_ATTEMPTS }
        return withHardwareSecret(async hardwareSecret => {
            const attemptKey = await deriveAttemptKey(hardwareSecret)
            try {
                const stored = await readAttempts(file, attemptKey)
                const { update } = resolveLockout(stored, readLockoutClocks())
                if (!update) return stored
                const settled = { ...stored, ...update }
                try {
                    patchSlotFile({
                        attempts: await sealAttempts(settled, attemptKey),
                    })
                } catch (error) {
                    // Still enforced from memory; the next read resolves it again.
                    logger.warn('Persisting the resolved PIN lockout failed', {
                        error,
                    })
                }
                return settled
            } finally {
                zeroBytes(attemptKey)
            }
        })
    })

/** Needs the master key only as proof of an unlock, or it would lift a lockout. */
export const resetAttempts = (): Promise<void> =>
    withPinRecordLock(async () => {
        if (!readSlotFile()) return
        await withMasterKeyCopy(() =>
            withHardwareSecret(async hardwareSecret =>
                patchSlotFile({
                    attempts: await sealAttemptState(
                        hardwareSecret,
                        ZERO_ATTEMPTS,
                    ),
                }),
            ),
        )
    })

/**
 * The autofill key seals passkey records for native autofill, which must open
 * them while Pera is locked, so it is sealed with the hardware secret alone,
 * never with the PIN. Never replaces an existing slot, even an unopenable one:
 * a new key would orphan every passkey record sealed with the old one.
 */
export const ensureAutofillKey = (): Promise<void> =>
    withPinRecordLock(async () => {
        if (requireSlotFile().autofill) return
        const autofillKey = randomBytes(KEY_LENGTH)
        try {
            const sealed = await withHardwareSecret(hardwareSecret =>
                sealKey(hardwareSecret, autofillKey),
            )
            patchSlotFile({ autofill: sealed })
        } finally {
            zeroBytes(autofillKey)
        }
    })

/** Works while locked. A fresh copy each call; the caller zeroes it. */
export const getAutofillKeyCopy = async (): Promise<Uint8Array> => {
    const sealed = readSlotFile()?.autofill
    if (!sealed) throw new AutofillKeyMissingError()
    const autofillKey = await withHardwareSecret(hardwareSecret =>
        openKey(hardwareSecret, sealed),
    )
    if (!autofillKey) {
        throw new VaultUnreadableError('the autofill slot does not open')
    }
    return autofillKey
}

// The slot file goes before the secret: a secret left behind by a failed
// removal is reused by the next `createVault`, while a slot file left behind
// would read as a restore onto a new phone.
export const destroyVault = (): Promise<void> =>
    withPinRecordLock(async () => {
        dropMasterKey()
        removeSlotFile()
        await removeHardwareSecret()
    })
