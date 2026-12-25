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
import { getProvider } from '@perawallet/wallet-extension-provider'
import { VaultUnreadableError } from './errors'
import type { KdfParams, SealedKey } from './slotCrypto'

const STORAGE_KEY = 'pera.vault.slots'

export type PinSlot = { salt: string; kdf: KdfParams; sealed: SealedKey }

export type SlotFile = {
    v: 1
    /** Master key sealed with the hardware secret, for users without a PIN. */
    device: Nullable<SealedKey>
    pin: Nullable<PinSlot>
    /** Always present, sealing random bytes while disarmed, so arming it changes no shape or timing. */
    duress: PinSlot
    // 0|1 rather than a boolean: JSON `true`/`false` differ in length, which
    // would leak through the file size whether duress is armed.
    duressEnabled: 0 | 1
    /** `blob` is the OS-wrapped token from the native biometric module. */
    biometric: Nullable<{ blob: string; sealed: SealedKey }>
    /** Autofill key sealed with the hardware secret. */
    autofill: Nullable<SealedKey>
    /** `AttemptState` sealed with the attempt key. */
    attempts: SealedKey
}

type Check = (value: unknown) => boolean

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isText: Check = value => typeof value === 'string' && value.length > 0

const isPositiveInteger: Check = value =>
    typeof value === 'number' && Number.isInteger(value) && value > 0

const isSealedKey: Check = value =>
    isObject(value) && isText(value.iv) && isText(value.content)

const isKdfParams: Check = value =>
    isObject(value) &&
    value.kind === 'argon2id' &&
    isPositiveInteger(value.timeCost) &&
    isPositiveInteger(value.memoryCost) &&
    isPositiveInteger(value.parallelism)

const isPinSlot: Check = value =>
    isObject(value) &&
    isText(value.salt) &&
    isKdfParams(value.kdf) &&
    isSealedKey(value.sealed)

const isBiometricSlot: Check = value =>
    isObject(value) && isText(value.blob) && isSealedKey(value.sealed)

const nullOr =
    (check: Check): Check =>
    value =>
        value === null || check(value)

const FIELD_CHECKS: Record<keyof SlotFile, Check> = {
    v: value => value === 1,
    device: nullOr(isSealedKey),
    pin: nullOr(isPinSlot),
    duress: isPinSlot,
    duressEnabled: value => value === 0 || value === 1,
    biometric: nullOr(isBiometricSlot),
    autofill: nullOr(isSealedKey),
    attempts: isSealedKey,
}

const parseSlotFile = (raw: string): SlotFile => {
    let parsed: unknown
    try {
        parsed = JSON.parse(raw)
    } catch {
        throw new VaultUnreadableError('not JSON')
    }
    if (!isObject(parsed)) throw new VaultUnreadableError('not an object')
    const invalid = Object.entries(FIELD_CHECKS).find(
        ([field, check]) => !check(parsed[field]),
    )
    if (invalid) throw new VaultUnreadableError(`bad field ${invalid[0]}`)
    return parsed as SlotFile
}

/** `null` only when no file was ever written. */
export const readSlotFile = (): Nullable<SlotFile> => {
    const raw = getProvider().keyValueStorage.getItem(STORAGE_KEY)
    return raw === null ? null : parseSlotFile(raw)
}

export const writeSlotFile = (file: SlotFile): void => {
    getProvider().keyValueStorage.setItem(STORAGE_KEY, JSON.stringify(file))
}

export const removeSlotFile = (): void => {
    getProvider().keyValueStorage.removeItem(STORAGE_KEY)
}
