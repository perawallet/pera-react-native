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

import { MasterKeyNotFoundError } from '@algorandfoundation/react-native-keystore'
import type {
    Nullable,
    ReadFailureReason,
} from '@perawallet/wallet-core-shared'

/** Why a master-key copy, or the key as a whole, can't be used. `missing` means no copy exists. */
export type MasterKeyFault = 'missing' | ReadFailureReason

// Codes follow the migration native module's Keychain mapping.
const KEYCHAIN_CODE_FAULTS = new Map<string, MasterKeyFault>([
    ['-25308', 'locked'],
    ['-128', 'locked'],
    ['-25293', 'locked'],
    ['-34018', 'unavailable'],
    ['-25243', 'unavailable'],
    ['-25291', 'unavailable'],
    ['-26275', 'corrupt'],
    ['E_CRYPTO_FAILED', 'undecryptable'],
    ['E_KEYSTORE_ACCESS_ERROR', 'unavailable'],
])

// Reads only the `name` and `code`, so a raw Keychain message can never reach a
// report. The name match covers a duplicated package, which breaks `instanceof`.
const keychainFault = (error: unknown): MasterKeyFault => {
    if (
        error instanceof MasterKeyNotFoundError ||
        (error as Nullable<{ name?: unknown }>)?.name ===
            'MasterKeyNotFoundError'
    ) {
        return 'missing'
    }
    const code = (error as Nullable<{ code?: unknown }>)?.code
    return (
        (typeof code === 'string' && KEYCHAIN_CODE_FAULTS.get(code)) ||
        'unknown'
    )
}

// Duck-typed: the patched read throws an `AggregateError` when it gave up on every copy.
const nestedErrors = (error: unknown): readonly unknown[] | undefined => {
    const errors = (error as Nullable<{ errors?: unknown }>)?.errors
    return Array.isArray(errors) ? errors : undefined
}

/** One fault per copy the read gave up on, in read order. */
export const masterKeyCopyFaults = (
    error: unknown,
): readonly MasterKeyFault[] =>
    (nestedErrors(error) ?? [error]).map(keychainFault)

/** Whether `error` is a failed read of the master key, as opposed to any other error. */
export const isMasterKeyReadError = (error: unknown): boolean =>
    masterKeyCopyFaults(error).some(fault => fault !== 'unknown')

/** `locked` wins over every other fault, because unlocking the device clears it. */
export const masterKeyReadReason = (
    faults: readonly MasterKeyFault[],
): ReadFailureReason => {
    if (faults.includes('locked')) return 'locked'
    return faults.find(fault => fault !== 'missing') ?? 'unknown'
}

/** A missing key reads as `undecryptable`, as `assertMasterKeyReadable` reports it. */
export const masterKeyDeferReason = (error: unknown): ReadFailureReason =>
    error instanceof MasterKeyNotFoundError
        ? 'undecryptable'
        : masterKeyReadReason(masterKeyCopyFaults(error))
