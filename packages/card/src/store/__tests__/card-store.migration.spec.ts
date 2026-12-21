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
import { INITIAL_LOGIN_ATTEMPTS } from '../../models/login-attempts'
import { useCardStore } from '../ux-store'
import v0 from '../__fixtures__/card-store/v0.json'
import v1 from '../__fixtures__/card-store/v1.json'

describe('card-store migration', () => {
    it.each([
        {
            fixture: v0,
            expected: {
                onboardingStep: 'PERSONAL_DETAILS',
                hasPassword: false,
                loginAttempts: INITIAL_LOGIN_ATTEMPTS,
                countryIso: 'US',
                contactVerificationId: 'cv-1',
                onboardingId: 'ob-1',
                verifiedOnboardingId: null,
                consentSetId: 'cs-1',
                connectedFundingSourceAddress:
                    '7ZUECA7HFLZTXENRV24SHLU4AVPUTMTTDUFUBNBD64C73F3UHRTHAIOF6Q',
                selectedFundingType: 'AUTO',
                cardUserId: 'cu-1',
                hasStartedKyc: false,
                escrowCardAddress:
                    'GD64YIY3TWGDMCNPP553DZPPR6LDUSFQOIJVFDPPXWEG3FVOJCCDBBHU5A',
                escrowCardOwner:
                    '7ZUECA7HFLZTXENRV24SHLU4AVPUTMTTDUFUBNBD64C73F3UHRTHAIOF6Q',
                escrowCardScopeKey: 'algorand/mainnet',
                escrowCardTxId: 'TXID1',
                escrowCardApproved: true,
                cardId: 'card-1',
                lastKnownStatus: 'ACTIVE',
                lastKnownPanLast4: '4242',
                transactionFilters: {},
            },
        },
        {
            fixture: v1,
            expected: {
                ...v1.state,
                hasStartedKyc: false,
                hasPassword: false,
                loginAttempts: INITIAL_LOGIN_ATTEMPTS,
            },
        },
    ])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useCardStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
