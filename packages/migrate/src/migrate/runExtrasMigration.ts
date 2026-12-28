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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    isFailed,
    logger,
    readFailed,
    toError,
    type Optional,
    type ReadFailureReason,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import type { WalletConnectV1SessionKeyStore } from '@perawallet/wallet-core-walletconnect'
import type {
    LegacyMigrationData,
    MigrationStepName,
} from '@perawallet/wallet-extension-platform'
import { migrateAuth, type AuthMigrationResult } from './migrateAuth'
import { migrateContacts, type ContactMigrationResult } from './migrateContacts'
import { migrateDeviceIdentifiers } from './migrateDevice'
import {
    migrateNotificationMutes,
    type NotificationsMigrationResult,
} from './migrateNotifications'
import {
    migratePasskeys,
    type PasskeysMigrationResult,
} from './migratePasskeys'
import { migratePreferences } from './migratePreferences'
import { migrateSwaps } from './migrateSwaps'
import {
    migrateWalletConnect,
    type WalletConnectMigrationOptions,
    type WalletConnectMigrationResult,
} from './migrateWalletConnect'
import { isRetryableRead } from './retryableRead'
import type { PreferenceWriteMode } from './writeMode'

export type ExtrasMigrationResult = {
    /** Pera 6 values written; 0 when the step failed or had nothing to write. */
    preferences: number
    swaps: number
    deviceIdentifiers: number
    contacts: ContactMigrationResult
    notifications: NotificationsMigrationResult
    auth: AuthMigrationResult
    walletConnect: WalletConnectMigrationResult
    passkeys: PasskeysMigrationResult
    failed: ExtrasMigrationStepFailure[]
    /** Steps finished without their data, because no retry can read it. */
    unrecoverable?: {
        step: ExtrasMigrationStepName
        reason: ReadFailureReason
    }[]
}

export type ExtrasMigrationStepFailure = {
    step: ExtrasMigrationStepName
    reason: string
    /** Set when the step's Pera 6 source could not be read, so the step never ran. */
    unread?: ReadFailureReason
}

// Defined as the complement of 'accounts' (rather than a hand-listed union)
// so a step added to MigrationStepName can never silently fall outside the
// pending-extras filter in runMigration.
export type ExtrasMigrationStepName = Exclude<MigrationStepName, 'accounts'>

export const EXTRAS_STEP_NAMES: ExtrasMigrationStepName[] = [
    'preferences',
    'swaps',
    'deviceIdentifiers',
    'contacts',
    'notifications',
    'auth',
    'walletConnect',
    'passkeys',
]

/**
 * Runs a contacts, passkeys or WalletConnect step waits for a read that may
 * work later, as for the account names: some of those faults never clear, and
 * a step that never finishes keeps the whole import pending.
 */
export const MAX_EXTRAS_READ_DEFERRALS = 2

export type ExtrasMigrationOptions = {
    chainId: ChainId
    /** Defaults to every extras step. */
    steps?: ExtrasMigrationStepName[]
    /** Steps that already ran once; preferences and swaps then only fill settings still at their defaults. */
    rerunSteps?: ExtrasMigrationStepName[]
    /** Defaults to the keystore, as the v1 handler and blob importer do. */
    walletConnectSessionKeys?: WalletConnectV1SessionKeyStore
    walletConnectSessions?: Pick<
        WalletConnectMigrationOptions,
        'failedAddresses' | 'onlyClientIds'
    >
    /** Earlier runs each step was put off for an unread source. */
    readDeferrals?: Partial<Record<ExtrasMigrationStepName, number>>
}

