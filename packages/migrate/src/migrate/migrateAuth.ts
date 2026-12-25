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
    BIOMETRIC_BLOB_KEY_ID,
    BIOMETRIC_TOKEN_HASH_METADATA_KEY,
    createPinRecord,
    encodeBiometricBlob,
    PIN_RECORD_KEY_ID,
    serializePinRecord,
    useSecurityStore,
} from '@perawallet/wallet-core-security'
import { commitSecret, withSecret } from '@perawallet/wallet-core-kms'
import {
    isFailed,
    logger,
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import {
    getProvider,
    isReplacementKeystore,
} from '@perawallet/wallet-extension-provider'
import type {
    LegacyAuth,
    LegacyMigrationSourcePlatform,
    LegacyPreferences,
} from '@perawallet/wallet-extension-platform'

export type AuthMigrationResult = {
    pinMigrated: boolean
    biometricMigrated: boolean
    lockoutMigrated: boolean
    /** Set when the PIN could not be read for a reason that can clear, so the step must run again. */
    unread?: ReadFailureReason
}

// Any other failed read stays failed, so retrying it would leave the import pending for good.
const RETRYABLE_REASONS: readonly ReadFailureReason[] = [
    'locked',
    'unavailable',
    'unknown',
]

export const migrateAuth = async (
    auth: LegacyAuth,
    preferences: LegacyPreferences,
    sourcePlatform: LegacyMigrationSourcePlatform,
): Promise<AuthMigrationResult> => {
    const result: AuthMigrationResult = {
        pinMigrated: false,
        biometricMigrated: false,
        lockoutMigrated: false,
    }

    const { pin } = auth
    const security = useSecurityStore.getState()
    // iOS sends null only for a flag it could not read; Android also for one never set.
    const isBiometricFlagUnread =
        preferences.biometricEnabled === null && sourcePlatform === 'ios'

    // Raised below by an earlier failed read; this read decides again.
    if (security.legacyPinImport === 'owed')
        security.setBiometricsDisabledReason(null)

    if (
        pin.status === 'absent' ||
        (pin.status === 'read' && pin.value.length === 0)
    ) {
        // There a new PIN is owed for the one locked with the lost key.
        if (!isReplacementKeystore()) security.settleLegacyPinImport()
        return result
    }

    try {
        if (security.legacyPinImport === 'settled') return result
        const hasExistingPin = await withSecret(PIN_RECORD_KEY_ID, () => true)
        if (hasExistingPin) {
            security.settleLegacyPinImport()
            return result
        }

        // Before anything below can fail, so the app never opens without a PIN unnoticed.
        security.oweLegacyPinImport()

        if (isFailed(pin)) {
            logger.error('[Migration] Pera 6 PIN could not be read', {
                reason: pin.reason,
            })
            if (preferences.biometricEnabled === true || isBiometricFlagUnread)
                security.setBiometricsDisabledReason('rebind-required')
            return RETRYABLE_REASONS.includes(pin.reason)
                ? { ...result, unread: pin.reason }
                : result
        }

        const pinBytes = pin.value
        const pinString = new TextDecoder().decode(pinBytes)
        const record = await createPinRecord(pinString)

        if (preferences.lockAttemptCount !== null) {
            record.failedAttempts = preferences.lockAttemptCount
            result.lockoutMigrated = true
        }
        if (
            preferences.lockPenaltyRemainingMs !== null &&
            preferences.lockPenaltyRemainingMs > 0
        ) {
            record.lockoutEndTime =
                Date.now() + preferences.lockPenaltyRemainingMs
            result.lockoutMigrated = true
        }

        await commitSecret({
            id: PIN_RECORD_KEY_ID,
            bytes: serializePinRecord(record),
        })
        result.pinMigrated = true
        security.settleLegacyPinImport()

        if (preferences.biometricEnabled === true) {
            // No user is present to complete a ceremony, and arming needs none.
            // A key that turns out unusable is dropped by the next reconcile or,
            // after repeated failed unwraps, by the unlock path, and the user is
            // asked to opt in again.
            const armed = await getProvider().biometrics.armBiometricBinding()
            if (armed) {
                await commitSecret({
                    id: BIOMETRIC_BLOB_KEY_ID,
                    bytes: encodeBiometricBlob(armed.blob),
                    metadata: {
                        [BIOMETRIC_TOKEN_HASH_METADATA_KEY]: armed.tokenHash,
                    },
                })
                result.biometricMigrated = true
            }
        } else if (isBiometricFlagUnread) {
            security.setBiometricsDisabledReason('rebind-required')
        }
    } finally {
        if (pin.status === 'read') pin.value.fill(0)
    }

    return result
}
