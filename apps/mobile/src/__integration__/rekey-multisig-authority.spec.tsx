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

// An account whose authority is a held multisig can be rekeyed again through
// any target flow, and the rekey is then proposed for cosigning. Isolated in
// its own file: the propose sync-flow leaves its request pending, which would
// shadow any later test in the same file.

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { Decimal } from 'decimal.js'
import { View } from 'react-native'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { seedAuthority } from '@test-utils/algorandAccountsAdapter'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { NestedNavigateRedirect } from '@test-utils/nestedNavigateRedirect'
import {
    resetTestDatabase,
    seedAlgoAsset,
    seedAlgorandAccountState,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    REVIEW_RECEIVER_ADDRESS,
    REVIEW_SIGNER_ADDRESS,
    seedAlgo25Signer,
} from '@test-utils/signing-review'
import { isElementDisabled } from '@test-utils/rnw'
import {
    useAccountChainStateStore,
    useAccountsStore,
    type MultiSigAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    mockAlgodAccountInformation,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { RekeyToStandardConfirmScreen } from '@modules/rekey/screens/rekey-to-standard/RekeyToStandardConfirmScreen'
import { RekeyToStandardSuccessScreen } from '@modules/rekey/screens/rekey-to-standard/RekeyToStandardSuccessScreen'

import { addressOf } from './__fixtures__/accounts'
import { REKEY_TARGET_ADDRESS } from './__fixtures__/onboarding'

const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

// The seeded Algo25 signer is the multisig's only participant; the source is
// a watch account whose on-chain authority is the multisig.
const MSIG_ADDRESS = REVIEW_RECEIVER_ADDRESS

const multisigAccount: MultiSigAccount = {
    id: 'msig-authority',
    custody: { kind: 'multisig' },
    chains: {
        algorand: {
            address: MSIG_ADDRESS,
            native: {
                family: 'algorand',
                multisig: {
                    threshold: 1,
                    addresses: [REVIEW_SIGNER_ADDRESS],
                    version: 1,
                },
            },
        },
    },
    name: 'Shared',
}

const rekeyedSource: WalletAccount = {
    id: 'rekeyed-to-msig',
    custody: { kind: 'watch' },
    chains: { algorand: { address: REKEY_TARGET_ADDRESS } },
    name: 'Rekeyed to shared',
}

// A schema-valid joint-accounts propose response (signRequestResponseSchema).
const proposeResponse = {
    id: 'sign-request-1',
    status: 'pending',
    type: 'sync',
    creation_datetime: '2026-01-01T00:00:00Z',
    expected_expire_datetime: '2026-01-02T00:00:00Z',
    fail_reason_display: null,
    joint_account: {
        custom_id: 'msig-custom-1',
        creation_datetime: '2026-01-01T00:00:00Z',
        address: MSIG_ADDRESS,
        version: 1,
        threshold: 1,
        participant_addresses: [REVIEW_SIGNER_ADDRESS],
    },
    transaction_lists: [
        {
            id: 'tx-list-1',
            raw_transactions: ['AQID'],
            first_valid_block: 1000,
            last_valid_block: 2000,
            expected_expire_datetime: '2026-01-02T00:00:00Z',
            responses: [{ address: REVIEW_SIGNER_ADDRESS, response: 'signed' }],
        },
    ],
    proposer_address: REVIEW_SIGNER_ADDRESS,
}

const HomeStub = () => <View testID='rekey-home-stub' />

const SCREENS = [
    { name: 'TabBar', component: HomeStub },
    {
        name: 'RekeyToStandardSuccess',
        component: RekeyToStandardSuccessScreen,
    },
    { name: 'RekeyToStandard', component: NestedNavigateRedirect },
]

describe('Flow: rekeying an account whose authority is a held multisig', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: REKEY_TARGET_ADDRESS,
                response: {
                    amount: 5_000_000,
                    'min-balance': 100_000,
                    'auth-addr': MSIG_ADDRESS,
                },
            }),
            mockAlgodAccountInformation({
                address: MSIG_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodAccountInformation({
                address: REVIEW_SIGNER_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockIndexerSearchForAccounts(),
        )
        useAccountsStore.getState().setAccounts([])
        useAccountChainStateStore.getState().resetState()
        seedAuthority(addressOf(rekeyedSource), MSIG_ADDRESS)
        // The propose transport requires a registered device id before it
        // creates the backend sign-request.
        useDeviceStore.getState().resetState()
        useDeviceStore.getState().setDeviceID('live', 'test-device-id')
        useDeviceStore.getState().setDeviceID('developer', 'test-device-id')
        await seedAlgo25Signer()
        useAccountsStore
            .getState()
            .setAccounts([
                ...useAccountsStore.getState().accounts,
                multisigAccount,
                rekeyedSource,
            ])
        await seedAlgorandAccountState({
            accountAddress: REKEY_TARGET_ADDRESS,
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            authAddress: MSIG_ADDRESS,
        })
    })

    it('Given a source rekeyed to a held multisig, when the user confirms a rekey to a standard account, then it is proposed for cosigning and the flow exits to Home', async () => {
        const proposeSpy = vi.fn(() =>
            HttpResponse.json(proposeResponse, { status: 200 }),
        )
        server.use(http.post('*/v1/joint-accounts/sign-requests/', proposeSpy))

        renderWithNavigation(
            RekeyToStandardConfirmScreen,
            'RekeyToStandardConfirm',
            {
                initialParams: {
                    sourceAddress: REKEY_TARGET_ADDRESS,
                    targetAddress: REVIEW_SIGNER_ADDRESS,
                },
                additionalScreens: SCREENS,
            },
        )

        const cta = () => screen.getByTestId('rekey-to-standard-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        // The source is already rekeyed, so the replace warning comes first.
        const sheet = await waitFor(() =>
            screen.getByTestId(
                'rekey-to-standard-previous-rekey-warning-sheet',
            ),
        )
        fireEvent.click(
            within(sheet).getByText(
                'rekey.to_standard.confirm.replace_warning.confirm',
            ),
        )

        await waitFor(
            () => {
                expect(proposeSpy).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        await waitFor(() => {
            expect(screen.getByTestId('rekey-home-stub')).toBeTruthy()
        })
        expect(
            screen.queryByTestId('rekey-to-standard-success-screen'),
        ).toBeNull()
    })
})