export const runExtrasMigration = async (
    data: LegacyMigrationData,
    options: ExtrasMigrationOptions,
): Promise<ExtrasMigrationResult> => {
    const enabled = new Set(options.steps ?? EXTRAS_STEP_NAMES)
    const rerun = new Set(options.rerunSteps ?? [])
    const writeMode = (step: ExtrasMigrationStepName): PreferenceWriteMode =>
        rerun.has(step) ? 'fillDefaults' : 'overwrite'
    const result: ExtrasMigrationResult = {
        preferences: 0,
        swaps: 0,
        deviceIdentifiers: 0,
        contacts: { imported: 0, skipped: 0 },
        notifications: { muted: 0 },
        auth: {
            pinMigrated: false,
            biometricMigrated: false,
            lockoutMigrated: false,
        },
        walletConnect: { imported: 0, skipped: 0 },
        passkeys: { imported: 0, skipped: 0, failed: 0 },
        failed: [],
    }

    if (enabled.has('preferences'))
        runStep(result, 'preferences', () => {
            result.preferences = migratePreferences(
                data.preferences,
                options.chainId,
                writeMode('preferences'),
            )
        })

    if (enabled.has('swaps'))
        runStep(result, 'swaps', () => {
            result.swaps = migrateSwaps(data.preferences, writeMode('swaps'))
        })

    if (enabled.has('deviceIdentifiers'))
        runStep(result, 'deviceIdentifiers', () => {
            result.deviceIdentifiers = migrateDeviceIdentifiers(
                data.deviceIdentifiers,
            )
        })

    if (
        enabled.has('contacts') &&
        !failStepIfSourceUnread(
            result,
            'contacts',
            data.reads?.contacts,
            options.readDeferrals?.contacts,
        )
    )
        runStep(result, 'contacts', () => {
            result.contacts = migrateContacts(
                data.contacts,
                rerun.has('contacts'),
            )
        })

    const mutesRead = data.reads?.android?.notificationFilters
    const areMutesLost =
        mutesRead !== undefined &&
        isFailed(mutesRead) &&
        !isRetryableRead(mutesRead.reason)
    if (enabled.has('notifications') && areMutesLost)
        logger.error('Pera 6 muted accounts can never be read', {
            reason: mutesRead.reason,
        })
    if (
        enabled.has('notifications') &&
        (areMutesLost ||
            !failStepIfSourceUnread(result, 'notifications', mutesRead))
    )
        runStep(result, 'notifications', () => {
            result.notifications = migrateNotificationMutes(
                data.notificationFilters,
            )
        })

    if (enabled.has('auth'))
        await runAsyncStep(result, 'auth', async () => {
            result.auth = await migrateAuth(
                data.auth,
                data.preferences,
                data.sourcePlatform,
            )
            if (result.auth.unread !== undefined)
                failStepIfSourceUnread(
                    result,
                    'auth',
                    readFailed(result.auth.unread),
                )
        })

    // data.walletConnectV2 is deliberately not migrated — the legacy payload
    // lacks the WC v2 keychain/session material and Pera RN has no WC v2
    // client. See LegacyWalletConnectV2Session.
    if (
        enabled.has('walletConnect') &&
        !failStepIfSourceUnread(
            result,
            'walletConnect',
            data.reads?.walletConnectV1,
            options.readDeferrals?.walletConnect,
        )
    )
        await runAsyncStep(result, 'walletConnect', async () => {
            result.walletConnect = await migrateWalletConnect(
                data.walletConnectV1,
                options.chainId,
                {
                    ...options.walletConnectSessions,
                    sessionKeys: options.walletConnectSessionKeys,
                },
            )
        })

    if (
        enabled.has('passkeys') &&
        !failStepIfSourceUnread(
            result,
            'passkeys',
            data.reads?.passkeys,
            options.readDeferrals?.passkeys,
        )
    )
        await runAsyncStep(result, 'passkeys', async () => {
            result.passkeys = await migratePasskeys(
                data.passkeys,
                options.chainId,
            )
            if (result.passkeys.failed > 0) {
                throw new Error(
                    `${result.passkeys.failed} passkeys could not be imported`,
                )
            }
        })

    return result
}

/**
 * A collection whose read failed arrives empty, which a step would record as
 * done. Fails the step instead, so it runs again next launch, unless no retry
 * can read it or `deferrals` earlier runs already waited: that would keep the
 * whole import pending for good.
 */
const failStepIfSourceUnread = (
    result: ExtrasMigrationResult,
    step: ExtrasMigrationStepName,
    read: Optional<ReadResult<number>>,
    deferrals?: number,
): boolean => {
    if (read === undefined || !isFailed(read)) return false
    if (
        !isRetryableRead(read.reason) ||
        (deferrals ?? 0) >= MAX_EXTRAS_READ_DEFERRALS
    ) {
        logger.error('Pera 6 source can never be read', {
            step,
            reason: read.reason,
        })
        result.unrecoverable = [
            ...(result.unrecoverable ?? []),
            { step, reason: read.reason },
        ]
        return true
    }
    captureFailure(
        result,
        step,
        new Error(`Pera 6 source could not be read: ${read.reason}`),
        read.reason,
    )
    return true
}

const runStep = (
    result: ExtrasMigrationResult,
    step: ExtrasMigrationStepName,
    fn: () => void,
): void => {
    try {
        fn()
    } catch (err) {
        // allow-swallow: `captureFailure` records the step as failed
        captureFailure(result, step, err)
    }
}

const runAsyncStep = async (
    result: ExtrasMigrationResult,
    step: ExtrasMigrationStepName,
    fn: () => Promise<void>,
): Promise<void> => {
    try {
        await fn()
    } catch (err) {
        // allow-swallow: `captureFailure` records the step as failed
        captureFailure(result, step, err)
    }
}

const captureFailure = (
    result: ExtrasMigrationResult,
    step: ExtrasMigrationStepName,
    err: unknown,
    unread?: ReadFailureReason,
): void => {
    const reason = toError(err).message
    logger.error('Legacy extras migration failed', { step, error: err })
    result.failed.push(
        unread === undefined ? { step, reason } : { step, reason, unread },
    )
}
