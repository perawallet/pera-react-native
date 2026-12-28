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

import { describe, it } from 'vitest'
import { expectStoreFixture } from '@perawallet/wallet-core-shared/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useMigrationGateStore } from '../migrationGateStore'
import v0 from '../__fixtures__/migration-gate-store/v0.json'

describe('migration-gate-store migration', () => {
    it.each([
        {
            fixture: v0,
            expected: {
                ...v0.state,
                removedPasskeyIds: [],
                arePasskeyRemovalsRecorded: false,
                legacyImportResults: {},
                accountNamesDeferrals: 0,
                extrasReadDeferrals: {},
                stepsWithoutData: {},
                waitingWalletConnectSessions: null,
                skippedLegacyAccountRows: null,
            },
        },
    ])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useMigrationGateStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
