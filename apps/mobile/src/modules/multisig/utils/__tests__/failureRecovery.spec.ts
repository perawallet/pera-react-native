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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    FAILED_RECOVERY_WINDOW_MS,
    failureRecoveryMs,
} from '../failureRecovery'

const EXPIRY_MS = Date.UTC(2026, 0, 1)

const recoveryAt = (msAfterExpiry: number): number => {
    vi.setSystemTime(EXPIRY_MS + msAfterExpiry)
    return failureRecoveryMs({ expectedExpireDatetime: new Date(EXPIRY_MS) })
}

describe('failureRecoveryMs', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('waits thirty seconds, in milliseconds', () => {
        expect(FAILED_RECOVERY_WINDOW_MS).toBe(30_000)
        expect(recoveryAt(-1)).toBe(30_000)
    })

    it('keeps the whole window however long ago the request was made', () => {
        expect(recoveryAt(-6 * 60 * 60 * 1000)).toBe(FAILED_RECOVERY_WINDOW_MS)
    })

    it.each([
        ['at the expiry', 0, FAILED_RECOVERY_WINDOW_MS],
        ['one window past the expiry', 30_000, FAILED_RECOVERY_WINDOW_MS],
        ['just over one window past the expiry', 30_001, 0],
    ])('gives %s', (_name, msAfterExpiry, expected) => {
        expect(recoveryAt(msAfterExpiry)).toBe(expected)
    })
})
