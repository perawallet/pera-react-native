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

import type { LegacySkippedRows } from '@perawallet/wallet-extension-platform'
import type {
    ExtrasMigrationResult,
    ExtrasMigrationStepName,
} from './runExtrasMigration'

/** How many Pera 6 records or values each step carried over in this run. */
export const extrasStepChanges = (
    result: ExtrasMigrationResult,
): Record<ExtrasMigrationStepName, number> => ({
    preferences: result.preferences,
    swaps: result.swaps,
    deviceIdentifiers: result.deviceIdentifiers,
    contacts: result.contacts.imported,
    notifications: result.notifications.muted,
    auth: [
        result.auth.pinMigrated,
        result.auth.biometricMigrated,
        result.auth.lockoutMigrated,
    ].filter(Boolean).length,
    walletConnect: result.walletConnect.imported,
    passkeys: result.passkeys.imported,
})

/** Records each step left behind, those the native reader could not use included. */
export const extrasStepSkips = (
    result: ExtrasMigrationResult,
    skippedRows: LegacySkippedRows,
): Partial<Record<ExtrasMigrationStepName, number>> => ({
    contacts: result.contacts.skipped + skippedRows.contacts,
    walletConnect: result.walletConnect.skipped + skippedRows.walletConnectV1,
    passkeys: result.passkeys.skipped + skippedRows.passkeys,
})
