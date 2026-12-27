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
import { cleanup, renderHook, waitFor } from '@testing-library/react'

// The real driver carries the migration service the splash reads; see
// migration-inbox.spec.tsx.
vi.unmock('@perawallet/wallet-extension-platform')
vi.unmock('@perawallet/wallet-extension-platform-driver')

import {
    chainAccountOf,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { useContactsStore } from '@perawallet/wallet-core-contacts'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import {
    getStepTargetVersions,
    useMigrationGateStore,
    wipeMigratedLegacyData,
} from '@perawallet/wallet-core-migrate'
import {
    readAbsent,
    readFailed,
    readValue,
    setMigrationOutcomeSink,
} from '@perawallet/wallet-core-shared'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    createEmptyLegacyMigrationData,
    createLegacyReadReport,
} from '@perawallet/wallet-extension-platform/test-utils'
import {
    recordAnalyticsEvents,
    type AnalyticsRecorder,
} from '@test-utils/analytics-recorder'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { MigrationSplashScreen } from '@modules/migration'
import { useLegacyDataWipe } from '@modules/migration/shell'
import { bindMigrationOutcomeSink } from '../bootstrap/migration-outcome-sink'

import {
    installStubMigrationService,
    legacyAlgo25Account,
} from './__fixtures__/migration'
import { ALGO25_TEST_ADDRESS, HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

const migrateOneAlgo25Account = async (
    account = legacyAlgo25Account(ALGO25_TEST_ADDRESS),
) => {
    installStubMigrationService({
        hasData: true,
        data: {
            ...createEmptyLegacyMigrationData('ios'),
            accounts: [account],
            reads: createLegacyReadReport('ios', readValue(1)),
        },
    })
    renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')
    await waitFor(
        () =>
            expect(getProvider().migration.isMigrationComplete()).resolves.toBe(
                true,
            ),
        { timeout: SLOW_WAIT_TIMEOUT_MS },
    )
    cleanup()
}

const ACCOUNTS_STEP_ID = () =>
    `legacy-import/accounts/v${getStepTargetVersions().accounts}`

describe('Flow: Pera 6 migration → legacy store wiped once the migrated keys are held', () => {
    let analytics: AnalyticsRecorder
    let recordNonFatalError: ReturnType<typeof vi.spyOn>

    const outcomePayloads = () =>
        analytics.events(['migration_outcome']).map(event => event.payload)

    afterEach(() => {
        cleanup()
        useRemoteConfigStore.getState().resetState()
        setMigrationOutcomeSink(null)
        analytics.restore()
        recordNonFatalError.mockRestore()
    })

    beforeEach(() => {
        // Drains events an earlier test reported while unbound.
        setMigrationOutcomeSink(vi.fn())
        analytics = recordAnalyticsEvents()
        recordNonFatalError = vi.spyOn(
            getProvider().crashReporting,
            'recordNonFatalError',
        )
        bindMigrationOutcomeSink()
        resetTestKeystore()
        useRemoteConfigStore.getState().resetState()
        useRemoteConfigStore
            .getState()
            .setConfigOverride('pera_7_legacy_wipe', true)
        useAccountsStore.getState().setAccounts([])
        useMigrationGateStore.getState().resetState()
        // No lock guard is mounted here, and the wipe waits for an unlocked app.
        useSecurityStore.getState().setAppLockActive(false)
    })

    it('deletes the legacy store once the migrated key signs, and still reads as migrated', async () => {
        await migrateOneAlgo25Account()
        const migrated = useAccountsStore
            .getState()
            .accounts.find(
                account =>
                    chainAccountOf(account, 'algorand')?.address ===
                    ALGO25_TEST_ADDRESS,
            )
        expect(migrated?.custody.kind).not.toBe('watch')
        await expect(getProvider().migration.hasLegacyData()).resolves.toBe(
            true,
        )

        renderHook(() => useLegacyDataWipe({ isEnabled: true, delayMs: 0 }))

        await waitFor(() =>
            expect(getProvider().migration.hasLegacyData()).resolves.toBe(
                false,
            ),
        )
        await expect(
            getProvider().migration.isMigrationComplete(),
        ).resolves.toBe(true)
        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-import',
                migration_id: ACCOUNTS_STEP_ID(),
                outcome: 'applied',
                changed: 1,
                accounts_single_key: 1,
            }),
        )
        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-wipe',
                migration_id: 'legacy-wipe/store',
                outcome: 'applied',
            }),
        )
        expect(recordNonFatalError).not.toHaveBeenCalled()
    })

    it('keeps the legacy store while the migrated key is held only as watch', async () => {
        await migrateOneAlgo25Account()
        useAccountsStore.getState().setAccounts(
            useAccountsStore.getState().accounts.map(account => ({
                ...account,
                custody: { kind: 'watch' },
            })),
        )

        renderHook(() => useLegacyDataWipe({ isEnabled: true, delayMs: 0 }))

        await new Promise(resolve => setTimeout(resolve, 50))
        await expect(getProvider().migration.hasLegacyData()).resolves.toBe(
            true,
        )
        const groupingKey =
            'migration:legacy-wipe:legacy-wipe/store:run:refused:no-replacement'
        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-wipe',
                migration_id: 'legacy-wipe/store',
                outcome: 'refused',
                reason: 'no-replacement',
                refused: 1,
            }),
        )
        expect(recordNonFatalError).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'MigrationOutcomeError',
                message: groupingKey,
            }),
            groupingKey,
        )
    })

    it('reports a downgrade when a legacy account was rekeyed and held no key of its own', async () => {
        await migrateOneAlgo25Account(
            legacyAlgo25Account(ALGO25_TEST_ADDRESS, {
                secretKey: readAbsent(),
                authAddress: HD_TEST_ADDRESS,
            }),
        )

        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-import',
                migration_id: ACCOUNTS_STEP_ID(),
                outcome: 'applied',
                downgraded: 1,
                accounts_watch: 1,
            }),
        )
        expect(recordNonFatalError).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'MigrationOutcomeError',
                message: `migration:legacy-import:${ACCOUNTS_STEP_ID()}:run:applied:none`,
            }),
            `migration:legacy-import:${ACCOUNTS_STEP_ID()}:run:applied:none`,
        )
    })

    it('keeps the legacy store when the import finished without the contacts, until an import brings them in', async () => {
        const reads = createLegacyReadReport('ios', readValue(1))
        reads.contacts = readFailed('corrupt')
        const data = {
            ...createEmptyLegacyMigrationData('ios'),
            accounts: [legacyAlgo25Account(ALGO25_TEST_ADDRESS)],
            reads,
        }
        installStubMigrationService({ hasData: true, data })
        useContactsStore.setState({ contacts: [] })
        const migration = getProvider().migration
        const importOnce = async () => {
            renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')
            await waitFor(
                () =>
                    expect(
                        outcomePayloads().filter(
                            event =>
                                event?.migration_id ===
                                `legacy-import/contacts/v${getStepTargetVersions().contacts}`,
                        ),
                    ).toHaveLength(imports),
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            cleanup()
        }
        let imports = 1

        await importOnce()
        await expect(migration.isMigrationComplete()).resolves.toBe(true)

        reads.contacts = readValue(1)
        data.contacts = [
            { name: 'Ada', address: HD_TEST_ADDRESS, avatar: null },
        ]
        await expect(
            wipeMigratedLegacyData(migration, 'algorand'),
        ).resolves.toBe('steps-pending')
        await expect(migration.hasLegacyData()).resolves.toBe(true)

        imports = 2
        await importOnce()
        expect(
            useContactsStore.getState().contacts.map(contact => contact.name),
        ).toEqual(['Ada'])
        await expect(
            wipeMigratedLegacyData(migration, 'algorand'),
        ).resolves.toBe('wiped')
    })

    it('keeps the legacy store when a key could not be read, and says why', async () => {
        await migrateOneAlgo25Account()
        // The device was locked when the wipe read the Keychain, not when the import did.
        vi.spyOn(getProvider().migration, 'getLegacyData').mockResolvedValue({
            ...createEmptyLegacyMigrationData('ios'),
            accounts: [
                legacyAlgo25Account(ALGO25_TEST_ADDRESS, {
                    secretKey: readFailed('locked'),
                }),
            ],
            reads: createLegacyReadReport('ios', readValue(1)),
        })
        const wipeStore = vi.spyOn(getProvider().migration, 'wipeLegacyData')

        renderHook(() => useLegacyDataWipe({ isEnabled: true, delayMs: 0 }))

        await waitFor(() =>
            expect(outcomePayloads()).toContainEqual(
                expect.objectContaining({
                    mechanism: 'legacy-wipe',
                    migration_id: 'legacy-wipe/store',
                    outcome: 'refused',
                    reason: 'source-unread',
                }),
            ),
        )
        expect(wipeStore).not.toHaveBeenCalled()
        await expect(getProvider().migration.hasLegacyData()).resolves.toBe(
            true,
        )
    })

    it('keeps keys an uninstalled or restored Pera 6 left behind while nothing proves they were imported', async () => {
        installStubMigrationService({
            hasData: false,
            orphanedSecrets: readValue({
                accountKeys: [
                    {
                        address: ALGO25_TEST_ADDRESS,
                        secretKey:
                            legacyAlgo25Account(ALGO25_TEST_ADDRESS).secretKey,
                    },
                ],
                hdWallets: [],
            }),
        })
        const readOrphans = vi.spyOn(
            getProvider().migration,
            'getOrphanedLegacySecrets',
        )
        const wipeOrphans = vi.spyOn(
            getProvider().migration,
            'wipeOrphanedLegacySecrets',
        )

        renderHook(() => useLegacyDataWipe({ isEnabled: true, delayMs: 0 }))

        await waitFor(() => expect(readOrphans).toHaveBeenCalledOnce())
        await waitFor(() =>
            expect(outcomePayloads()).toContainEqual(
                expect.objectContaining({
                    mechanism: 'legacy-wipe',
                    migration_id: 'legacy-wipe/orphaned-secrets',
                    outcome: 'refused',
                    reason: 'no-replacement',
                }),
            ),
        )
        expect(wipeOrphans).not.toHaveBeenCalled()
        expect(useAccountsStore.getState().accounts).toEqual([])
    })

    it('keeps both the legacy store and orphaned keys while the flag is off', async () => {
        useRemoteConfigStore.getState().resetState()
        installStubMigrationService({
            hasData: false,
            orphanedSecrets: readValue({ accountKeys: [], hdWallets: [] }),
        })
        const wipeOrphans = vi.spyOn(
            getProvider().migration,
            'wipeOrphanedLegacySecrets',
        )
        const wipeStore = vi.spyOn(getProvider().migration, 'wipeLegacyData')

        await expect(
            wipeMigratedLegacyData(getProvider().migration, 'algorand'),
        ).resolves.toBe('disabled')

        expect(wipeOrphans).not.toHaveBeenCalled()
        expect(wipeStore).not.toHaveBeenCalled()
    })
})
