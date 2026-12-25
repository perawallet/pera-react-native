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
import {
    decodeFromBase64,
    encodeToBase64,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { CLEARED_LOCKOUT } from '../lockout'
import { sealAttempts, type AttemptState } from './attemptCounter'
import { getHardwareSecret } from './hardwareSecret'
import {
    PIN_KDF_PARAMS,
    deriveAttemptKey,
    deriveSlotKey,
    openKey,
    sealKey,
    type SealedKey,
} from './slotCrypto'
import {
    readSlotFile,
    writeSlotFile,
    type PinSlot,
    type SlotFile,
} from './slotFile'

export const KEY_LENGTH = 32
const SALT_LENGTH = 16

export const ZERO_ATTEMPTS: AttemptState = {
    failedAttempts: 0,
    ...CLEARED_LOCKOUT,
}

export const randomBytes = (length: number): Uint8Array =>
    crypto.getRandomValues(new Uint8Array(length))

export const requireSlotFile = (): SlotFile => {
    const file = readSlotFile()
    if (!file) throw new Error('there is no vault on this device')
    return file
}

// Re-reads the file in the same tick as the write: `removeBiometricSlot` is
// synchronous and runs outside the lock, so writing back a file read before an
// await would bring its slot back.
export const patchSlotFile = (patch: Partial<SlotFile>): void => {
    writeSlotFile({ ...requireSlotFile(), ...patch })
}

export const withHardwareSecret = async <T>(
    fn: (hardwareSecret: Uint8Array) => Promise<T>,
): Promise<T> => {
    const hardwareSecret = await getHardwareSecret()
    try {
        return await fn(hardwareSecret)
    } finally {
        zeroBytes(hardwareSecret)
    }
}

export const sealPinSlot = async (
    hardwareSecret: Uint8Array,
    pin: string,
    key: Uint8Array,
): Promise<PinSlot> => {
    const salt = randomBytes(SALT_LENGTH)
    const slotKey = await deriveSlotKey(
        hardwareSecret,
        pin,
        salt,
        PIN_KDF_PARAMS,
    )
    try {
        return {
            salt: encodeToBase64(salt),
            kdf: PIN_KDF_PARAMS,
            sealed: await sealKey(slotKey, key),
        }
    } finally {
        zeroBytes(slotKey)
    }
}

export const openPinSlot = async (
    hardwareSecret: Uint8Array,
    pin: string,
    slot: PinSlot,
): Promise<Nullable<Uint8Array>> => {
    const slotKey = await deriveSlotKey(
        hardwareSecret,
        pin,
        decodeFromBase64(slot.salt),
        slot.kdf,
    )
    try {
        return await openKey(slotKey, slot.sealed)
    } finally {
        zeroBytes(slotKey)
    }
}

/** The full derivation cost of opening `slot`, without decrypting it. */
export const derivePinSlotKeyOnly = async (
    hardwareSecret: Uint8Array,
    pin: string,
    slot: PinSlot,
): Promise<void> => {
    const slotKey = await deriveSlotKey(
        hardwareSecret,
        pin,
        decodeFromBase64(slot.salt),
        slot.kdf,
    )
    // An empty try: the secret-zeroing lint only trusts a wipe in a finally block.
    try {
        return
    } finally {
        zeroBytes(slotKey)
    }
}

export const opensPinSlot = async (
    hardwareSecret: Uint8Array,
    pin: string,
    slot: PinSlot,
): Promise<boolean> => {
    const opened = await openPinSlot(hardwareSecret, pin, slot)
    try {
        return opened !== null
    } finally {
        zeroBytes(opened)
    }
}

/**
 * Armed or not, the slot seals random fill: a match is only ever a signal,
 * never a way to the master key. Disarmed, the passphrase is random base64,
 * which no PIN pad can type, so its shape and cost match an armed slot.
 */
export const sealDuressSlot = async (
    hardwareSecret: Uint8Array,
    pin: Nullable<string>,
): Promise<PinSlot> => {
    const fill = randomBytes(KEY_LENGTH)
    try {
        return await sealPinSlot(
            hardwareSecret,
            pin ?? encodeToBase64(randomBytes(SALT_LENGTH)),
            fill,
        )
    } finally {
        zeroBytes(fill)
    }
}

export const sealAttemptState = async (
    hardwareSecret: Uint8Array,
    state: AttemptState,
): Promise<SealedKey> => {
    const attemptKey = await deriveAttemptKey(hardwareSecret)
    try {
        return await sealAttempts(state, attemptKey)
    } finally {
        zeroBytes(attemptKey)
    }
}
