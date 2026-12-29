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
    isFailed,
    logger,
    migrationId,
    reportMigrationOutcome,
    toError,
    type MigrationAccountCounts,
    type MigrationCounts,
    type MigrationOutcomeResult,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    LegacyStoreReadError,
    type LegacyMigrationData,
    type LegacySkippedRows,
    type MigrationService,
    type MigrationStepName,
    type MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { extrasStepChanges, extrasStepSkips } from './extrasStepChanges'
import {
    runExtrasMigration,
    type ExtrasMigrationResult,
    type ExtrasMigrationStepName,
} from './runExtrasMigration'
import { isRetryableRead } from './retryableRead'
import { runMigrationLoop } from './runMigrationLoop'
import { scrubLegacyPayloadSecrets } from './scrubLegacyPayload'
import { useMigrationGateStore } from '../store'
import {
    getPendingSteps,
    getStepTargetVersions,
    pendingStepsFromVersions,
    resolveCompletedStepVersions,
} from './stepVersions'
import type { MigrationResult, MigrationRunOptions } from './types'
import { skippedAccountRowCount } from './wipeMigratedLegacyData'

export type MigrationRunIncompleteReason =
    | 'no-legacy-data'
    | 'has-legacy-data-threw'
    | 'get-legacy-data-threw'
    | 'accounts-failed'
    | 'accounts-threw'
    | 'extras-failed'
    | 'extras-threw'
    | 'mark-complete-threw'

export type MigrationRunResult = {
    completed: boolean
    incompleteReason: Nullable<MigrationRunIncompleteReason>
    accounts: Nullable<MigrationResult>
    extras: Nullable<ExtrasMigrationResult>
    error: Nullable<Error>
}

/**
 * The recorded, target and pending versions, for a developer reading a debug
 * log. A storage read failing here must never turn an already-decided outcome
 * into a rejection.
 */
const logStepVersions = async (migration: MigrationService): Promise<void> => {
    try {
        const completed = await resolveCompletedStepVersions(migration)
        const pending = await getPendingSteps(migration)
        logger.debug('[Migration] step versions', {
            completed,
            targets: getStepTargetVersions(),
            pending,
        })
    } catch (err) {
        // allow-swallow: only logs the step versions
        logger.error('[Migration] failed to log step versions', {
            error: toError(err),
        })
    }
}

const NO_SKIPPED_ROWS: LegacySkippedRows = {
    contacts: 0,
    passkeys: 0,
    walletConnectV1: 0,
}

const reportImportStep = (
    step: MigrationStepName,
    result: MigrationOutcomeResult,
    counts?: Partial<MigrationCounts>,
    accounts?: MigrationAccountCounts,
): void => {
    try {
        reportMigrationOutcome({
            mechanism: 'legacy-import',
            migrationId: migrationId(
                `legacy-import/${step}/v${getStepTargetVersions()[step]}`,
            ),
            operation: 'run',
            counts,
            accounts,
            ...result,
        })
    } catch {
        // allow-swallow: reporting never changes how the migration ends
    }
}

const reportImportSteps = (
    steps: readonly MigrationStepName[],
    result: MigrationOutcomeResult,
): void => {
    for (const step of steps) reportImportStep(step, result)
}

/** Steps that left something behind for an account whose import failed, so they run again once it imports. */
const stepsWaitingOnAccounts = (
    hasAccountFailures: boolean,
    extras: ExtrasMigrationResult,
): ReadonlySet<ExtrasMigrationStepName> => {
    const waiting = new Set<ExtrasMigrationStepName>()
    if (hasAccountFailures) waiting.add('passkeys')
    if (extras.walletConnect.waiting !== undefined) waiting.add('walletConnect')
    return waiting
}

// Mirrors `recordSucceededSteps`: a step reports `applied` or `nothing-to-do` only when its marker advances.
const extrasStepOutcome = (
    step: ExtrasMigrationStepName,
    changed: number,
    waitingSteps: ReadonlySet<ExtrasMigrationStepName>,
): MigrationOutcomeResult => {
    if (waitingSteps.has(step))
        return { outcome: 'skipped', reason: 'waiting-on-step' }
    if (changed > 0) return { outcome: 'applied' }
    return { outcome: 'skipped', reason: 'nothing-to-do' }
}

