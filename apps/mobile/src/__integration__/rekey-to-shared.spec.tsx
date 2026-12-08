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

import { useEffect } from 'react'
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
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Notifier } from 'react-native-notifier'

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { NestedNavigateRedirect } from '@test-utils/nestedNavigateRedirect'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
    seedAlgorandAccountState,
} from '@test-utils/database-setup'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useKMS, type Algo25KeyResult } from '@perawallet/wallet-core-kms'
import {
    mockAlgodAccountInformation,
    mockAlgodSendRawTransaction,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { RekeyToSharedIntroScreen } from '@modules/rekey/screens/rekey-to-shared/RekeyToSharedIntroScreen'
import { RekeyToSharedSelectTargetScreen } from '@modules/rekey/screens/rekey-to-shared/RekeyToSharedSelectTargetScreen'
import { RekeyToSharedConfirmScreen } from '@modules/rekey/screens/rekey-to-shared/RekeyToSharedConfirmScreen'
import { RekeyToSharedSuccessScreen } from '@modules/rekey/screens/rekey-to-shared/RekeyToSharedSuccessScreen'
import { AccountOptionsContent } from '@modules/accounts/components/AccountOptionsContent'
import { useBottomSheet } from '@modules/bottom-sheet'

import { isElementDisabled } from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    MULTISIG_REKEY_INTEGRATION_ADDRESS,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

const seedRekeyAccounts = async (): Promise<{
    source: WalletAccount
    target: WalletAccount
}> => {
    const { result: kms } = renderHook(() => useKMS())
    let key: Algo25KeyResult | null = null
    await act(async () => {
        key = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(key).not.toBeNull()
    })
    const source: WalletAccount = {
        id: 'rekey-shared-source',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: key!.seedKey.id ?? '',
            },
        },
        name: 'Source',
    }
    const target: WalletAccount = {
        id: 'rekey-shared-target',
        custody: { kind: 'multisig' },
        chains: {
            algorand: {
                address: MULTISIG_REKEY_INTEGRATION_ADDRESS,
                native: {
                    family: 'algorand',
                    multisig: {
                        threshold: 1,
                        addresses: [ALGO25_TEST_ADDRESS],
                        version: 1,
                    },
                },
            },
        },
        name: 'Shared target',
    }
    useAccountsStore.getState().setAccounts([source, target])
    useAccountsStore.getState().setSelectedAccountId(source.id)

    await seedAlgorandAccountState({
        accountAddress: addressOf(source),
        scope: MAINNET_SCOPE,
        nativeBalance: new Decimal(5_000_000),
        minBalance: new Decimal(100_000),
    })

    return { source, target }
}

const REKEY_SCREENS = [
    {
        name: 'RekeyToSharedSelectTarget',
        component: RekeyToSharedSelectTargetScreen,
    },
    {
        name: 'RekeyToSharedConfirm',
        component: RekeyToSharedConfirmScreen,
    },
    {
        name: 'RekeyToSharedSuccess',
        component: RekeyToSharedSuccessScreen,
    },
    { name: 'RekeyToShared', component: NestedNavigateRedirect },
]

