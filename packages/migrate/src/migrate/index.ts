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

export {
    runMigration,
    type MigrationRunResult,
    type MigrationRunIncompleteReason,
} from './runMigration'
export { runMigrationSingleFlight } from './runMigrationSingleFlight'
export type {
    ImportedHdRoot,
    MigratedAccount,
    MigrateAccountArgs,
    LegacyAccountImportResult,
    LegacyAccountImportResults,
    LegacySecretCopy,
    MigrationDeps,
    MigrationFailure,
    MigrationFailureCause,
    MigrationResult,
    MigrationRunOptions,
} from './types'
export { LegacyKeyUnreadError, unreadLegacyKeyReason } from './legacyKeyUnread'
export { addKeylessAccountToStore } from './accountStoreOps'
export { isLegacyWipeAllowed } from './isLegacyWipeAllowed'
export { scrubLegacyPayloadSecrets } from './scrubLegacyPayload'
export {
    wipeMigratedLegacyData,
    type LegacyWipeOutcome,
} from './wipeMigratedLegacyData'
export {
    reportLegacyImportGateDecision,
    type LegacyImportGateDecision,
} from './reportLegacyImportGateDecision'
export {
    ALL_MIGRATION_STEPS,
    getPendingSteps,
    getStepTargetVersions,
    hasUnimportedLegacyAccounts,
    resolveCompletedStepVersions,
} from './stepVersions'
