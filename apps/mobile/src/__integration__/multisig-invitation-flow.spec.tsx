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

import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { MultisigInvitationNameScreen } from '@modules/messages/screens/MultisigInvitationNameScreen/MultisigInvitationNameScreen'
import {
    buildAccount,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import { generateMultisigAddress } from '@perawallet/wallet-core-chain-algorand/multisig'
import { mockDeleteMultisigImportInbox } from '@perawallet/wallet-core-multisig/test-handlers'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

import {
    ALGO25_TEST_ADDRESS,
    HD_TEST_ADDRESS,
    REKEY_TARGET_ADDRESS,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const PARTICIPANTS = [
    ALGO25_TEST_ADDRESS,
    HD_TEST_ADDRESS,
    REKEY_TARGET_ADDRESS,
]
const SHARED_ADDRESS = generateMultisigAddress(1, 2, PARTICIPANTS)

describe('Flow: Accept a shared account invitation', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useDeviceStore.getState().resetState()
        useDeviceStore.getState().setDeviceID('live', 'test-device-id')
        useDeviceStore.getState().setDeviceID('developer', 'test-device-id')
    })

    it('Given an account added after the naming screen renders, when the user finishes, then both accounts are kept', async () => {
        server.use(
            mockDeleteMultisigImportInbox({
                deviceId: 'test-device-id',
                multisigAddress: SHARED_ADDRESS,
            }),
        )
        renderWithNavigation(
            MultisigInvitationNameScreen,
            'MultisigInvitationName',
            {
                initialParams: {
                    invitation: {
                        customId: 'invite-1',
                        createdAt: '2024-01-01T00:00:00Z',
                        address: SHARED_ADDRESS,
                        version: 1,
                        threshold: 2,
                        participantAddresses: PARTICIPANTS,
                    },
                },
            },
        )
        await waitFor(() => screen.getByTestId('name_account_finish_button'))

        useAccountsStore.getState().addAccounts([
            buildAccount({
                custody: { kind: 'watch' },
                chainId: ALGORAND_CHAIN_ID,
                chains: {
                    [ALGORAND_CHAIN_ID]: { address: ALGO25_TEST_ADDRESS },
                },
            }),
        ])
        fireEvent.click(screen.getByTestId('name_account_finish_button'))

        await waitFor(() =>
            expect(useAccountsStore.getState().accounts.map(addressOf)).toEqual(
                [ALGO25_TEST_ADDRESS, SHARED_ADDRESS],
            ),
        )
    })
})