// Production opens the account-options sheet through `requestBottomSheet`
// (mirrors AccountOptionsHost in account-management.spec.tsx); the content
// reads `useBottomSheetResult` from the host's context.
const AccountOptionsHost = ({ account }: { account: WalletAccount }) => {
    const { request } = useBottomSheet()
    useEffect(() => {
        void request({
            contents: (
                <AccountOptionsContent
                    account={account}
                    onShowAddress={() => {}}
                />
            ),
            options: {
                size: 'auto',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return null
}

describe('Flow: Rekey to shared account end-to-end', () => {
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
        useAccountsStore.getState().setAccounts([])
        vi.mocked(Notifier.showNotification).mockClear()

        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: ALGO25_TEST_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodAccountInformation({
                address: MULTISIG_REKEY_INTEGRATION_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockAlgodSendRawTransaction(),
            mockIndexerSearchForAccounts(),
        )
    })

    it('Given a standard account and a held shared account, when the user picks Rekey Account then To a shared account, then the shared flow lists the shared account as a target', async () => {
        const { source } = await seedRekeyAccounts()

        renderWithNavigation(
            () => <AccountOptionsHost account={source} />,
            'AccountOptionsHost',
            {
                additionalScreens: [
                    {
                        name: 'RekeyToSharedIntro',
                        component: RekeyToSharedIntroScreen,
                    },
                    ...REKEY_SCREENS,
                ],
            },
        )

        fireEvent.click(
            await screen.findByTestId('account_option_rekey-account'),
        )
        fireEvent.click(await screen.findByTestId('rekey_option_shared'))

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-shared-intro-screen'),
            ).toBeTruthy()
        })
        fireEvent.click(screen.getByTestId('rekey-to-shared-intro-start'))

        expect(
            await screen.findByTestId(
                `rekey-target-row-${MULTISIG_REKEY_INTEGRATION_ADDRESS}`,
            ),
        ).toBeTruthy()
    })

    it('Given a funded source and an eligible shared target, when the user walks intro → select target → confirm, then a signed rekey payment is POSTed to algod and the success screen renders', async () => {
        await seedRekeyAccounts()

        const sendSpy = vi.fn(async () =>
            HttpResponse.json(
                {
                    txId: 'REKEYSHRDTOSTESTTXID000000000000000000000000000000000000',
                },
                { status: 200 },
            ),
        )
        server.use(http.post('*/v2/transactions', sendSpy))

        renderWithNavigation(RekeyToSharedIntroScreen, 'RekeyToSharedIntro', {
            initialParams: { sourceAddress: ALGO25_TEST_ADDRESS },
            additionalScreens: REKEY_SCREENS,
        })

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-shared-intro-screen'),
            ).toBeTruthy()
        })
        fireEvent.click(screen.getByTestId('rekey-to-shared-intro-start'))

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-shared-select-target-screen'),
            ).toBeTruthy()
        })
        await waitFor(() => {
            expect(
                screen.getByTestId(
                    `rekey-target-row-${MULTISIG_REKEY_INTEGRATION_ADDRESS}`,
                ),
            ).toBeTruthy()
        })
        fireEvent.click(
            screen.getByTestId(
                `rekey-target-row-${MULTISIG_REKEY_INTEGRATION_ADDRESS}`,
            ),
        )

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-shared-confirm-screen'),
            ).toBeTruthy()
        })
        const cta = () => screen.getByTestId('rekey-to-shared-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        await waitFor(
            () => {
                expect(
                    screen.getByTestId('rekey-to-shared-success-screen'),
                ).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        expect(sendSpy).toHaveBeenCalled()
        const calls = sendSpy.mock.calls as unknown as Array<
            [{ request: Request }]
        >
        const body = await calls[0][0].request.arrayBuffer()
        expect(body.byteLength).toBeGreaterThan(50)
    })

    it('Given algod rejects the submission, when the user confirms, then a rekey error toast surfaces and the success screen is NOT shown', async () => {
        await seedRekeyAccounts()

        server.use(
            http.post('*/v2/transactions', () =>
                HttpResponse.json(
                    { message: 'TransactionPool.Remember: rejected' },
                    { status: 500 },
                ),
            ),
        )

        renderWithNavigation(
            RekeyToSharedConfirmScreen,
            'RekeyToSharedConfirm',
            {
                initialParams: {
                    sourceAddress: ALGO25_TEST_ADDRESS,
                    targetAddress: MULTISIG_REKEY_INTEGRATION_ADDRESS,
                },
                additionalScreens: REKEY_SCREENS,
            },
        )

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-shared-confirm-screen'),
            ).toBeTruthy()
        })
        const cta = () => screen.getByTestId('rekey-to-shared-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        await waitFor(
            () => {
                expect(Notifier.showNotification).toHaveBeenCalled()
            },
            { timeout: 25_000 },
        )

        expect(
            screen.queryByTestId('rekey-to-shared-success-screen'),
        ).toBeNull()
        expect(
            screen.getByTestId('rekey-to-shared-confirm-screen'),
        ).toBeTruthy()
    })
})
