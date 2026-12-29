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

import { afterEach, describe, it, expect, vi } from 'vitest'
import { createStubMigrationService } from '@perawallet/wallet-extension-platform/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    ALL_MIGRATION_STEPS,
    MIGRATION_STEP_TARGET_VERSIONS,
    getPendingSteps,
    getStepTargetVersions,
    hasPendingLegacyImport,
    hasUnimportedLegacyAccounts,
    resolveCompletedStepVersions,
} from '../stepVersions'
import { useMigrationGateStore } from '../../store'

describe('stepVersions', () => {
    it('treats a fresh install (no sentinel, no record) as all steps pending', async () => {
        const service = createStubMigrationService({ hasData: true })
        await expect(getPendingSteps(service)).resolves.toEqual(
            ALL_MIGRATION_STEPS,
        )
    })

    it('synthesizes version 1 for every step when only the legacy sentinel exists', async () => {
        const service = createStubMigrationService({ hasData: true })
        await service.markMigrationComplete('ios')
        const resolved = await resolveCompletedStepVersions(service)
        for (const step of ALL_MIGRATION_STEPS) {
            expect(resolved[step]).toBe(1)
        }
        // A legacy sentinel user is synthesized at version 1 for every step, so
        // only the steps with a target above 1 are left pending.
        await expect(getPendingSteps(service)).resolves.toEqual([
            'accounts',
            'preferences',
            'swaps',
            'deviceIdentifiers',
            'contacts',
            'passkeys',
        ])
    })

    it('reports only steps whose recorded version is behind the target', async () => {
        const service = createStubMigrationService({ hasData: true })
        const allAtTarget = Object.fromEntries(
            ALL_MIGRATION_STEPS.map(step => [
                step,
                MIGRATION_STEP_TARGET_VERSIONS[step],
            ]),
        )
        await service.setCompletedStepVersions({
            ...allAtTarget,
            deviceIdentifiers: 0,
        })
        await expect(getPendingSteps(service)).resolves.toEqual([
            'deviceIdentifiers',
        ])
    })

    it('prefers the explicit record over the legacy sentinel', async () => {
        const service = createStubMigrationService({ hasData: true })
        await service.markMigrationComplete('android')
        await service.setCompletedStepVersions({ accounts: 1 })
        const resolved = await resolveCompletedStepVersions(service)
        expect(resolved).toEqual({ accounts: 1 })
    })
})

describe('iOS-only target bumps', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('matches the table on iOS without handing out the table itself', () => {
        const targets = getStepTargetVersions()

        expect(targets).toEqual(MIGRATION_STEP_TARGET_VERSIONS)
        expect(targets).not.toBe(MIGRATION_STEP_TARGET_VERSIONS)
    })

    it('keeps preferences and swaps at the version before the bump on Android', () => {
        vi.spyOn(getProvider().deviceInfo, 'getDevicePlatform').mockReturnValue(
            'android',
        )

        expect(getStepTargetVersions()).toEqual({
            ...MIGRATION_STEP_TARGET_VERSIONS,
            preferences: 1,
            swaps: 1,
        })
    })

    it.each([
        ['ios', ['preferences', 'swaps']],
        ['android', []],
    ] as const)(
        'on %s, a wallet that migrated before the bump has %j left to run',
        async (platform, pending) => {
            vi.spyOn(
                getProvider().deviceInfo,
                'getDevicePlatform',
            ).mockReturnValue(platform)
            const service = createStubMigrationService({ hasData: true })
            await service.setCompletedStepVersions({
                ...MIGRATION_STEP_TARGET_VERSIONS,
                preferences: 1,
                swaps: 1,
            })

            await expect(getPendingSteps(service)).resolves.toEqual(pending)
        },
    )
})

describe('hasPendingLegacyImport', () => {
    const allAtTarget = () =>
        Object.fromEntries(
            ALL_MIGRATION_STEPS.map(step => [
                step,
                getStepTargetVersions()[step],
            ]),
        )

    it.each([
        ['legacy data and a pending step', true, false, true],
        ['legacy data and every step at target', true, true, false],
        ['no legacy data and a pending step', false, false, false],
        ['no legacy data and every step at target', false, true, false],
    ])('with %s', async (_name, hasData, isAtTarget, expected) => {
        const service = createStubMigrationService({ hasData })
        if (isAtTarget) await service.setCompletedStepVersions(allAtTarget())

        await expect(hasPendingLegacyImport(service)).resolves.toBe(expected)
    })

    it('rejects when the legacy data read throws', async () => {
        const service = createStubMigrationService({ hasData: true })
        vi.spyOn(service, 'hasLegacyData').mockRejectedValue(new Error('boom'))

        await expect(hasPendingLegacyImport(service)).rejects.toThrow('boom')
    })
})

describe('hasUnimportedLegacyAccounts', () => {
    afterEach(() => useMigrationGateStore.getState().resetState())

    const finishedService = async (hasData: boolean) => {
        const service = createStubMigrationService({ hasData })
        await service.setCompletedStepVersions(MIGRATION_STEP_TARGET_VERSIONS)
        return service
    }

    it('is false once a run counted no skipped rows and the wipe refused nothing', async () => {
        useMigrationGateStore.getState().setSkippedLegacyAccountRows(0)

        await expect(
            hasUnimportedLegacyAccounts(await finishedService(true)),
        ).resolves.toBe(false)
    })

    it('counts a refused wipe even when only orphaned secrets are left', async () => {
        useMigrationGateStore.setState({
            skippedLegacyAccountRows: 0,
            legacyWipeBlock: { versions: {}, addresses: ['ADDR'] },
        })

        for (const hasData of [true, false]) {
            await expect(
                hasUnimportedLegacyAccounts(await finishedService(hasData)),
            ).resolves.toBe(true)
        }
    })

    it.each([
        ['skipped account rows', { skippedLegacyAccountRows: 1 }],
        ['rows no run has counted', { skippedLegacyAccountRows: null }],
    ])(
        'counts %s after every step finished, while the data is there',
        async (_name, state) => {
            useMigrationGateStore.setState(state)

            await expect(
                hasUnimportedLegacyAccounts(await finishedService(true)),
            ).resolves.toBe(true)
            await expect(
                hasUnimportedLegacyAccounts(await finishedService(false)),
            ).resolves.toBe(false)
        },
    )
})
