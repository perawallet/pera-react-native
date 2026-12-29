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

import type {
    MigrationService,
    MigrationStepName,
    MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useMigrationGateStore } from '../store/migrationGateStore'

/**
 * Target version per migration step. Bumping a step's target re-runs it on
 * next launch for every user whose recorded version is behind, users who
 * already migrated included, so steps must stay idempotent. It only reaches
 * devices that still hold the Pera 6 store: the wipe that follows a migration
 * leaves nothing to re-run from.
 */
export const MIGRATION_STEP_TARGET_VERSIONS: Record<MigrationStepName, number> =
    {
        // v2: authAddress fidelity + watch-account reconciliation.
        // v3: an unread key defers the account, and an existing account's key is verified.
        accounts: 3,
        // v2: Pera 6's iOS preferences live in standard defaults, which v1 never read. The re-run
        // fills only settings still at their defaults.
        preferences: 2,
        swaps: 2,
        // v2: legacy single-id fallback.
        // v3: device-id origin flags so migrated-id replacement
        // is observable for users who migrated before the flags existed.
        deviceIdentifiers: 3,
        // v2: a contact without a name is imported under its address; v1 dropped it on Android.
        contacts: 2,
        notifications: 1,
        auth: 1,
        walletConnect: 1,
        // v2: a failed passkey import is a failure, not a skip.
        passkeys: 2,
    }

export const ALL_MIGRATION_STEPS = Object.keys(
    MIGRATION_STEP_TARGET_VERSIONS,
) as MigrationStepName[]

/**
 * Targets that only fixed how iOS reads Pera 6's data. Other platforms stay on
 * the version before: they migrated these correctly, so a re-run would recover
 * nothing and could only bring back a Pera 6 value over a setting the user put
 * back to its default. A later bump of the same step applies everywhere again.
 */
const IOS_ONLY_TARGET_VERSIONS: Partial<Record<MigrationStepName, number>> = {
    preferences: 2,
    swaps: 2,
}

/** Targets as they apply on this device's platform. */
export const getStepTargetVersions = (): Record<MigrationStepName, number> => {
    const targets = { ...MIGRATION_STEP_TARGET_VERSIONS }
    if (getProvider().deviceInfo.getDevicePlatform() === 'ios') return targets
    for (const step of ALL_MIGRATION_STEPS) {
        if (IOS_ONLY_TARGET_VERSIONS[step] === targets[step]) targets[step] -= 1
    }
    return targets
}

/**
 * A pre-step-versioning sentinel means "everything the v1 code migrated" —
 * synthesized as version 1 for every step so target bumps re-run correctly.
 */
export const resolveCompletedStepVersions = async (
    service: MigrationService,
): Promise<MigrationStepVersions> => {
    const record = await service.getCompletedStepVersions()
    if (record !== null) return record
    const legacySentinelSet = await service.isMigrationComplete()
    if (!legacySentinelSet) return {}
    return Object.fromEntries(ALL_MIGRATION_STEPS.map(step => [step, 1]))
}

export const pendingStepsFromVersions = (
    completed: MigrationStepVersions,
): MigrationStepName[] => {
    const targets = getStepTargetVersions()
    return ALL_MIGRATION_STEPS.filter(
        step => (completed[step] ?? 0) < targets[step],
    )
}

export const getPendingSteps = async (
    service: MigrationService,
): Promise<MigrationStepName[]> =>
    pendingStepsFromVersions(await resolveCompletedStepVersions(service))

/** True when Pera 6 data is on the device and at least one import step is still owed. */
export const hasPendingLegacyImport = async (
    service: MigrationService,
): Promise<boolean> => {
    const [hasLegacyData, pendingSteps] = await Promise.all([
        service.hasLegacyData(),
        getPendingSteps(service),
    ])
    return hasLegacyData && pendingSteps.length > 0
}

/**
 * True when the device may hold a Pera 6 account this app does not: the wipe
 * refused its secrets, which can outlive the store, or the store is there and
 * the accounts step is owed, skipped rows or ran before those were counted.
 */
export const hasUnimportedLegacyAccounts = async (
    service: MigrationService,
): Promise<boolean> => {
    const [hasLegacyData, pendingSteps] = await Promise.all([
        service.hasLegacyData(),
        getPendingSteps(service),
    ])
    const { skippedLegacyAccountRows, legacyWipeBlock } =
        useMigrationGateStore.getState()
    return (
        legacyWipeBlock !== null ||
        (hasLegacyData &&
            (pendingSteps.includes('accounts') ||
                skippedLegacyAccountRows !== 0))
    )
}
