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

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import {
    logger,
    readAbsent,
    readFailed,
    readValue,
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
    type ReadFailureReason,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import {
    LegacyStoreReadError,
    type LegacyMigrationData,
    type MigrationService,
    type MigrationStepName,
    type MigrationStepVersions,
} from '@perawallet/wallet-extension-platform'
import { createLegacyReadReport } from '@perawallet/wallet-extension-platform/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useMigrationGateStore } from '../../store'

const emptyLegacyData = (): LegacyMigrationData =>
    ({
        auth: { pin: readAbsent() },
        accounts: [],
        hdSeeds: [],
        undecodableAccounts: [],
    }) as unknown as LegacyMigrationData

import { runMigration } from '../runMigration'
import { runMigrationLoop } from '../runMigrationLoop'
import { runExtrasMigration } from '../runExtrasMigration'
import {
    ALL_MIGRATION_STEPS,
    MIGRATION_STEP_TARGET_VERSIONS,
    getStepTargetVersions,
    hasUnimportedLegacyAccounts,
} from '../stepVersions'
import type { MigrationDeps, MigrationRunOptions } from '../types'

vi.mock('../runMigrationLoop', () => ({ runMigrationLoop: vi.fn() }))
vi.mock('../runExtrasMigration', () => ({ runExtrasMigration: vi.fn() }))
vi.mock('../migratePasskeys', () => ({}))

const mockedRunMigrationLoop = runMigrationLoop as ReturnType<typeof vi.fn>
const mockedRunExtrasMigration = runExtrasMigration as ReturnType<typeof vi.fn>

const buildMigrationService = (overrides: Partial<MigrationService> = {}) => {
    // In-memory store so getCompletedStepVersions reflects whatever
    // setCompletedStepVersions last wrote, like a real persisted store would —
    // needed for the step-version diagnostics to see post-write state.
    let storedStepVersions: MigrationStepVersions | null = null
    const service: MigrationService = {
        hasLegacyData: vi.fn().mockResolvedValue(true),
        getLegacyData: vi.fn().mockResolvedValue(emptyLegacyData()),
        isMigrationComplete: vi.fn().mockResolvedValue(false),
        markMigrationComplete: vi.fn().mockResolvedValue(undefined),
        clearMigrationComplete: vi.fn().mockResolvedValue(undefined),
        getMigrationPlans: vi.fn().mockResolvedValue([]),
        resetLegacyData: vi.fn().mockResolvedValue(undefined),
        wipeLegacyData: vi.fn().mockResolvedValue(undefined),
        wipeOrphanedLegacySecrets: vi.fn().mockResolvedValue(false),
        getCompletedStepVersions: vi
            .fn()
            .mockImplementation(async () => storedStepVersions),
        setCompletedStepVersions: vi
            .fn()
            .mockImplementation(async (versions: MigrationStepVersions) => {
                storedStepVersions = versions
            }),
        ...overrides,
    }
    return service
}

const buildDeps = (): MigrationRunOptions => ({
    chainId: 'algorand',
    importAccount: vi.fn() as unknown as MigrationDeps['importAccount'],
    createHdWalletAccount:
        vi.fn() as unknown as MigrationDeps['createHdWalletAccount'],
    createHDWalletKey: vi.fn() as unknown as MigrationDeps['createHDWalletKey'],
    hasSeedWithEntropy:
        vi.fn() as unknown as MigrationDeps['hasSeedWithEntropy'],
})

const successfulAccountResult = {
    imported: 1,
    skipped: 0,
    failed: [],
    downgraded: 0,
    importedByKind: { 'single-key': 1 },
    results: { ADDR: 'carried-over-with-key' },
}
const unreadFailure = (address: string, reason: ReadFailureReason) => ({
    address,
    name: 'x',
    reason: 'unread',
    cause: { kind: 'unread', reason },
})
const threwFailure = (address: string) => ({
    address,
    name: 'x',
    reason: 'threw',
    cause: { kind: 'threw' },
})
const successfulExtrasResult = {
    preferences: 3,
    swaps: 1,
    deviceIdentifiers: 2,
    contacts: { imported: 2, skipped: 0 },
    notifications: { muted: 1 },
    auth: {
        pinMigrated: true,
        biometricMigrated: false,
        lockoutMigrated: false,
    },
    walletConnect: { imported: 1, skipped: 0 },
    passkeys: { imported: 1, skipped: 0, failed: 0 },
    failed: [],
}

const emptyExtrasResult = {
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
    failed: [],
}

/** What `emptyExtrasResult` skipped, as the event carries it. */
const skippedBy = (step: string) =>
    ({
        contacts: { skipped: 2 },
        walletConnect: { skipped: 1 },
        passkeys: { skipped: 1 },
    })[step]

const EXTRAS_STEPS = ALL_MIGRATION_STEPS.filter(step => step !== 'accounts')

const allStepsAtTarget = () =>
    Object.fromEntries(
        ALL_MIGRATION_STEPS.map(step => [
            step,
            MIGRATION_STEP_TARGET_VERSIONS[step],
        ]),
    )

describe('runMigration', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
    })

    it('skips with incompleteReason "no-legacy-data" when hasLegacyData is false', async () => {
        const migration = buildMigrationService({
            hasLegacyData: vi.fn().mockResolvedValue(false),
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('no-legacy-data')
        expect(result.accounts).toBeNull()
        expect(result.extras).toBeNull()
        expect(migration.getLegacyData).not.toHaveBeenCalled()
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
        expect(mockedRunExtrasMigration).not.toHaveBeenCalled()
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('captures hasLegacyData throw without re-throwing', async () => {
        const migration = buildMigrationService({
            hasLegacyData: vi.fn().mockRejectedValue(new Error('boom')),
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('has-legacy-data-threw')
        expect(result.error?.message).toBe('boom')
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('captures getLegacyData throw and skips both phases', async () => {
        const migration = buildMigrationService({
            getLegacyData: vi.fn().mockRejectedValue(new Error('decode broke')),
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('get-legacy-data-threw')
        expect(result.error?.message).toBe('decode broke')
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
        expect(mockedRunExtrasMigration).not.toHaveBeenCalled()
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('still runs extras (for migrated accounts) but reports incomplete when an account fails', async () => {
        mockedRunMigrationLoop.mockResolvedValue({
            imported: 4,
            skipped: 0,
            failed: [unreadFailure('ADDR_FAIL', 'locked')],
            results: { ADDR_FAIL: 'failed' },
        })
        const migration = buildMigrationService()

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('accounts-failed')
        expect(result.accounts?.failed).toHaveLength(1)
        // Extras run so the accounts that DID migrate get their passkeys/dApp
        // sessions; account-bound steps guard themselves against the failed one.
        expect(result.extras).toEqual(successfulExtrasResult)
        expect(mockedRunMigrationLoop).toHaveBeenCalledTimes(1)
        expect(mockedRunExtrasMigration).toHaveBeenCalledTimes(1)
        // Sentinel withheld so the failed account is retried next launch.
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('returns extras-failed when extras step reports any failure', async () => {
        mockedRunExtrasMigration.mockResolvedValue({
            ...successfulExtrasResult,
            failed: [{ step: 'contacts', reason: 'store unavailable' }],
        })
        const migration = buildMigrationService()

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('extras-failed')
        expect(result.extras?.failed).toHaveLength(1)
        expect(mockedRunMigrationLoop).toHaveBeenCalledTimes(1)
        expect(mockedRunExtrasMigration).toHaveBeenCalledTimes(1)
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('captures runMigrationLoop throw without re-throwing', async () => {
        mockedRunMigrationLoop.mockRejectedValue(new Error('kms exploded'))
        const migration = buildMigrationService()

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('accounts-threw')
        expect(result.error?.message).toBe('kms exploded')
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('captures runExtrasMigration throw and keeps the accounts result', async () => {
        mockedRunExtrasMigration.mockRejectedValue(new Error('zustand broke'))
        const migration = buildMigrationService()

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('extras-threw')
        expect(result.error?.message).toBe('zustand broke')
        expect(result.accounts).toEqual(successfulAccountResult)
        expect(migration.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('sets the sentinel only when both phases succeed', async () => {
        const migration = buildMigrationService()
        const platformSpy = vi
            .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
            .mockReturnValue('ios')

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(true)
        expect(result.incompleteReason).toBeNull()
        expect(result.accounts).toEqual(successfulAccountResult)
        expect(result.extras).toEqual(successfulExtrasResult)
        expect(mockedRunMigrationLoop).toHaveBeenCalledTimes(1)
        expect(mockedRunExtrasMigration).toHaveBeenCalledTimes(1)
        expect(migration.markMigrationComplete).toHaveBeenCalledTimes(1)
        expect(migration.markMigrationComplete).toHaveBeenCalledWith('ios')

        platformSpy.mockRestore()
    })

    it.each(['android', 'web'] as const)(
        'records android as the source platform on %s',
        async platform => {
            const migration = buildMigrationService()
            const platformSpy = vi
                .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
                .mockReturnValue(platform)

            await runMigration(migration, buildDeps())

            expect(migration.markMigrationComplete).toHaveBeenCalledWith(
                'android',
            )
            platformSpy.mockRestore()
        },
    )

    it('passes accounts + hdSeeds + deps into runMigrationLoop', async () => {
        const data: LegacyMigrationData = emptyLegacyData()
        const migration = buildMigrationService({
            getLegacyData: vi.fn().mockResolvedValue(data),
        })
        const deps = buildDeps()

        await runMigration(migration, deps)

        expect(mockedRunMigrationLoop).toHaveBeenCalledWith({
            accounts: data.accounts,
            hdSeeds: data.hdSeeds,
            undecodableAccounts: data.undecodableAccounts,
            isRerun: false,
            chainId: 'algorand',
            importAccount: deps.importAccount,
            createHdWalletAccount: deps.createHdWalletAccount,
            createHDWalletKey: deps.createHDWalletKey,
            hasSeedWithEntropy: deps.hasSeedWithEntropy,
        })
    })

    it('passes isRerun: true to the loop when the recorded accounts version is >= 1', async () => {
        const migration = buildMigrationService({
            // accounts already at v1 (behind target v2) → a re-run; other steps
            // stay pending so the loop still runs.
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue({ accounts: 1 }),
        })

        await runMigration(migration, buildDeps())

        expect(mockedRunMigrationLoop).toHaveBeenCalledWith(
            expect.objectContaining({ isRerun: true }),
        )
    })

    it('captures markMigrationComplete throw without re-throwing', async () => {
        const migration = buildMigrationService({
            markMigrationComplete: vi
                .fn()
                .mockRejectedValue(new Error('disk full')),
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('mark-complete-threw')
        expect(result.error?.message).toBe('disk full')
    })
})

describe('step-version orchestration', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
    })

    it('short-circuits without reading legacy data when nothing is pending', async () => {
        const service = buildMigrationService({
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
        })
        const result = await runMigration(service, buildDeps())
        expect(result.completed).toBe(true)
        expect(service.getLegacyData).not.toHaveBeenCalled()
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
    })

    it('skips the account loop when only extras steps are pending', async () => {
        const service = buildMigrationService({
            getCompletedStepVersions: vi.fn().mockResolvedValue({
                ...allStepsAtTarget(),
                deviceIdentifiers: 0,
            }),
        })
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        const result = await runMigration(service, buildDeps())
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
        expect(mockedRunExtrasMigration).toHaveBeenCalledWith(
            expect.anything(),
            {
                chainId: 'algorand',
                steps: ['deviceIdentifiers'],
                rerunSteps: [],
                walletConnectSessionKeys: undefined,
                readDeferrals: expect.any(Object),
                walletConnectSessions: {
                    failedAddresses: [],
                    onlyClientIds: null,
                },
            },
        )
        expect(result.completed).toBe(true)
    })

    it('marks a pending extras step as a re-run when it ran once before', async () => {
        const service = buildMigrationService({
            getCompletedStepVersions: vi.fn().mockResolvedValue({
                ...allStepsAtTarget(),
                preferences: 1,
                swaps: 0,
            }),
        })
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)

        await runMigration(service, buildDeps())

        expect(mockedRunExtrasMigration).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                steps: ['preferences', 'swaps'],
                rerunSteps: ['preferences'],
            }),
        )
    })

    it('never reads the legacy payload on Android when only iOS-only bumps are behind', async () => {
        const platformSpy = vi
            .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
            .mockReturnValue('android')
        const service = buildMigrationService({
            getCompletedStepVersions: vi.fn().mockResolvedValue({
                ...allStepsAtTarget(),
                preferences: 1,
                swaps: 1,
            }),
        })

        const result = await runMigration(service, buildDeps())

        expect(result.completed).toBe(true)
        expect(service.getLegacyData).not.toHaveBeenCalled()
        platformSpy.mockRestore()
    })

    it('runs preferences and swaps on an Android first migration and records the version before the iOS-only bump', async () => {
        const platformSpy = vi
            .spyOn(getProvider().deviceInfo, 'getDevicePlatform')
            .mockReturnValue('android')
        const service = buildMigrationService({
            getCompletedStepVersions: vi.fn().mockResolvedValue({
                ...allStepsAtTarget(),
                preferences: 0,
                swaps: 0,
            }),
        })
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)

        await runMigration(service, buildDeps())

        expect(mockedRunExtrasMigration).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                steps: ['preferences', 'swaps'],
                rerunSteps: [],
            }),
        )
        expect(service.setCompletedStepVersions).toHaveBeenCalledWith(
            expect.objectContaining({ preferences: 1, swaps: 1 }),
        )
        platformSpy.mockRestore()
    })

    it('hands the WalletConnect session-key store to the extras step, not the account loop', async () => {
        const walletConnectSessionKeys = {
            commit: vi.fn(),
            has: vi.fn(),
            read: vi.fn(),
            remove: vi.fn(),
        }

        await runMigration(buildMigrationService(), {
            ...buildDeps(),
            walletConnectSessionKeys,
        })

        expect(mockedRunExtrasMigration).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ walletConnectSessionKeys }),
        )
        expect(mockedRunMigrationLoop).toHaveBeenCalledTimes(1)
        expect(mockedRunMigrationLoop.mock.calls[0][0]).not.toHaveProperty(
            'walletConnectSessionKeys',
        )
    })

    it('records versions for succeeded steps even when another step fails', async () => {
        const service = buildMigrationService()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue({
            ...successfulExtrasResult,
            failed: [{ step: 'passkeys', reason: 'boom' }],
        })
        const result = await runMigration(service, buildDeps())
        expect(result.completed).toBe(false)
        expect(service.setCompletedStepVersions).toHaveBeenCalledWith(
            expect.objectContaining({
                accounts: MIGRATION_STEP_TARGET_VERSIONS.accounts,
                deviceIdentifiers:
                    MIGRATION_STEP_TARGET_VERSIONS.deviceIdentifiers,
            }),
        )
        const written = (
            service.setCompletedStepVersions as ReturnType<typeof vi.fn>
        ).mock.calls[0][0]
        expect(written.passkeys).toBeUndefined()
        expect(service.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('leaves the accounts step pending when a read fault failed an account', async () => {
        const service = buildMigrationService()
        mockedRunMigrationLoop.mockResolvedValue({
            ...successfulAccountResult,
            failed: [unreadFailure('LOCKED', 'locked')],
            results: { LOCKED: 'failed' },
        })

        const result = await runMigration(service, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('accounts-failed')
        const written = (
            service.setCompletedStepVersions as ReturnType<typeof vi.fn>
        ).mock.calls[0][0]
        expect(written.accounts).toBeUndefined()
        expect(service.markMigrationComplete).not.toHaveBeenCalled()
    })

    it('does not record passkeys while the accounts step failed in the same run', async () => {
        const service = buildMigrationService()
        mockedRunMigrationLoop.mockResolvedValue({
            ...successfulAccountResult,
            failed: [unreadFailure('LOCKED', 'locked')],
            results: { LOCKED: 'failed' },
        })

        await runMigration(service, buildDeps())

        const written = (
            service.setCompletedStepVersions as ReturnType<typeof vi.fn>
        ).mock.calls[0][0]
        expect(written.passkeys).toBeUndefined()
        expect(written.contacts).toBe(MIGRATION_STEP_TARGET_VERSIONS.contacts)
    })

    it('records passkeys when the accounts step succeeded', async () => {
        const service = buildMigrationService()

        await runMigration(service, buildDeps())

        expect(service.setCompletedStepVersions).toHaveBeenCalledWith(
            expect.objectContaining({
                passkeys: MIGRATION_STEP_TARGET_VERSIONS.passkeys,
            }),
        )
    })

    it('leaves every step version unwritten when the Pera 6 store could not be read', async () => {
        const service = buildMigrationService({
            getLegacyData: vi
                .fn()
                .mockRejectedValue(new LegacyStoreReadError('unavailable')),
        })

        const result = await runMigration(service, buildDeps())

        expect(result.completed).toBe(false)
        expect(service.setCompletedStepVersions).not.toHaveBeenCalled()
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
    })

    describe('when the database of account names could not be read', () => {
        beforeEach(() => {
            useMigrationGateStore.getState().resetState()
        })

        const dataWithNamesRead = (reason: ReadFailureReason) => {
            const reads = createLegacyReadReport('android', readValue(1))
            return {
                ...emptyLegacyData(),
                accounts: [
                    {
                        address: 'A',
                        secretKey: readValue(new Uint8Array([1, 2])),
                    },
                ],
                reads: {
                    ...reads,
                    android: {
                        ...reads.android!,
                        databases: [
                            {
                                dbName: 'pera_database',
                                schemaVersion: readFailed(reason),
                            },
                        ],
                    },
                },
            } as unknown as LegacyMigrationData
        }

        it('imports nothing yet when the read may work next launch', async () => {
            const data = dataWithNamesRead('unavailable')
            const service = buildMigrationService({
                getLegacyData: vi.fn().mockResolvedValue(data),
            })

            const result = await runMigration(service, buildDeps())

            expect(result).toMatchObject({
                completed: false,
                incompleteReason: 'get-legacy-data-threw',
            })
            expect(service.setCompletedStepVersions).not.toHaveBeenCalled()
            expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
            expect(data.accounts[0].secretKey).toEqual(
                readValue(new Uint8Array([0, 0])),
            )
        })

        it('imports without the names once the read has failed on two earlier runs', async () => {
            const service = buildMigrationService({
                getLegacyData: vi
                    .fn()
                    .mockImplementation(async () =>
                        dataWithNamesRead('unavailable'),
                    ),
            })

            const deferred = [
                await runMigration(service, buildDeps()),
                await runMigration(service, buildDeps()),
            ]
            expect(deferred.map(result => result.incompleteReason)).toEqual([
                'get-legacy-data-threw',
                'get-legacy-data-threw',
            ])
            expect(mockedRunMigrationLoop).not.toHaveBeenCalled()

            const result = await runMigration(service, buildDeps())

            expect(result.completed).toBe(true)
            expect(
                mockedRunMigrationLoop.mock.calls[0][0].accounts,
            ).toHaveLength(1)
        })

        it.each([
            ['can never be read', 'corrupt', {}],
            [
                'may be read later but the accounts are in',
                'unavailable',
                { accounts: MIGRATION_STEP_TARGET_VERSIONS.accounts },
            ],
        ] as const)('imports when it %s', async (_label, reason, versions) => {
            const service = buildMigrationService({
                getLegacyData: vi
                    .fn()
                    .mockResolvedValue(dataWithNamesRead(reason)),
            })
            await service.setCompletedStepVersions(versions)

            const result = await runMigration(service, buildDeps())

            expect(result.completed).toBe(true)
        })
    })

    it('writes the sentinel only when every step reached its target', async () => {
        const service = buildMigrationService()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        const result = await runMigration(service, buildDeps())
        expect(result.completed).toBe(true)
        expect(service.setCompletedStepVersions).toHaveBeenCalled()
        expect(service.markMigrationComplete).toHaveBeenCalledOnce()
    })
})

describe('a step that finished without its data', () => {
    const gaveUp = (step: 'contacts' | 'walletConnect') => ({
        ...successfulExtrasResult,
        unrecoverable: [{ step, reason: 'unavailable' as const }],
    })
    const withoutData = () => useMigrationGateStore.getState().stepsWithoutData

    beforeEach(() => {
        vi.clearAllMocks()
        useMigrationGateStore.getState().resetState()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
    })

    afterEach(() => {
        useMigrationGateStore.getState().resetState()
    })

    it('is remembered, with the version it held, before its marker advances', async () => {
        mockedRunExtrasMigration.mockResolvedValue(gaveUp('contacts'))
        const seenAtMarkerWrite: unknown[] = []
        const migration = buildMigrationService()
        const write = vi.mocked(migration.setCompletedStepVersions)
        const store = write.getMockImplementation()
        write.mockImplementation(async versions => {
            seenAtMarkerWrite.push(withoutData())
            await store?.(versions)
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(true)
        expect(seenAtMarkerWrite).toEqual([{ contacts: 0 }])
        expect(withoutData()).toEqual({ contacts: 0 })
        expect((await migration.getCompletedStepVersions())?.contacts).toBe(
            MIGRATION_STEP_TARGET_VERSIONS.contacts,
        )
    })

    it('runs again as a first run once every marker is set, and is forgotten only after its marker is written', async () => {
        useMigrationGateStore.getState().recordStepWithoutData('contacts', 0)
        const seenAtMarkerWrite: unknown[] = []
        const migration = buildMigrationService({
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
            setCompletedStepVersions: vi.fn().mockImplementation(async () => {
                seenAtMarkerWrite.push(withoutData())
            }),
        })

        const result = await runMigration(migration, buildDeps())

        expect(result.completed).toBe(true)
        expect(mockedRunMigrationLoop).not.toHaveBeenCalled()
        expect(mockedRunExtrasMigration.mock.calls[0][1]).toMatchObject({
            steps: ['contacts'],
            rerunSteps: [],
        })
        expect(seenAtMarkerWrite).toEqual([{ contacts: 0 }])
        expect(withoutData()).toEqual({})
    })

    it('runs again in rerun mode when it had run at an earlier version', async () => {
        useMigrationGateStore.getState().recordStepWithoutData('contacts', 1)
        const migration = buildMigrationService({
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
        })

        await runMigration(migration, buildDeps())

        expect(mockedRunExtrasMigration.mock.calls[0][1]).toMatchObject({
            steps: ['contacts'],
            rerunSteps: ['contacts'],
        })
    })

    it('stays remembered while its source still cannot be read', async () => {
        useMigrationGateStore.getState().recordStepWithoutData('contacts', 0)
        mockedRunExtrasMigration.mockResolvedValue(gaveUp('contacts'))
        const migration = buildMigrationService({
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
        })

        await runMigration(migration, buildDeps())

        expect(withoutData()).toEqual({ contacts: 0 })
    })

    it('stays remembered when the run that got its data failed, or could not write its marker', async () => {
        useMigrationGateStore.getState().recordStepWithoutData('contacts', 0)
        mockedRunExtrasMigration.mockResolvedValue({
            ...successfulExtrasResult,
            failed: [{ step: 'contacts', reason: 'boom' }],
        })
        const versions = {
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
        }

        await runMigration(buildMigrationService(versions), buildDeps())
        expect(withoutData()).toEqual({ contacts: 0 })

        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        await runMigration(
            buildMigrationService({
                ...versions,
                setCompletedStepVersions: vi
                    .fn()
                    .mockRejectedValue(new Error('disk full')),
            }),
            buildDeps(),
        )
        expect(withoutData()).toEqual({ contacts: 0 })
    })

    it('leaves the WalletConnect sessions undecided, so its next run takes every session', async () => {
        mockedRunExtrasMigration.mockResolvedValue(gaveUp('walletConnect'))
        const migration = buildMigrationService()

        await runMigration(migration, buildDeps())
        expect(
            useMigrationGateStore.getState().waitingWalletConnectSessions,
        ).toBeNull()

        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        await runMigration(migration, buildDeps())

        expect(mockedRunExtrasMigration.mock.calls[1][1]).toMatchObject({
            steps: ['walletConnect'],
            rerunSteps: [],
            walletConnectSessions: { onlyClientIds: null },
        })
        expect(withoutData()).toEqual({})
    })

    it('changes nothing on a device where every step got its data', async () => {
        const migration = buildMigrationService()

        await runMigration(migration, buildDeps())
        const again = await runMigration(migration, buildDeps())

        expect(withoutData()).toEqual({})
        expect(again.completed).toBe(true)
        expect(migration.getLegacyData).toHaveBeenCalledOnce()
    })
})

describe('WalletConnect sessions of an account that failed', () => {
    const failedRun = {
        ...successfulAccountResult,
        failed: [unreadFailure('ADDR_FAIL', 'locked')],
        results: { ADDR_FAIL: 'failed' },
    }

    beforeEach(() => {
        vi.clearAllMocks()
        useMigrationGateStore.getState().resetState()
        mockedRunMigrationLoop.mockResolvedValue(failedRun)
        mockedRunExtrasMigration.mockResolvedValue({
            ...successfulExtrasResult,
            walletConnect: { imported: 1, skipped: 1, waiting: ['client-2'] },
        })
    })

    const walletConnectVersionOf = async (migration: MigrationService) =>
        (await migration.getCompletedStepVersions())?.walletConnect

    it('are the only ones the retry takes, and the step finishes once they are in', async () => {
        const migration = buildMigrationService()

        await runMigration(migration, buildDeps())

        expect(mockedRunExtrasMigration.mock.calls[0][1]).toMatchObject({
            walletConnectSessions: {
                failedAddresses: ['ADDR_FAIL'],
                onlyClientIds: null,
            },
        })
        expect(await walletConnectVersionOf(migration)).toBeUndefined()

        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        const retried = await runMigration(migration, buildDeps())

        expect(mockedRunExtrasMigration.mock.calls[1][1]).toMatchObject({
            walletConnectSessions: {
                failedAddresses: [],
                onlyClientIds: ['client-2'],
            },
        })
        expect(await walletConnectVersionOf(migration)).toBe(1)
        expect(retried.completed).toBe(true)
    })

    it('do not hold the step back when no session waits for the account', async () => {
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        const migration = buildMigrationService()

        await runMigration(migration, buildDeps())

        expect(await walletConnectVersionOf(migration)).toBe(1)
    })

    it('stay undecided when the step failed, so the retry takes every session', async () => {
        mockedRunExtrasMigration.mockResolvedValue({
            ...successfulExtrasResult,
            failed: [{ step: 'walletConnect', reason: 'store unavailable' }],
        })

        await runMigration(buildMigrationService(), buildDeps())

        expect(
            useMigrationGateStore.getState().waitingWalletConnectSessions,
        ).toBeNull()
    })
})

describe('legacy import results', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useMigrationGateStore.getState().resetState()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
    })

    it('persists the loop results to the gate store before the extras run', async () => {
        mockedRunExtrasMigration.mockImplementation(async () => {
            expect(
                useMigrationGateStore.getState().legacyImportResults,
            ).toEqual({
                ADDR: 'carried-over-with-key',
            })
            return successfulExtrasResult
        })

        await runMigration(buildMigrationService(), buildDeps())

        expect(mockedRunExtrasMigration).toHaveBeenCalled()
    })

    it('replaces the previous run record', async () => {
        useMigrationGateStore
            .getState()
            .setLegacyImportResults({ OLD: 'failed' })

        await runMigration(buildMigrationService(), buildDeps())

        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({
            ADDR: 'carried-over-with-key',
        })
    })

    it('persists nothing when the loop throws', async () => {
        useMigrationGateStore
            .getState()
            .setLegacyImportResults({ OLD: 'failed' })
        mockedRunMigrationLoop.mockRejectedValue(new Error('kms exploded'))

        await runMigration(buildMigrationService(), buildDeps())

        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({
            OLD: 'failed',
        })
    })

    it('persists nothing when the accounts step is not pending', async () => {
        useMigrationGateStore
            .getState()
            .setLegacyImportResults({ OLD: 'failed' })
        const service = buildMigrationService({
            getCompletedStepVersions: vi.fn().mockResolvedValue({
                ...allStepsAtTarget(),
                deviceIdentifiers: 0,
            }),
        })

        await runMigration(service, buildDeps())

        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({
            OLD: 'failed',
        })
    })

    it('carries no name, secret or address in the reported event or the persisted record', async () => {
        const sink = vi.fn<(event: MigrationOutcomeEvent) => void>()
        setMigrationOutcomeSink(vi.fn())
        setMigrationOutcomeSink(sink)
        mockedRunMigrationLoop.mockResolvedValue({
            ...successfulAccountResult,
            failed: [
                {
                    ...unreadFailure('SECRETADDR', 'locked'),
                    name: 'Savings Wallet',
                },
            ],
            results: { SECRETADDR: 'failed' },
        })

        await runMigration(buildMigrationService(), buildDeps())
        setMigrationOutcomeSink(null)

        const events = JSON.stringify(sink.mock.calls)
        expect(events).not.toContain('Savings Wallet')
        expect(events).not.toContain('SECRETADDR')
        const persisted = useMigrationGateStore.getState().legacyImportResults
        expect(Object.values(persisted)).toEqual(['failed'])
        expect(JSON.stringify(persisted)).not.toContain('Savings Wallet')
    })
})

describe('step-version health logging', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
    })

    it('logs step versions on completion and on failure', async () => {
        const debugSpy = vi.spyOn(logger, 'debug')
        const service = buildMigrationService()
        mockedRunMigrationLoop.mockResolvedValue(successfulAccountResult)
        mockedRunExtrasMigration.mockResolvedValue(successfulExtrasResult)
        await runMigration(service, buildDeps())
        expect(debugSpy).toHaveBeenCalledWith(
            '[Migration] step versions',
            expect.objectContaining({ pending: [] }),
        )
    })

    it('logs step versions on the short-circuit path when nothing is pending', async () => {
        const debugSpy = vi.spyOn(logger, 'debug')
        const service = buildMigrationService({
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(allStepsAtTarget()),
        })
        await runMigration(service, buildDeps())
        expect(debugSpy).toHaveBeenCalledWith(
            '[Migration] step versions',
            expect.objectContaining({
                completed: allStepsAtTarget(),
                targets: MIGRATION_STEP_TARGET_VERSIONS,
                pending: [],
            }),
        )
    })

    it('logs step versions with the failed step still pending on an accounts failure', async () => {
        const debugSpy = vi.spyOn(logger, 'debug')
        mockedRunMigrationLoop.mockResolvedValue({
            imported: 4,
            skipped: 0,
            failed: [unreadFailure('ADDR_FAIL', 'locked')],
            results: { ADDR_FAIL: 'failed' },
        })
        const service = buildMigrationService()
        await runMigration(service, buildDeps())
        // The stateful mock starts empty; the accounts step never records a
        // version because the loop reports a failure, so it stays pending — the
        // assertion only needs to confirm the failed step is among them.
        expect(debugSpy).toHaveBeenCalledWith(
            '[Migration] step versions',
            expect.objectContaining({
                pending: expect.arrayContaining(['accounts']),
            }),
        )
    })

    it('logs step versions even when hasLegacyData throws', async () => {
        const debugSpy = vi.spyOn(logger, 'debug')
        const service = buildMigrationService({
            hasLegacyData: vi.fn().mockRejectedValue(new Error('boom')),
        })
        await runMigration(service, buildDeps())
        expect(debugSpy).toHaveBeenCalledWith(
            '[Migration] step versions',
            expect.any(Object),
        )
    })

    it('does not log step versions when there is no legacy data', async () => {
        const debugSpy = vi.spyOn(logger, 'debug')
        const service = buildMigrationService({
            hasLegacyData: vi.fn().mockResolvedValue(false),
        })
        await runMigration(service, buildDeps())
        expect(debugSpy).not.toHaveBeenCalledWith(
            '[Migration] step versions',
            expect.any(Object),
        )
    })

    it('never fails the run when diagnostics logging itself throws', async () => {
        // hasLegacyData throws before the main flow ever reads step versions,
        // so the only caller of getCompletedStepVersions in this run is the
        // logStepVersions diagnostics helper — isolating its own try/catch.
        const service = buildMigrationService({
            hasLegacyData: vi.fn().mockRejectedValue(new Error('boom')),
            getCompletedStepVersions: vi
                .fn()
                .mockRejectedValue(new Error('storage unavailable')),
        })

        const result = await runMigration(service, buildDeps())

        expect(result.completed).toBe(false)
        expect(result.incompleteReason).toBe('has-legacy-data-threw')
        expect(result.error?.message).toBe('boom')
    })

    describe('import step outcome events', () => {
        const sink = vi.fn<(event: MigrationOutcomeEvent) => void>()
        const accountsId = `legacy-import/accounts/v${MIGRATION_STEP_TARGET_VERSIONS.accounts}`
        const stepId = (step: MigrationStepName) =>
            `legacy-import/${step}/v${getStepTargetVersions()[step]}`
        const reportedImports = () =>
            sink.mock.calls
                .map(([event]) => event)
                .filter(event => event.mechanism === 'legacy-import')
        const accountsEvents = () =>
            reportedImports().filter(event => event.migrationId === accountsId)
        const extrasEvents = () =>
            reportedImports().filter(event => event.migrationId !== accountsId)

        beforeEach(() => {
            // Events earlier tests reported while unbound would flush into this sink.
            setMigrationOutcomeSink(vi.fn())
            sink.mockReset()
            setMigrationOutcomeSink(sink)
            useMigrationGateStore.getState().resetState()
        })

        afterEach(() => {
            setMigrationOutcomeSink(null)
        })

        it('defers with reason unknown when getLegacyData throws', async () => {
            const migration = buildMigrationService({
                getLegacyData: vi.fn().mockRejectedValue(new Error('broke')),
            })

            await runMigration(migration, buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'unknown',
                },
            ])
        })

        it('defers with the read failure reason when the Pera 6 store could not be read', async () => {
            const migration = buildMigrationService({
                getLegacyData: vi
                    .fn()
                    .mockRejectedValue(new LegacyStoreReadError('locked')),
            })

            const result = await runMigration(migration, buildDeps())

            expect(result.incompleteReason).toBe('get-legacy-data-threw')
            expect(reportedImports()).toEqual(
                ALL_MIGRATION_STEPS.map(step => ({
                    mechanism: 'legacy-import',
                    migrationId: stepId(step),
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'locked',
                })),
            )
        })

        it('fails with the seen count when the loop throws', async () => {
            mockedRunMigrationLoop.mockRejectedValue(new Error('kms exploded'))
            const data = emptyLegacyData()
            data.accounts = [
                { secretKey: readAbsent() },
                { secretKey: readAbsent() },
            ] as LegacyMigrationData['accounts']
            data.undecodableAccounts = [
                {},
            ] as LegacyMigrationData['undecodableAccounts']
            const migration = buildMigrationService({
                getLegacyData: vi.fn().mockResolvedValue(data),
            })

            await runMigration(migration, buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'threw',
                    counts: { seen: 3 },
                },
            ])
        })

        it('skips every pending extras step as waiting-on-step when the loop throws', async () => {
            mockedRunMigrationLoop.mockRejectedValue(new Error('kms exploded'))

            await runMigration(buildMigrationService(), buildDeps())

            expect(extrasEvents()).toEqual(
                EXTRAS_STEPS.map(step => ({
                    mechanism: 'legacy-import',
                    migrationId: stepId(step),
                    operation: 'run',
                    outcome: 'skipped',
                    reason: 'waiting-on-step',
                })),
            )
        })

        it('fails with full counts when an account failed to import', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 2,
                skipped: 0,
                failed: [threwFailure('A')],
                downgraded: 1,
                importedByKind: { hd: 1, watch: 1 },
                results: { A: 'failed' },
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'threw',
                    counts: {
                        seen: 0,
                        changed: 2,
                        downgraded: 1,
                        failed: 1,
                        skipped: 0,
                    },
                    accounts: { hd: 1, watch: 1 },
                },
            ])
        })

        it('defers with the first unread reason when accounts failed only on reads', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 1,
                skipped: 0,
                failed: [
                    unreadFailure('A', 'locked'),
                    unreadFailure('B', 'corrupt'),
                ],
                downgraded: 0,
                importedByKind: { hd: 1 },
                results: { A: 'failed', B: 'failed' },
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'locked',
                    counts: {
                        seen: 0,
                        changed: 1,
                        downgraded: 0,
                        failed: 2,
                        skipped: 0,
                    },
                    accounts: { hd: 1 },
                },
            ])
        })

        it('fails when any account threw, even alongside unread ones', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 0,
                skipped: 0,
                failed: [unreadFailure('A', 'locked'), threwFailure('B')],
                downgraded: 0,
                importedByKind: {},
                results: { A: 'failed', B: 'failed' },
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(reportedImports()[0]).toMatchObject({
                outcome: 'failed',
                reason: 'threw',
            })
        })

        it('applies with full counts and the custody breakdown', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 3,
                skipped: 1,
                failed: [],
                downgraded: 1,
                importedByKind: { 'single-key': 2, watch: 1 },
                results: {},
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'applied',
                    counts: {
                        seen: 0,
                        changed: 3,
                        downgraded: 1,
                        failed: 0,
                        skipped: 1,
                    },
                    accounts: { 'single-key': 2, watch: 1 },
                },
            ])
        })

        it('skips with nothing-to-do when every account already exists', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 0,
                skipped: 2,
                failed: [],
                downgraded: 0,
                importedByKind: {},
                results: {},
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(accountsEvents()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: accountsId,
                    operation: 'run',
                    outcome: 'skipped',
                    reason: 'nothing-to-do',
                    counts: {
                        seen: 0,
                        changed: 0,
                        downgraded: 0,
                        failed: 0,
                        skipped: 2,
                    },
                },
            ])
        })

        it('reports the accounts step before the extras run, so an extras failure leaves it unchanged', async () => {
            mockedRunExtrasMigration.mockImplementation(() => {
                expect(accountsEvents()).toHaveLength(1)
                expect(extrasEvents()).toHaveLength(0)
                throw new Error('zustand broke')
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(accountsEvents()).toHaveLength(1)
            expect(accountsEvents()[0]?.outcome).toBe('applied')
        })

        it('reports every pending extras step as failed when the extras run throws', async () => {
            mockedRunExtrasMigration.mockRejectedValue(new Error('zustand'))

            await runMigration(buildMigrationService(), buildDeps())

            expect(extrasEvents()).toEqual(
                EXTRAS_STEPS.map(step => ({
                    mechanism: 'legacy-import',
                    migrationId: stepId(step),
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'threw',
                })),
            )
        })

        it('skips each extras step that imported nothing as nothing-to-do, as the accounts step does', async () => {
            mockedRunExtrasMigration.mockResolvedValue(emptyExtrasResult)

            await runMigration(buildMigrationService(), buildDeps())

            expect(extrasEvents()).toEqual(
                EXTRAS_STEPS.map(step => ({
                    mechanism: 'legacy-import',
                    migrationId: stepId(step),
                    operation: 'run',
                    outcome: 'skipped',
                    reason: 'nothing-to-do',
                    counts: { changed: 0, ...skippedBy(step) },
                })),
            )
        })

        it('counts the rows the native reader could not use', async () => {
            mockedRunExtrasMigration.mockResolvedValue(emptyExtrasResult)
            const reads = createLegacyReadReport('android', readValue(0))
            const data: LegacyMigrationData = {
                ...emptyLegacyData(),
                reads: {
                    ...reads,
                    skippedRows: {
                        contacts: 3,
                        passkeys: 4,
                        walletConnectV1: 5,
                    },
                    android: {
                        ...reads.android!,
                        skippedAccountRows: {
                            addressDatabase: 1,
                            hdSeeds: 2,
                            preSixxBlob: 3,
                        },
                    },
                },
            }
            mockedRunMigrationLoop.mockResolvedValue({
                ...successfulAccountResult,
                imported: 0,
            })

            await runMigration(
                buildMigrationService({
                    getLegacyData: vi.fn().mockResolvedValue(data),
                }),
                buildDeps(),
            )

            expect(accountsEvents()[0]).toMatchObject({
                outcome: 'skipped',
                counts: { seen: 6, changed: 0, skipped: 6 },
            })
            const skippedOf = (step: MigrationStepName) =>
                extrasEvents().find(event => event.migrationId === stepId(step))
                    ?.counts?.skipped
            expect(skippedOf('contacts')).toBe(5)
            expect(skippedOf('walletConnect')).toBe(6)
            expect(skippedOf('passkeys')).toBe(5)
        })

        describe('skipped account rows', () => {
            beforeEach(() => useMigrationGateStore.getState().resetState())

            const dataSkipping = (
                hdSeeds: number,
                preSixxAccounts: ReadResult<number> = readValue(0),
            ): LegacyMigrationData => {
                const reads = createLegacyReadReport('android', readValue(0))
                return {
                    ...emptyLegacyData(),
                    reads: {
                        ...reads,
                        android: {
                            ...reads.android!,
                            preSixxAccounts,
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds,
                                preSixxBlob: 0,
                            },
                        },
                    },
                }
            }
            const serviceFor = (
                data: LegacyMigrationData,
                completed: MigrationStepVersions = {},
            ) =>
                buildMigrationService({
                    getLegacyData: vi.fn().mockResolvedValue(data),
                    getCompletedStepVersions: vi
                        .fn()
                        .mockResolvedValue(completed),
                })
            const owesContacts = () => ({ ...allStepsAtTarget(), contacts: 1 })
            const stored = () =>
                useMigrationGateStore.getState().skippedLegacyAccountRows

            it('are recorded before the accounts step finishes', async () => {
                const recordedAtMarker: unknown[] = []
                const service = serviceFor(dataSkipping(2))
                vi.mocked(service.setCompletedStepVersions).mockImplementation(
                    async () => {
                        recordedAtMarker.push(stored())
                    },
                )

                await runMigration(service, buildDeps())

                expect(recordedAtMarker[0]).toBe(2)
            })

            it.each([2, 0])(
                'are counted (%i) for a user whose accounts finished before the count existed',
                async count => {
                    const service = serviceFor(
                        dataSkipping(count),
                        owesContacts(),
                    )
                    await expect(
                        hasUnimportedLegacyAccounts(service),
                    ).resolves.toBe(true)

                    await runMigration(service, buildDeps())

                    expect(stored()).toBe(count)
                    vi.mocked(
                        service.getCompletedStepVersions,
                    ).mockResolvedValue(allStepsAtTarget())
                    await expect(
                        hasUnimportedLegacyAccounts(service),
                    ).resolves.toBe(count > 0)
                },
            )

            it('are not lowered by a run that imports no accounts', async () => {
                useMigrationGateStore.getState().setSkippedLegacyAccountRows(2)

                await runMigration(
                    serviceFor(dataSkipping(0), owesContacts()),
                    buildDeps(),
                )

                expect(stored()).toBe(2)
            })

            it('stay uncounted while the pre-6 copy can not be read', async () => {
                await runMigration(
                    serviceFor(dataSkipping(0, readFailed('locked'))),
                    buildDeps(),
                )

                expect(stored()).toBeNull()
            })
        })

        it.each([
            ['preferences', { preferences: 2 }, 2],
            ['swaps', { swaps: 1 }, 1],
            ['deviceIdentifiers', { deviceIdentifiers: 1 }, 1],
            ['contacts', { contacts: { imported: 3, skipped: 0 } }, 3],
            ['notifications', { notifications: { muted: 2 } }, 2],
            [
                'auth',
                {
                    auth: {
                        pinMigrated: true,
                        biometricMigrated: true,
                        lockoutMigrated: false,
                    },
                },
                2,
            ],
            [
                'walletConnect',
                { walletConnect: { imported: 1, skipped: 0 } },
                1,
            ],
            [
                'passkeys',
                { passkeys: { imported: 2, skipped: 0, failed: 0 } },
                2,
            ],
        ] as const)(
            'applies the %s step only when it carried something over',
            async (step, changes, changed) => {
                mockedRunExtrasMigration.mockResolvedValue({
                    ...emptyExtrasResult,
                    ...changes,
                })

                await runMigration(buildMigrationService(), buildDeps())

                expect(
                    extrasEvents().map(event => [
                        event.migrationId,
                        event.outcome,
                        event.counts,
                    ]),
                ).toEqual(
                    EXTRAS_STEPS.map(s =>
                        s === step
                            ? [stepId(s), 'applied', { changed }]
                            : [
                                  stepId(s),
                                  'skipped',
                                  { changed: 0, ...skippedBy(s) },
                              ],
                    ),
                )
            },
        )

        it('skips the passkeys step as waiting-on-step while accounts failed, since its marker stays unset', async () => {
            mockedRunMigrationLoop.mockResolvedValue({
                imported: 0,
                skipped: 0,
                failed: [unreadFailure('A', 'locked')],
                downgraded: 0,
                importedByKind: {},
                results: { A: 'failed' },
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(
                extrasEvents().find(
                    event => event.migrationId === stepId('passkeys'),
                ),
            ).toMatchObject({
                outcome: 'skipped',
                reason: 'waiting-on-step',
                counts: { changed: 1 },
            })
        })

        it('reports a failed extras step as failed and the others as applied', async () => {
            mockedRunExtrasMigration.mockResolvedValue({
                ...successfulExtrasResult,
                failed: [{ step: 'swaps', reason: 'store unavailable' }],
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(
                extrasEvents().map(event => [event.migrationId, event.outcome]),
            ).toEqual(
                EXTRAS_STEPS.map(step => [
                    stepId(step),
                    step === 'swaps' ? 'failed' : 'applied',
                ]),
            )
        })

        it('defers an extras step whose Pera 6 source could not be read, with the read reason', async () => {
            mockedRunExtrasMigration.mockResolvedValue({
                ...successfulExtrasResult,
                failed: [
                    {
                        step: 'contacts',
                        reason: 'Pera 6 source could not be read: locked',
                        unread: 'locked',
                    },
                ],
            })

            await runMigration(buildMigrationService(), buildDeps())

            expect(
                extrasEvents().find(
                    event => event.migrationId === stepId('contacts'),
                ),
            ).toMatchObject({ outcome: 'deferred', reason: 'locked' })
        })

        it('counts each run an extras step waited for its read and hands the count to the next', async () => {
            useMigrationGateStore.getState().resetState()
            mockedRunExtrasMigration.mockResolvedValue({
                ...successfulExtrasResult,
                failed: [
                    {
                        step: 'contacts',
                        reason: 'Pera 6 source could not be read: unknown',
                        unread: 'unknown',
                    },
                    { step: 'swaps', reason: 'boom' },
                ],
            })

            await runMigration(buildMigrationService(), buildDeps())
            await runMigration(buildMigrationService(), buildDeps())

            expect(
                useMigrationGateStore.getState().extrasReadDeferrals,
            ).toEqual({ contacts: 2 })
            expect(
                mockedRunExtrasMigration.mock.calls.map(
                    ([, options]) => options.readDeferrals,
                ),
            ).toEqual([{}, { contacts: 1 }])
        })

        it('finishes the import and reports a source that can never be read', async () => {
            mockedRunExtrasMigration.mockResolvedValue({
                ...successfulExtrasResult,
                unrecoverable: [{ step: 'walletConnect', reason: 'corrupt' }],
            })
            const migration = buildMigrationService()

            const result = await runMigration(migration, buildDeps())

            expect(result.completed).toBe(true)
            expect(migration.setCompletedStepVersions).toHaveBeenCalledWith(
                expect.objectContaining({ walletConnect: expect.any(Number) }),
            )
            expect(
                extrasEvents().find(
                    event => event.migrationId === stepId('walletConnect'),
                ),
            ).toMatchObject({ outcome: 'deferred', reason: 'corrupt' })
        })

        it('reports a deferral when hasLegacyData throws', async () => {
            const migration = buildMigrationService({
                hasLegacyData: vi.fn().mockRejectedValue(new Error('boom')),
            })

            await runMigration(migration, buildDeps())

            expect(reportedImports()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: expect.any(String),
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'unknown',
                },
            ])
        })

        it('reports a deferral and rethrows when the completed versions cannot be read', async () => {
            const migration = buildMigrationService({
                getCompletedStepVersions: vi
                    .fn()
                    .mockRejectedValue(new Error('boom')),
            })

            await expect(runMigration(migration, buildDeps())).rejects.toThrow(
                'boom',
            )

            expect(reportedImports()).toHaveLength(1)
            expect(reportedImports()[0]).toMatchObject({
                outcome: 'deferred',
                reason: 'unknown',
            })
        })

        it('reports nothing when there is no legacy data', async () => {
            const migration = buildMigrationService({
                hasLegacyData: vi.fn().mockResolvedValue(false),
            })

            await runMigration(migration, buildDeps())

            expect(reportedImports()).toEqual([])
        })

        it('reports only the pending extras steps, as applied, and no accounts event', async () => {
            const migration = buildMigrationService({
                getCompletedStepVersions: vi.fn().mockResolvedValue({
                    ...allStepsAtTarget(),
                    deviceIdentifiers: 0,
                }),
            })

            await runMigration(migration, buildDeps())

            expect(reportedImports()).toEqual([
                {
                    mechanism: 'legacy-import',
                    migrationId: stepId('deviceIdentifiers'),
                    operation: 'run',
                    outcome: 'applied',
                    counts: { changed: 2 },
                },
            ])
        })

        it('reports nothing when every step is at its target', async () => {
            const migration = buildMigrationService({
                getCompletedStepVersions: vi
                    .fn()
                    .mockResolvedValue(allStepsAtTarget()),
            })

            await runMigration(migration, buildDeps())

            expect(reportedImports()).toEqual([])
        })
    })
})