const reportExtrasResult = (
    steps: readonly ExtrasMigrationStepName[],
    extras: ExtrasMigrationResult,
    waitingSteps: ReadonlySet<ExtrasMigrationStepName>,
    skippedRows: LegacySkippedRows,
): void => {
    const failures = new Map(
        extras.failed.map(failure => [failure.step, failure]),
    )
    const unrecoverable = new Map(
        extras.unrecoverable?.map(({ step, reason }) => [step, reason]),
    )
    const changes = extrasStepChanges(extras)
    const skips = extrasStepSkips(extras, skippedRows)
    for (const step of steps) {
        const failure = failures.get(step)
        if (failure !== undefined) {
            // An unread source is a fault the next launch can clear, as for the accounts step.
            reportImportStep(
                step,
                failure.unread === undefined
                    ? { outcome: 'failed', reason: 'threw' }
                    : { outcome: 'deferred', reason: failure.unread },
            )
            continue
        }
        const lostReason = unrecoverable.get(step)
        if (lostReason !== undefined) {
            reportImportStep(step, { outcome: 'deferred', reason: lostReason })
            continue
        }
        const changed = changes[step]
        const skipped = skips[step]
        reportImportStep(
            step,
            extrasStepOutcome(step, changed, waitingSteps),
            skipped ? { changed, skipped } : { changed },
        )
    }
}

const reportAccountsLoopResult = (
    seen: number,
    skippedRows: number,
    result: MigrationResult,
): void => {
    const counts = {
        seen,
        changed: result.imported,
        downgraded: result.downgraded,
        failed: result.failed.length,
        skipped: result.skipped + skippedRows,
    }
    const unreadReason = result.failed.flatMap(f =>
        f.cause.kind === 'unread' ? [f.cause.reason] : [],
    )[0]
    if (result.failed.some(f => f.cause.kind === 'threw')) {
        reportImportStep(
            'accounts',
            { outcome: 'failed', reason: 'threw' },
            counts,
            result.importedByKind,
        )
    } else if (unreadReason !== undefined) {
        reportImportStep(
            'accounts',
            { outcome: 'deferred', reason: unreadReason },
            counts,
            result.importedByKind,
        )
    } else if (result.imported > 0) {
        reportImportStep(
            'accounts',
            { outcome: 'applied' },
            counts,
            result.importedByKind,
        )
    } else {
        reportImportStep(
            'accounts',
            { outcome: 'skipped', reason: 'nothing-to-do' },
            counts,
        )
    }
}

// Pera 6 Android keeps account names, order and backed-up marks in this file, apart from the accounts.
const ACCOUNT_NAMES_DB = 'pera_database'

const MAX_ACCOUNT_NAMES_DEFERRALS = 2

/**
 * Names, order and backed-up marks are applied only as an account is imported,
 * so a failed read that may work later defers the import. The count is capped
 * because a file that never reads must not keep the accounts out.
 */
const requireAccountNamesRead = (data: LegacyMigrationData): void => {
    const read = data.reads?.android?.databases.find(
        database => database.dbName === ACCOUNT_NAMES_DB,
    )?.schemaVersion
    if (read === undefined || !isFailed(read)) return
    const { accountNamesDeferrals, recordAccountNamesDeferral } =
        useMigrationGateStore.getState()
    if (
        !isRetryableRead(read.reason) ||
        accountNamesDeferrals >= MAX_ACCOUNT_NAMES_DEFERRALS
    ) {
        logger.error(
            '[Migration] Pera 6 account names could not be read; importing without them',
            { reason: read.reason, deferrals: accountNamesDeferrals },
        )
        return
    }
    scrubLegacyPayloadSecrets(data)
    recordAccountNamesDeferral()
    throw new LegacyStoreReadError(read.reason)
}

export const runMigration = async (
    migration: MigrationService,
    options: MigrationRunOptions,
): Promise<MigrationRunResult> => {
    let hasData: boolean
    try {
        hasData = await migration.hasLegacyData()
    } catch (err) {
        const error = toError(err)
        logger.error('[Migration] hasLegacyData threw', { error })
        reportImportStep('accounts', { outcome: 'deferred', reason: 'unknown' })
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'has-legacy-data-threw',
            accounts: null,
            extras: null,
            error,
        }
    }
    if (!hasData) {
        // No legacy install exists on this device at all — there is nothing
        // pending or completed to report, so skip the diagnostic rather than
        // logging a noisy "everything is pending" line for every fresh install.
        // oxlint-disable-next-line pera/migration-runners-report -- no legacy data: no Pera 6 data on this device
        return {
            completed: false,
            incompleteReason: 'no-legacy-data',
            accounts: null,
            extras: null,
            error: null,
        }
    }

    let resolved: MigrationStepVersions
    try {
        resolved = {
            ...(await resolveCompletedStepVersions(migration)),
            // A step that finished without its data is owed from the version it held before.
            ...useMigrationGateStore.getState().stepsWithoutData,
        }
    } catch (err) {
        reportImportStep('accounts', { outcome: 'deferred', reason: 'unknown' })
        throw err
    }
    const pending = pendingStepsFromVersions(resolved)
    if (pending.length === 0) {
        await logStepVersions(migration)
        // oxlint-disable-next-line pera/migration-runners-report -- marker set: every step's marker is set
        return {
            completed: true,
            incompleteReason: null,
            accounts: null,
            extras: null,
            error: null,
        }
    }
    let data: LegacyMigrationData
    try {
        data = await migration.getLegacyData()
        if (pending.includes('accounts')) requireAccountNamesRead(data)
    } catch (err) {
        const error = toError(err)
        logger.error(
            '[Migration] getLegacyData threw; sentinel not set, will retry next launch',
            { error },
        )
        reportImportSteps(pending, {
            outcome: 'deferred',
            reason:
                err instanceof LegacyStoreReadError ? err.reason : 'unknown',
        })
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'get-legacy-data-threw',
            accounts: null,
            extras: null,
            error,
        }
    }

    try {
        return await runMigrationWithLegacyData(
            migration,
            options,
            data,
            pending,
            resolved,
        )
    } finally {
        scrubLegacyPayloadSecrets(data)
    }
}

