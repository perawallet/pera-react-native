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
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

// The real driver carries the migration service the splash reads; see
// migration-inbox.spec.tsx.
vi.unmock('@perawallet/wallet-extension-platform')
vi.unmock('@perawallet/wallet-extension-platform-driver')

import {
    chainAccountOf,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useMigrationGateStore } from '@perawallet/wallet-core-migrate'
import { hasSecret } from '@perawallet/wallet-core-kms'
import {
    PIN_RECORD_KEY_ID,
    useSecurityStore,
} from '@perawallet/wallet-core-security'
import {
    readFailed,
    readValue,
    setMigrationOutcomeSink,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { LegacyStoreReadError } from '@perawallet/wallet-extension-platform'
import { createEmptyLegacyMigrationData } from '@perawallet/wallet-extension-platform/test-utils'
import {
    recordAnalyticsEvents,
    type AnalyticsRecorder,
} from '@test-utils/analytics-recorder'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { MigrationSplashScreen } from '@modules/migration'
import { bindMigrationOutcomeSink } from '../bootstrap/migration-outcome-sink'

import {
    installStubMigrationService,
    legacyAlgo25Account,
    legacyHdAccount,
    legacyHdWallet,
} from './__fixtures__/migration'
import { ALGO25_TEST_ADDRESS, HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

const storedAccountAt = (address: string): WalletAccount | undefined =>
    useAccountsStore
        .getState()
        .accounts.find(
            account => chainAccountOf(account, 'algorand')?.address === address,
        )

// A fresh payload per run: the import zeroes the key bytes it was handed.
const installLegacyStore = (algo25Key: 'readable' | 'locked') => {
    installStubMigrationService({
        hasData: true,
        data: {
            ...createEmptyLegacyMigrationData('ios'),
            accounts: [
                legacyHdAccount(),
                legacyAlgo25Account(
                    ALGO25_TEST_ADDRESS,
                    algo25Key === 'locked'
                        ? { preferredOrder: 1, secretKey: readFailed('locked') }
                        : { preferredOrder: 1 },
                ),
            ],
            hdSeeds: [legacyHdWallet()],
        },
    })
}

const installLegacyStoreWithPin = (pin: ReadResult<Uint8Array>) => {
    installStubMigrationService({
        hasData: true,
        data: {
            ...createEmptyLegacyMigrationData('ios'),
            accounts: [legacyHdAccount()],
            hdSeeds: [legacyHdWallet()],
            auth: { pin },
        },
    })
}

describe('Flow: Pera 6 import → wallets that could not be imported', () => {
    let analytics: AnalyticsRecorder

    const outcomePayloads = () =>
        analytics.events(['migration_outcome']).map(event => event.payload)

    beforeEach(() => {
        // Drains events an earlier test reported while unbound.
        setMigrationOutcomeSink(vi.fn())
        analytics = recordAnalyticsEvents()
        bindMigrationOutcomeSink()
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useMigrationGateStore.getState().resetState()
        useSecurityStore.getState().resetState()
    })

    afterEach(() => {
        cleanup()
        setMigrationOutcomeSink(null)
        analytics.restore()
        vi.restoreAllMocks()
    })

    it('keeps the import pending on a key it could not read, lists the wallet, and signs once the key reads', async () => {
        installLegacyStore('locked')

        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await screen.findByTestId('migration_splash_failure', undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        expect(
            screen.getAllByTestId('migration_splash_failed_wallet'),
        ).toHaveLength(1)
        expect(
            screen.getByTestId('migration_splash_failed_wallet').textContent,
        ).toBe('Trading')
        expect(screen.getByTestId('migration_splash_kept')).toBeTruthy()

        expect(storedAccountAt(HD_TEST_ADDRESS)?.custody.kind).toBe('local')
        expect(storedAccountAt(ALGO25_TEST_ADDRESS)).toBeUndefined()
        await expect(
            getProvider().migration.isMigrationComplete(),
        ).resolves.toBe(false)
        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({
            [HD_TEST_ADDRESS]: 'carried-over-with-key',
            [ALGO25_TEST_ADDRESS]: 'failed',
        })
        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-import',
                outcome: 'deferred',
                reason: 'locked',
                changed: 1,
                failed: 1,
            }),
        )

        // The next launch: the same device versions, and Pera 6's key now reads.
        const recorded =
            await getProvider().migration.getCompletedStepVersions()
        cleanup()
        installLegacyStore('readable')
        await getProvider().migration.setCompletedStepVersions(recorded ?? {})

        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(storedAccountAt(ALGO25_TEST_ADDRESS)?.custody.kind).toBe('local')
        expect(useMigrationGateStore.getState().legacyImportResults).toEqual({
            [HD_TEST_ADDRESS]: 'skipped-existing-verified',
            [ALGO25_TEST_ADDRESS]: 'carried-over-with-key',
        })
    })

    it('keeps the import pending when the Pera 6 store could not be read, and completes on the next run', async () => {
        installLegacyStore('readable')
        vi.spyOn(
            getProvider().migration,
            'getLegacyData',
        ).mockRejectedValueOnce(new LegacyStoreReadError('unavailable'))

        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await screen.findByTestId('migration_splash_failure', undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        expect(
            screen.queryByTestId('migration_splash_failed_wallet'),
        ).toBeNull()
        expect(screen.getByTestId('migration_splash_kept')).toBeTruthy()
        await expect(
            getProvider().migration.isMigrationComplete(),
        ).resolves.toBe(false)
        await expect(
            getProvider().migration.getCompletedStepVersions(),
        ).resolves.toBeNull()
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(outcomePayloads()).toContainEqual(
            expect.objectContaining({
                mechanism: 'legacy-import',
                outcome: 'deferred',
                reason: 'unavailable',
            }),
        )

        cleanup()
        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(storedAccountAt(ALGO25_TEST_ADDRESS)?.custody.kind).toBe('local')
    })

    it('owes a locked PIN and imports it on the next launch', async () => {
        installLegacyStoreWithPin(readFailed('locked'))
        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')
        await screen.findByTestId('migration_splash_failure', undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        expect(useSecurityStore.getState().legacyPinImport).toBe('owed')
        const recorded =
            await getProvider().migration.getCompletedStepVersions()
        expect(recorded).not.toHaveProperty('auth')

        cleanup()
        installLegacyStoreWithPin(readValue(new TextEncoder().encode('123456')))
        await getProvider().migration.setCompletedStepVersions(recorded ?? {})
        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(true)
        expect(useSecurityStore.getState().legacyPinImport).toBe('settled')
    })

    it('completes the import on a corrupt PIN but still owes one', async () => {
        installLegacyStoreWithPin(readFailed('corrupt'))
        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(false)
        expect(useSecurityStore.getState().legacyPinImport).toBe('owed')
    })

    it('retries in place after a read failure and completes without leaving the screen', async () => {
        installLegacyStore('readable')
        vi.spyOn(
            getProvider().migration,
            'getLegacyData',
        ).mockRejectedValueOnce(new LegacyStoreReadError('unavailable'))

        renderWithNavigation(MigrationSplashScreen, 'MigrationSplash')

        fireEvent.click(
            await screen.findByTestId('migration_splash_retry', undefined, {
                timeout: SLOW_WAIT_TIMEOUT_MS,
            }),
        )

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(storedAccountAt(ALGO25_TEST_ADDRESS)?.custody.kind).toBe('local')
        expect(useMigrationGateStore.getState().hasStarted).toBe(true)
    })
})
