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

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

// The real driver carries the migration service the gate and splash read; see
// migration-inbox.spec.tsx.
vi.unmock('@perawallet/wallet-extension-platform')
vi.unmock('@perawallet/wallet-extension-platform-driver')

import {
    chainAccountOf,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    useMigrationGateStore,
    useNeedsMigration,
} from '@perawallet/wallet-core-migrate'
import {
    RemoteConfigKeys,
    useRemoteConfigStore,
} from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { createEmptyLegacyMigrationData } from '@perawallet/wallet-extension-platform/test-utils'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { MigrationSplashScreen } from '@modules/migration'
import { SettingsScreen } from '@modules/settings/screens/SettingsScreen/SettingsScreen'

import {
    installStubMigrationService,
    legacyHdAccount,
    legacyHdWallet,
} from './__fixtures__/migration'
import { HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'

// Integration tests render translation keys, so the row's id is built from its key.
const IMPORT_ROW_TEST_ID =
    'settings_item_settings.main.import_legacy_wallets_title'

// Mirrors production's gating: nothing while the gate decides, the splash when
// an import is owed, the app (here, Settings) otherwise.
const GatedApp = () => {
    const { isChecking, needsMigration } = useNeedsMigration()
    if (isChecking) return null
    return needsMigration ? <MigrationSplashScreen /> : <SettingsScreen />
}

describe('Flow: Pera 6 import → "Do not show again" is undone from Settings', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useMigrationGateStore.getState().resetState()
        useRemoteConfigStore
            .getState()
            .setConfigOverride(RemoteConfigKeys.pera_7_migration, true)
        installStubMigrationService({
            hasData: true,
            data: {
                ...createEmptyLegacyMigrationData('ios'),
                accounts: [legacyHdAccount()],
                hdSeeds: [legacyHdWallet()],
            },
        })
        useMigrationGateStore.getState().setSkipped()
    })

    afterEach(() => {
        cleanup()
        useRemoteConfigStore.getState().resetState()
    })

    it('offers the import in Settings after it was skipped, and runs it when tapped', async () => {
        renderWithNavigation(GatedApp, 'GatedApp')

        const row = await screen.findByTestId(IMPORT_ROW_TEST_ID, undefined, {
            timeout: SLOW_WAIT_TIMEOUT_MS,
        })
        expect(screen.queryByTestId('migration_splash_running')).toBeNull()

        fireEvent.click(row)

        await waitFor(
            () =>
                expect(
                    getProvider().migration.isMigrationComplete(),
                ).resolves.toBe(true),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(useMigrationGateStore.getState().skipped).toBe(false)
        expect(
            useAccountsStore
                .getState()
                .accounts.some(
                    account =>
                        chainAccountOf(account, 'algorand')?.address ===
                        HD_TEST_ADDRESS,
                ),
        ).toBe(true)
    })
})
