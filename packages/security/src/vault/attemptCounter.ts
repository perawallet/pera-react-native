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

import { hasValidAttemptFields, type LockoutFields } from '../lockout'
import { VaultUnreadableError } from './errors'
import { openKey, sealKey, type SealedKey } from './slotCrypto'
import type { SlotFile } from './slotFile'

export type AttemptState = LockoutFields & { failedAttempts: number }

const parseAttempts = (bytes: Uint8Array): AttemptState => {
    let parsed: unknown
    try {
        parsed = JSON.parse(new TextDecoder().decode(bytes))
    } catch {
        throw new VaultUnreadableError('attempt counter is not JSON')
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !hasValidAttemptFields(parsed as Record<string, unknown>)
    ) {
        throw new VaultUnreadableError('bad attempt counter')
    }
    const state = parsed as AttemptState
    return { ...state, monotonicLockout: state.monotonicLockout ?? null }
}

/** Throws on a counter it cannot open: resetting it would hand out fresh PIN guesses. */
export const readAttempts = async (
    file: SlotFile,
    attemptKey: Uint8Array,
): Promise<AttemptState> => {
    const bytes = await openKey(attemptKey, file.attempts)
    if (!bytes) {
        throw new VaultUnreadableError('attempt counter does not open')
    }
    return parseAttempts(bytes)
}

export const sealAttempts = (
    state: AttemptState,
    attemptKey: Uint8Array,
): Promise<SealedKey> =>
    sealKey(attemptKey, new TextEncoder().encode(JSON.stringify(state)))
