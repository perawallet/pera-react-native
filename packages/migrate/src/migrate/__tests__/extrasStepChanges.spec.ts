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

import { describe, expect, it } from 'vitest'
import { extrasStepChanges } from '../extrasStepChanges'
import type { ExtrasMigrationResult } from '../runExtrasMigration'

const nothingCarriedOver: ExtrasMigrationResult = {
    preferences: 0,
    swaps: 0,
    deviceIdentifiers: 0,
    contacts: { imported: 0, skipped: 2 },
    notifications: { muted: 0 },
    auth: {
        pinMigrated: false,
        biometricMigrated: false,
        lockoutMigrated: false,
    },
    walletConnect: { imported: 0, skipped: 1 },
    passkeys: { imported: 0, skipped: 1, failed: 0 },
    stashed: { walletConnectHistoryBlobStashed: false },
    failed: [],
}

describe('extrasStepChanges', () => {
    it('counts what each step carried over', () => {
        expect(
            extrasStepChanges({
                preferences: 5,
                swaps: 1,
                deviceIdentifiers: 2,
                contacts: { imported: 2, skipped: 1 },
                notifications: { muted: 3 },
                auth: {
                    pinMigrated: true,
                    biometricMigrated: true,
                    lockoutMigrated: false,
                },
                walletConnect: { imported: 4, skipped: 0 },
                passkeys: { imported: 1, skipped: 0, failed: 0 },
                stashed: { walletConnectHistoryBlobStashed: true },
                failed: [],
            }),
        ).toEqual({
            preferences: 5,
            swaps: 1,
            deviceIdentifiers: 2,
            contacts: 2,
            notifications: 3,
            auth: 2,
            walletConnect: 4,
            passkeys: 1,
            stashed: 1,
        })
    })

    it('counts zero for every step when only skips happened', () => {
        expect(Object.values(extrasStepChanges(nothingCarriedOver))).toEqual(
            Array(9).fill(0),
        )
    })
})
