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
import {
    resetTestDatabase,
    seedAlgoAsset,
    seedAssets,
    setupTestDatabase,
    teardownTestDatabase,
    seedAlgorandAccountState,
} from '@test-utils/database-setup'
import {
    insertAssetHolding,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useKMS, type Algo25KeyResult } from '@perawallet/wallet-core-kms'
import { View } from 'react-native'
import { useSendFundsStore } from '@modules/transactions'
import { InputScreen } from '@modules/transactions/screens/send-funds/InputScreen/InputScreen'
import { AssetSelectionScreen } from '@modules/transactions/screens/send-funds/AssetSelectionScreen/AssetSelectionScreen'
import { TransactionConfirmationScreen } from '@modules/transactions/screens/send-funds/TransactionConfirmationScreen/TransactionConfirmationScreen'
import { TransactionProcessingScreen } from '@modules/transactions/screens/send-funds/TransactionProcessingScreen/TransactionProcessingScreen'
import { TransactionSuccessScreen } from '@modules/transactions/routes'
import {
    mockAlgodAccountInformation,
    mockAlgodSendRawTransaction,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockAssetItems,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

import { findEnabledByTestId } from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from './__fixtures__/onboarding'
import { USDC_TEST_ASSET, USDC_TEST_ASSET_ID } from './__fixtures__/assets'
import { addressOf } from './__fixtures__/accounts'

const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

const RECEIVER_ADDRESS = HD_TEST_ADDRESS

// Mint a real algo25 key + register the matching account, mirroring
// `seedAlgo25Sender` from send-algo.spec.tsx. Kept in-file rather than
// exported because the helper wants to stay aligned with whatever
// fixture state each test scenario needs.
const seedAlgo25Sender = async (): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    let key: Algo25KeyResult | null = null
    await act(async () => {
        key = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(key).not.toBeNull()
    })
    const sender: WalletAccount = {
        id: 'sender-1',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: key!.seedKey.id ?? '',
            },
        },
        name: 'Sender',
    }
    useAccountsStore.getState().setAccounts([sender])
    useAccountsStore.getState().setSelectedAccountId(sender.id)
    return sender
}

const renderSendStack = () =>
    renderWithNavigation(TransactionConfirmationScreen, 'ConfirmTransaction', {
        additionalScreens: [
            {
                name: 'TransactionProcessing',
                component: TransactionProcessingScreen,
            },
            {
                name: 'TransactionSuccess',
                component: TransactionSuccessScreen,
            },
        ],
    })