const recordSkippedAccountRows = (
    data: LegacyMigrationData,
    count: number,
    accountsPending: boolean,
): void => {
    const { skippedLegacyAccountRows, setSkippedLegacyAccountRows } =
        useMigrationGateStore.getState()
    // A pre-6 copy that can't be read adds nothing to the count, so the count proves nothing.
    const preSixxAccounts = data.reads?.android?.preSixxAccounts
    if (preSixxAccounts && isFailed(preSixxAccounts)) return
    // Rows that read again are still not imported unless the accounts step runs.
    if (accountsPending || count > (skippedLegacyAccountRows ?? -1)) {
        setSkippedLegacyAccountRows(count)
    }
}

const runMigrationWithLegacyData = async (
    migration: MigrationService,
    options: MigrationRunOptions,
    data: LegacyMigrationData,
    pending: MigrationStepName[],
    resolved: MigrationStepVersions,
): Promise<MigrationRunResult> => {
    // A step whose recorded version is >= 1 has run before on this wallet.
    const hasRun = (step: MigrationStepName) => (resolved[step] ?? 0) >= 1
    // The accounts loop must then skip re-applying the legacy account order.
    const isRerun = hasRun('accounts')
    const { walletConnectSessionKeys, ...accountOptions } = options
    const accountsPending = pending.includes('accounts')
    // Sound by construction: ExtrasMigrationStepName is defined as
    // Exclude<MigrationStepName, 'accounts'>.
    const pendingExtras = pending.filter(
        (step): step is ExtrasMigrationStepName => step !== 'accounts',
    )

    let accountResult: MigrationResult = {
        imported: 0,
        skipped: 0,
        failed: [],
        downgraded: 0,
        importedByKind: {},
        results: {},
    }
    const skippedAccounts = skippedAccountRowCount(data)
    const seen =
        data.accounts.length + data.undecodableAccounts.length + skippedAccounts
    recordSkippedAccountRows(data, skippedAccounts, accountsPending)
    if (accountsPending) {
        try {
            accountResult = await runMigrationLoop({
                accounts: data.accounts,
                undecodableAccounts: data.undecodableAccounts,
                hdSeeds: data.hdSeeds,
                isRerun,
                ...accountOptions,
            })
        } catch (err) {
            const error = toError(err)
            logger.error(
                '[Migration] runMigrationLoop threw; sentinel not set, will retry next launch',
                { error },
            )
            reportImportStep(
                'accounts',
                { outcome: 'failed', reason: 'threw' },
                { seen },
            )
            reportImportSteps(pendingExtras, {
                outcome: 'skipped',
                reason: 'waiting-on-step',
            })
            await logStepVersions(migration)
            return {
                completed: false,
                incompleteReason: 'accounts-threw',
                accounts: null,
                extras: null,
                error,
            }
        }
        useMigrationGateStore
            .getState()
            .setLegacyImportResults(accountResult.results)
        // Before the extras run, so an extras failure never changes this event.
        reportAccountsLoopResult(seen, skippedAccounts, accountResult)
    }

    let extrasResult: ExtrasMigrationResult
    try {
        extrasResult = await runExtrasMigration(data, {
            chainId: options.chainId,
            steps: pendingExtras,
            rerunSteps: pendingExtras.filter(hasRun),
            walletConnectSessionKeys,
            readDeferrals: useMigrationGateStore.getState().extrasReadDeferrals,
            walletConnectSessions: {
                failedAddresses: accountResult.failed.map(f => f.address),
                onlyClientIds: hasRun('walletConnect')
                    ? null
                    : useMigrationGateStore.getState()
                          .waitingWalletConnectSessions,
            },
        })
    } catch (err) {
        // allow-swallow: returned below as `extras-threw`; the sentinel stays unset and the import runs again
        const error = toError(err)
        logger.error(
            '[Migration] runExtrasMigration threw; sentinel not set, will retry next launch',
            { error },
        )
        reportImportSteps(pendingExtras, { outcome: 'failed', reason: 'threw' })
        await recordSucceededSteps(migration, {
            accountsSucceeded:
                accountsPending && accountResult.failed.length === 0,
            waitingSteps: new Set(),
            extras: null,
            pendingExtras,
        })
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'extras-threw',
            accounts: accountResult,
            extras: null,
            error,
        }
    }

    for (const { step, unread } of extrasResult.failed) {
        if (unread !== undefined)
            useMigrationGateStore.getState().recordExtrasReadDeferral(step)
    }
    const withoutData = (extrasResult.unrecoverable ?? []).map(u => u.step)
    // Before the markers move: a crash in between must leave the step owed, never done without its data.
    for (const step of withoutData) {
        useMigrationGateStore
            .getState()
            .recordStepWithoutData(step, resolved[step] ?? 0)
    }
    const waitingSteps = stepsWaitingOnAccounts(
        accountResult.failed.length > 0,
        extrasResult,
    )
    reportExtrasResult(
        pendingExtras,
        extrasResult,
        waitingSteps,
        data.reads?.skippedRows ?? NO_SKIPPED_ROWS,
    )
    if (
        pendingExtras.includes('walletConnect') &&
        !extrasResult.failed.some(f => f.step === 'walletConnect') &&
        !withoutData.includes('walletConnect')
    ) {
        useMigrationGateStore
            .getState()
            .setWaitingWalletConnectSessions(
                extrasResult.walletConnect.waiting ?? [],
            )
    }
    const recorded = await recordSucceededSteps(migration, {
        accountsSucceeded: accountsPending && accountResult.failed.length === 0,
        waitingSteps,
        extras: extrasResult,
        pendingExtras,
    })
    useMigrationGateStore
        .getState()
        .clearStepsWithoutData(
            recorded.filter(step => !withoutData.some(s => s === step)),
        )

    if (accountResult.failed.length > 0) {
        logger.error(
            '[Migration] account failures; sentinel not set, will retry next launch',
            {
                failed: accountResult.failed,
                imported: accountResult.imported,
                skipped: accountResult.skipped,
            },
        )
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'accounts-failed',
            accounts: accountResult,
            extras: extrasResult,
            error: null,
        }
    }

    if (extrasResult.failed.length > 0) {
        logger.error(
            '[Migration] extras failures; sentinel not set, will retry next launch',
            { failed: extrasResult.failed },
        )
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'extras-failed',
            accounts: accountResult,
            extras: extrasResult,
            error: null,
        }
    }

    const sourcePlatform =
        getProvider().deviceInfo.getDevicePlatform() === 'ios'
            ? 'ios'
            : 'android'
    try {
        await migration.markMigrationComplete(sourcePlatform)
    } catch (err) {
        // allow-swallow: returned below as `mark-complete-threw`; the sentinel stays unset and the import runs again
        const error = toError(err)
        logger.error(
            '[Migration] markMigrationComplete threw; sentinel not set, will retry next launch',
            { error },
        )
        await logStepVersions(migration)
        return {
            completed: false,
            incompleteReason: 'mark-complete-threw',
            accounts: accountResult,
            extras: extrasResult,
            error,
        }
    }

    logger.debug('[Migration] complete', {
        imported: accountResult.imported,
        skipped: accountResult.skipped,
        extras: extrasResult,
    })
    await logStepVersions(migration)
    return {
        completed: true,
        incompleteReason: null,
        accounts: accountResult,
        extras: extrasResult,
        error: null,
    }
}

const recordSucceededSteps = async (
    migration: MigrationService,
    args: {
        accountsSucceeded: boolean
        waitingSteps: ReadonlySet<ExtrasMigrationStepName>
        extras: Nullable<ExtrasMigrationResult>
        pendingExtras: ExtrasMigrationStepName[]
    },
): Promise<MigrationStepName[]> => {
    const succeeded: MigrationStepName[] = []
    if (args.accountsSucceeded) succeeded.push('accounts')
    if (args.extras) {
        const failedSteps = new Set(args.extras.failed.map(f => f.step))
        for (const step of args.pendingExtras) {
            if (args.waitingSteps.has(step)) continue
            if (!failedSteps.has(step)) succeeded.push(step)
        }
    }
    if (succeeded.length === 0) return []
    try {
        const current = await resolveCompletedStepVersions(migration)
        const targets = getStepTargetVersions()
        const next = { ...current }
        for (const step of succeeded) {
            next[step] = targets[step]
        }
        await migration.setCompletedStepVersions(next)
        return succeeded
    } catch (err) {
        // allow-swallow: unrecorded step versions make the steps run again next launch
        logger.error('[Migration] failed to record step versions', {
            error: toError(err),
        })
        return []
    }
}
