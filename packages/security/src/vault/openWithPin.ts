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
import { MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT } from '../constants'
import {
    calculateLockoutSeconds,
    createLockoutDeadline,
    readLockoutClocks,
    resolveLockout,
} from '../lockout'
import { withPinRecordLock } from '../pinRecordLock'
import { readAttempts, sealAttempts, type AttemptState } from './attemptCounter'
import { holdMasterKey } from './sessionMasterKey'
import {
    ZERO_ATTEMPTS,
    derivePinSlotKeyOnly,
    openPinSlot,
    opensPinSlot,
    patchSlotFile,
    withHardwareSecret,
} from './slotAccess'
import { deriveAttemptKey } from './slotCrypto'
import { readSlotFile, type PinSlot, type SlotFile } from './slotFile'

export type OpenResult =
    | { kind: 'ok' }
    | { kind: 'duress' }
    | { kind: 'fail' }
    | { kind: 'locked-out'; remainingMs: number }

const attempt = async (
    pin: string,
    file: SlotFile,
    pinSlot: PinSlot,
    hardwareSecret: Uint8Array,
    attemptKey: Uint8Array,
): Promise<OpenResult> => {
    const writeAttempts = async (state: AttemptState) =>
        patchSlotFile({ attempts: await sealAttempts(state, attemptKey) })

    const stored = await readAttempts(file, attemptKey)
    const clocks = readLockoutClocks()
    const resolution = resolveLockout(stored, clocks)
    const isLockedOut = resolution.remainingMs > 0
    // Every write below builds on this, so a refund or a duress revert keeps
    // a reboot re-anchor or an expiry.
    const base: AttemptState = resolution.update
        ? { ...stored, ...resolution.update }
        : stored

    // Charged before any key is derived, so killing the app mid-attempt buys
    // no free guess. Charged during a lockout too: that entry still counts
    // towards the next lockout step.
    const newAttempts = base.failedAttempts + 1
    const charged: AttemptState = {
        ...base,
        failedAttempts: newAttempts,
        ...(newAttempts % MAX_PIN_ATTEMPTS_BEFORE_LOCKOUT === 0
            ? createLockoutDeadline(
                  calculateLockoutSeconds(newAttempts) * 1000,
                  clocks,
              )
            : {}),
    }
    await writeAttempts(charged)

    // Both slots are derived on every attempt, locked out or not, armed or
    // not, and neither is short-circuited on a match: a duress unlock must
    // take as long as a normal one, or watching it would reveal it. During a
    // lockout the PIN slot is never decrypted: a right guess would put the
    // master key in memory, and decrypt's success and failure paths differ.
    let opened: Nullable<Uint8Array> = null
    try {
        if (isLockedOut) {
            await derivePinSlotKeyOnly(hardwareSecret, pin, pinSlot)
        } else {
            opened = await openPinSlot(hardwareSecret, pin, pinSlot)
        }
        // Overlaps the duress derivation, but settles before `ok` returns.
        const refund = opened
            ? writeAttempts(ZERO_ATTEMPTS).catch(error => {
                  logger.warn(
                      'PIN attempt refund failed; the attempt stays charged',
                      { error },
                  )
              })
            : null
        const isDuress =
            (await opensPinSlot(hardwareSecret, pin, file.duress)) &&
            file.duressEnabled === 1

        if (opened) {
            await refund
            holdMasterKey(opened)
            opened = null
            return { kind: 'ok' }
        }
        // Reverted to the count before this attempt rather than zeroed:
        // zeroing would let a duress entry clear a lockout on the settings
        // path, where duress does not wipe. No telemetry on this branch.
        // A failed revert must not swallow the result: the caller's wipe and
        // decoy hang on it, and a charged attempt is the lesser harm.
        if (isDuress) {
            await writeAttempts(base).catch(error => {
                logger.warn(
                    'PIN attempt revert failed; the attempt stays charged',
                    { error },
                )
            })
            return { kind: 'duress' }
        }
        const { remainingMs } = resolveLockout(charged, clocks)
        return remainingMs > 0
            ? { kind: 'locked-out', remainingMs }
            : { kind: 'fail' }
    } finally {
        zeroBytes(opened)
    }
}

/** Charges the attempt itself; on `ok` the master key is held. */
export const openWithPin = (pin: string): Promise<OpenResult> =>
    withPinRecordLock(async () => {
        const file = readSlotFile()
        const pinSlot = file?.pin
        if (!file || !pinSlot) return { kind: 'fail' }
        return withHardwareSecret(async hardwareSecret => {
            const attemptKey = await deriveAttemptKey(hardwareSecret)
            try {
                return await attempt(
                    pin,
                    file,
                    pinSlot,
                    hardwareSecret,
                    attemptKey,
                )
            } finally {
                zeroBytes(attemptKey)
            }
        })
    })