describe('Flow: Send a non-ALGO asset (ASA) end-to-end', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        // Seed both ALGO and the test asset; the confirmation screen
        // reads the selected asset's metadata via useAssetsQuery and
        // renders unitName/decimals against it.
        await seedAlgoAsset('mainnet')
        await seedAssets([USDC_TEST_ASSET], 'mainnet')

        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useSendFundsStore.getState().reset()
        vi.mocked(Notifier.showNotification).mockClear()

        server.use(
            mockAlgodTransactionParams({ response: { fee: 0 } }),
            mockAlgodAccountInformation({
                address: ALGO25_TEST_ADDRESS,
                response: {
                    amount: 5_000_000,
                    'min-balance': 200_000,
                    assets: [
                        {
                            'asset-id': Number(USDC_TEST_ASSET_ID),
                            amount: 10_000_000, // 10 tUSD (6 decimals)
                            'is-frozen': false,
                        },
                    ],
                },
            }),
            mockAlgodAccountInformation({
                address: RECEIVER_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockAlgodSendRawTransaction(),
            mockIndexerSearchForAccounts(),
        )
    })

    it('Given a sender holding a USDC-like asset, when the user confirms a normal-mode send, then a signed asset-transfer is POSTed to algod and the success screen renders', async () => {
        const sender = await seedAlgo25Sender()

        // The confirmation screen reads the sender's asset balance
        // from the local DB (not algod). Seed both the holding row
        // and the algo-balance row so the screen has data to render.
        await insertAssetHolding({
            accountAddress: addressOf(sender),
            assetId: USDC_TEST_ASSET_ID,
            scope: MAINNET_SCOPE,
            amount: new Decimal('10000000'),
        })
        await seedAlgorandAccountState({
            accountAddress: addressOf(sender),
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            totalAssetsOptedIn: 1,
            minBalance: new Decimal(200_000),
        })

        useSendFundsStore.getState().setSelectedAsset({
            chainId: 'algorand',
            assetId: USDC_TEST_ASSET_ID,
        })
        useSendFundsStore.getState().setAmount(new Decimal('1.5'))
        useSendFundsStore.getState().setDestination(RECEIVER_ADDRESS)
        useSendFundsStore.getState().setSendMode('normal')

        // Capture the algod POST so we can inspect the encoded body
        // and prove the right asset-transfer was built.
        const sendSpy = vi.fn(async () =>
            HttpResponse.json(
                {
                    txId: 'ASATESTTXID000000000000000000000000000000000000000000',
                },
                { status: 200 },
            ),
        )
        server.use(http.post('*/v2/transactions', sendSpy))

        renderSendStack()

        await waitFor(() => {
            const total = screen.getByTestId('send_confirm_total').textContent
            expect(total).toMatch(/1\.50*\s*tUSD/)
            expect(total).toMatch(/¦\s*\+\s*0\.0010*(?![\d.])/)
        })
        const confirmButton = await findEnabledByTestId('send_confirm_button', {
            timeout: 5000,
        })

        fireEvent.click(confirmButton)

        await waitFor(
            () => {
                expect(screen.getByTestId('send_success')).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        // Inspect the submitted body: msgpack-encoded signed group.
        // We don't decode here (assertion at the byte level is
        // brittle), but we can confirm the spy received a non-empty
        // application/x-binary payload.
        expect(sendSpy).toHaveBeenCalled()
        // `vi.fn(() => ...)` infers the call args as `[]`; cast
        // the whole calls array to the MSW handler shape that the
        // runtime actually invokes the spy with.
        const calls = sendSpy.mock.calls as unknown as Array<
            [{ request: Request }]
        >
        const body = await calls[0][0].request.arrayBuffer()
        // A signed asset-transfer group is well over 100 bytes;
        // empty / placeholder bodies would be tiny.
        expect(body.byteLength).toBeGreaterThan(50)
    })

    // Seed the local DB rows the confirmation screen reads (holding +
    // algo-balance) so the screen renders and the confirm button enables.
    // Mirrors the happy-path test's inline setup.
    const seedAsaHolding = async (address: string) => {
        await insertAssetHolding({
            accountAddress: address,
            assetId: USDC_TEST_ASSET_ID,
            scope: MAINNET_SCOPE,
            amount: new Decimal('10000000'),
        })
        await seedAlgorandAccountState({
            accountAddress: address,
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            totalAssetsOptedIn: 1,
            minBalance: new Decimal(200_000),
        })
    }

    it('Given the recipient is not opted into the asset, when the user confirms, then algod rejects the asset transfer and the processing screen surfaces an error toast instead of success', async () => {
        const sender = await seedAlgo25Sender()
        await seedAsaHolding(addressOf(sender))

        useSendFundsStore.getState().setSelectedAsset({
            chainId: 'algorand',
            assetId: USDC_TEST_ASSET_ID,
        })
        useSendFundsStore.getState().setAmount(new Decimal('1.5'))
        useSendFundsStore.getState().setDestination(RECEIVER_ADDRESS)
        useSendFundsStore.getState().setSendMode('normal')

        // A normal-mode ASA send builds a plain asset-transfer; nothing in
        // the confirmation → processing stack pre-checks the receiver's
        // opt-in (the opt-in gate lives on the upstream destination
        // screen). The faithful failure is algod rejecting the submission
        // with the "receiver not opted in" node error — the pipeline's
        // submit step throws, `execute()` rejects, and the processing
        // screen raises an error toast and navigates back.
        const rejectSpy = vi.fn(() =>
            HttpResponse.json(
                {
                    message: `TransactionPool.Remember: transaction ABC: receiver error: must optin, asset 31566704 missing from ${RECEIVER_ADDRESS}`,
                },
                { status: 400 },
            ),
        )
        server.use(http.post('*/v2/transactions', rejectSpy))

        renderSendStack()

        const confirmButton = await findEnabledByTestId('send_confirm_button', {
            timeout: 5000,
        })

        fireEvent.click(confirmButton)

        await waitFor(
            () => {
                expect(rejectSpy).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        await waitFor(
            () => {
                expect(vi.mocked(Notifier.showNotification)).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(screen.queryByTestId('pw-result-view')).toBeNull()
        await waitFor(() => {
            expect(screen.getByTestId('send_confirm_button')).toBeTruthy()
        })
    })

    it('Given the sender cannot cover the transaction fee, when the user confirms the asset transfer, then algod rejects the submission and the processing screen surfaces an error toast instead of success', async () => {
        const sender = await seedAlgo25Sender()
        await seedAsaHolding(addressOf(sender))

        useSendFundsStore.getState().setSelectedAsset({
            chainId: 'algorand',
            assetId: USDC_TEST_ASSET_ID,
        })
        useSendFundsStore.getState().setAmount(new Decimal('1.5'))
        useSendFundsStore.getState().setDestination(RECEIVER_ADDRESS)
        useSendFundsStore.getState().setSendMode('normal')

        // ASA amount is held in the asset, not ALGO; the fee is still paid
        // in ALGO. There's no client-side ALGO-for-fee gate on this stack,
        // so an under-funded account is caught only when algod rejects the
        // group for underspending the fee. Same surface as above: error
        // toast, no success screen.
        const rejectSpy = vi.fn(() =>
            HttpResponse.json(
                {
                    message:
                        'TransactionPool.Remember: transaction ABC: overspend (account ABC, data {raw 0})',
                },
                { status: 400 },
            ),
        )
        server.use(http.post('*/v2/transactions', rejectSpy))

        renderSendStack()

        const confirmButton = await findEnabledByTestId('send_confirm_button', {
            timeout: 5000,
        })

        fireEvent.click(confirmButton)

        await waitFor(
            () => {
                expect(rejectSpy).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        await waitFor(
            () => {
                expect(vi.mocked(Notifier.showNotification)).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(screen.queryByTestId('pw-result-view')).toBeNull()
    })

    it('Given a frozen asset holding, when the user opens the send asset picker, then the frozen row is badged and not selectable', async () => {
        const sender = await seedAlgo25Sender()
        await insertAssetHolding({
            accountAddress: addressOf(sender),
            assetId: '0',
            scope: MAINNET_SCOPE,
            amount: new Decimal('5000000'),
        })
        await insertAssetHolding({
            accountAddress: addressOf(sender),
            assetId: USDC_TEST_ASSET_ID,
            scope: MAINNET_SCOPE,
            amount: new Decimal('10000000'),
            native: { family: 'algorand', isFrozen: true },
        })
        await seedAlgorandAccountState({
            accountAddress: addressOf(sender),
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            totalAssetsOptedIn: 1,
            minBalance: new Decimal(200_000),
        })

        const InputAmountStub = () => <View testID='input-amount-stub' />
        renderWithNavigation(AssetSelectionScreen, 'SelectAsset', {
            additionalScreens: [
                { name: 'InputAmount', component: InputAmountStub },
                { name: 'SelectDestination', component: InputAmountStub },
            ],
        })

        await waitFor(
            () => {
                expect(
                    screen.getByTestId(`asset-list-item-${USDC_TEST_ASSET_ID}`),
                ).toBeTruthy()
            },
            { timeout: 5000 },
        )

        // The frozen holding is labeled (i18n renders raw keys in tests).
        expect(
            screen.getByText('transactions.asset_freeze.frozen'),
        ).toBeTruthy()

        // Tapping the frozen row must not advance to the amount screen.
        fireEvent.click(
            screen.getByTestId(`asset-list-item-${USDC_TEST_ASSET_ID}`),
        )
        expect(screen.queryByTestId('input-amount-stub')).toBeNull()

        // The unfrozen ALGO row still navigates.
        fireEvent.click(screen.getByTestId('asset-list-item-0'))
        await waitFor(() => {
            expect(screen.getByTestId('input-amount-stub')).toBeTruthy()
        })
    })

    it('Given a payment link for an asset the account does not hold, when Send opens on the amount, then it says so instead of loading', async () => {
        const sender = await seedAlgo25Sender()
        await seedAlgorandAccountState({
            accountAddress: addressOf(sender),
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            minBalance: new Decimal(100_000),
        })
        useSendFundsStore.getState().setSelectedAsset({
            chainId: ALGORAND_CHAIN_ID,
            assetId: USDC_TEST_ASSET_ID,
        })

        renderWithNavigation(InputScreen, 'InputAmount')

        expect(
            await screen.findByTestId(
                'send_input_not_held',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
    })

    it('Given a held asset whose details never arrived, when the user taps Retry, then the amount form opens with the balance', async () => {
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        const sender = await seedAlgo25Sender()
        await seedAsaHolding(addressOf(sender))
        useSendFundsStore.getState().setSelectedAsset({
            chainId: ALGORAND_CHAIN_ID,
            assetId: USDC_TEST_ASSET_ID,
        })
        renderWithNavigation(InputScreen, 'InputAmount')
        const retry = await screen.findByTestId(
            'send_input_retry_button',
            {},
            { timeout: 5000 },
        )

        server.use(
            mockAssetItems({
                items: {
                    [USDC_TEST_ASSET_ID]: {
                        type: 'standard_asset',
                        name: 'Test Stablecoin',
                        unit_name: 'tUSD',
                        fraction_decimals: 6,
                        logo: null,
                        is_verified: true,
                        verification_tier: 'verified',
                        explorer_url: null,
                        total: '1000000000000',
                        is_deleted: false,
                        creator: { address: 'CREATOR_TEST_ADDRESS' },
                        collectible: null,
                        category: null,
                        labels: [],
                        is_favorited: false,
                        is_price_alert_enabled: false,
                    },
                },
            }),
        )
        fireEvent.click(retry)

        expect(
            await screen.findByTestId(
                'send_input_amount',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
        await waitFor(() => {
            expect(screen.getByText(/10\.00*\s*tUSD/)).toBeTruthy()
        })
    })
})
