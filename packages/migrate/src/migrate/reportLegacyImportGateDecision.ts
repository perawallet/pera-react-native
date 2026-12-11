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

import {
    migrationId,
    reportMigrationOutcome,
    type MigrationOutcomeResult,
} from '@perawallet/wallet-core-shared'

export type LegacyImportGateDecision =
    | 'shown'
    | 'skipped'
    | 'flag-off'
    | 'check-failed'
    | 'timed-out'

const resultOf = (
    decision: LegacyImportGateDecision,
): MigrationOutcomeResult => {
    switch (decision) {
        case 'shown': {
            return { outcome: 'applied' }
        }
        case 'skipped': {
            return { outcome: 'skipped', reason: 'opted-out' }
        }
        case 'flag-off': {
            return { outcome: 'skipped', reason: 'flag-off' }
        }
        case 'check-failed': {
            return { outcome: 'failed', reason: 'threw' }
        }
        case 'timed-out': {
            return { outcome: 'failed', reason: 'timed-out' }
        }
    }
}

export const reportLegacyImportGateDecision = (
    decision: LegacyImportGateDecision,
): void => {
    try {
        reportMigrationOutcome({
            mechanism: 'legacy-import',
            migrationId: migrationId('legacy-import/gate'),
            operation: 'run',
            ...resultOf(decision),
        })
    } catch {
        // allow-swallow: reporting never changes how the gate decides
    }
}
