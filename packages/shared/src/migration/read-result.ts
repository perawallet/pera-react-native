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

import { logger } from '../utils/logging'

// Module-private so the runtime list backs both the type and the bridge validation.
const READ_FAILURE_REASONS = [
    'locked',
    'corrupt',
    'undecryptable',
    'unavailable',
    'unknown',
] as const

/** A secret-free cause for a read that could not be completed. */
export type ReadFailureReason = (typeof READ_FAILURE_REASONS)[number]

/**
 * The outcome of reading pre-existing data. `absent` means the source was
 * checked and holds nothing; `failed` means it could not be read, which says
 * nothing about whether data exists.
 */
export type ReadResult<T> =
    | { readonly status: 'read'; readonly value: T }
    | { readonly status: 'absent' }
    | { readonly status: 'failed'; readonly reason: ReadFailureReason }

/** A successful read. `readValue([])` is a read of an empty collection, not `absent`. */
export const readValue = <T>(value: T): ReadResult<T> => ({
    status: 'read',
    value,
})

export const readAbsent = (): ReadResult<never> => ({ status: 'absent' })

export const readFailed = (reason: ReadFailureReason): ReadResult<never> => ({
    status: 'failed',
    reason,
})

export const isRead = <T>(
    result: ReadResult<T>,
): result is Extract<ReadResult<T>, { status: 'read' }> =>
    result.status === 'read'

export const isFailed = <T>(
    result: ReadResult<T>,
): result is Extract<ReadResult<T>, { status: 'failed' }> =>
    result.status === 'failed'

/** The `default` of a `switch` over `status`; fails to compile if a case is unhandled. */
export const unreachableRead = (result: never): never => {
    // Constant message: the argument can hold key material.
    void result
    throw new Error('ReadResult status is not read, absent or failed')
}

/** Calls exactly one handler. All three are required, so `failed` cannot be skipped. */
export const matchRead = <T, R>(
    result: ReadResult<T>,
    handlers: {
        read: (value: T) => R
        absent: () => R
        failed: (reason: ReadFailureReason) => R
    },
): R => {
    switch (result.status) {
        case 'read': {
            return handlers.read(result.value)
        }
        case 'absent': {
            return handlers.absent()
        }
        case 'failed': {
            return handlers.failed(result.reason)
        }
        default: {
            return unreachableRead(result)
        }
    }
}

/**
 * The only way to turn `failed` into `absent`. `because` must be a code
 * constant, never a value or an error message, and stays on the device
 * (console only). Never use this on a read that decides a deletion or a done
 * marker.
 */
export const treatFailedAsAbsent = <T>(
    result: ReadResult<T>,
    because: string,
): ReadResult<T> => {
    if (result.status !== 'failed') {
        return result
    }
    logger.warn('[Migration] failed read treated as absent', {
        reason: result.reason,
        because,
    })
    return readAbsent()
}

const isFailureReason = (reason: unknown): reason is ReadFailureReason =>
    (READ_FAILURE_REASONS as readonly unknown[]).includes(reason)

const decodeBridgedRead = <T>(
    raw: unknown,
    parseValue: (value: unknown) => T,
): ReadResult<T> => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return readFailed('unknown')
    }
    const { status, reason, value } = raw as Record<string, unknown>
    switch (status) {
        case 'absent': {
            return readAbsent()
        }
        case 'failed': {
            return readFailed(isFailureReason(reason) ? reason : 'unknown')
        }
        case 'read': {
            if (value === null || value === undefined) {
                return readFailed('corrupt')
            }
            try {
                return readValue(parseValue(value))
            } catch {
                return readFailed('corrupt')
            }
        }
        default: {
            return readFailed('unknown')
        }
    }
}

/**
 * Decodes the map a native migration module returns; see
 * `docs/MIGRATIONS.md` § "Wire shape". Never throws and logs nothing.
 */
export const parseBridgedRead = <T>(
    raw: unknown,
    parseValue: (value: unknown) => T,
): ReadResult<T> => {
    try {
        return decodeBridgedRead(raw, parseValue)
    } catch {
        // A throwing getter on a hostile map; the contract is to never throw.
        return readFailed('unknown')
    }
}
