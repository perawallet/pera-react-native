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

// Integration coverage for the undo-rekey flow:
//
//   Confirm ─► (warning sheet) ─► (sign + submit) ─► Success
//
// The source account is currently rekeyed away to a held auth account, so
// the signing pipeline resolves the auth account through the rekey chain and
// signs the rekey-to-self payment with the auth account's KMS key. The
// Confirm CTA first opens a confirmation bottom sheet; the flow only proceeds
// once the user accepts it.

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
    within,
} from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { Decimal } from 'decimal.js'

import { server } from '@test-utils/msw-server'
import { seedAuthority } from '@test-utils/algorandAccountsAdapter'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { holdKeys } from '@test-utils/heldKeys'
import { NestedNavigateRedirect } from '@test-utils/nestedNavigateRedirect'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
    seedAlgorandAccountState,
} from '@test-utils/database-setup'
import {
    authorityOf,
    fetchAndPersistAccount,
    useAccountChainStateStore,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { useKMS, type Algo25KeyResult } from '@perawallet/wallet-core-kms'
import {
    mockAlgodAccountInformation,
    mockAlgodSendRawTransaction,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { UndoRekeyConfirmScreen } from '@modules/rekey/screens/undo-rekey/UndoRekeyConfirmScreen'
import { UndoRekeySuccessScreen } from '@modules/rekey/screens/undo-rekey/UndoRekeySuccessScreen'

import { isElementDisabled } from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    REKEY_TARGET_ADDRESS,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

// The source is a rekeyed account; the held auth account does the signing.
// integration tests don't load i18n, so `t()` returns the raw key — the
// warning sheet's confirm/cancel buttons render their i18n keys verbatim.
const WARNING_CONFIRM_KEY = 'rekey.undo.warning.confirm'
const WARNING_CANCEL_KEY = 'rekey.undo.warning.cancel'

// Mint the auth account's real KMS key and register both accounts: the
// rekeyed source (its own key is listed but never signs) and the auth account
// it is rekeyed to. The signing pipeline walks that chain.
const seedRekeyedSource = async (): Promise<{
    source: WalletAccount
    authAccount: WalletAccount
}> => {
    const { result: kms } = renderHook(() => useKMS())
    let key: Algo25KeyResult | null = null
    await act(async () => {
        key = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(key).not.toBeNull()
    })
    const authAccount: WalletAccount = {
        id: 'undo-auth',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: key!.seedKey.id ?? '',
            },
        },
        name: 'Auth',
    }
    const source: WalletAccount = {
        id: 'undo-source',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: REKEY_TARGET_ADDRESS,
                keyPairId: holdKeys('undo-source-key'),
            },
        },
        name: 'Rekeyed source',
    }
    seedAuthority(addressOf(source), ALGO25_TEST_ADDRESS)
    useAccountsStore.getState().setAccounts([source, authAccount])
    useAccountsStore.getState().setSelectedAccountId(source.id)
    // The source pays the undo fee — the confirm screen's fee preflight
    // reads this chain-state row and disables the CTA without it.
    await seedAlgorandAccountState({
        accountAddress: addressOf(source),
        scope: MAINNET_SCOPE,
        nativeBalance: new Decimal(5_000_000),
        minBalance: new Decimal(100_000),
        authAddress: addressOf(authAccount),
    })
    return { source, authAccount }
}

// `navigate('UndoRekey', { screen, params })` is bridged onto the flat test
// navigator by registering each screen as a sibling plus a redirect shim.
const UNDO_REKEY_SCREENS = [
    { name: 'UndoRekeySuccess', component: UndoRekeySuccessScreen },
    { name: 'UndoRekey', component: NestedNavigateRedirect },
]

const renderConfirm = () =>
    renderWithNavigation(UndoRekeyConfirmScreen, 'UndoRekeyConfirm', {
        initialParams: { sourceAddress: REKEY_TARGET_ADDRESS },
        additionalScreens: UNDO_REKEY_SCREENS,
    })

describe('Flow: Undo rekey end-to-end', () => {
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
        useAccountChainStateStore.getState().resetState()
        // The confirm screen reads the authority on the selected network.
        useNetworkStore.getState().setMode('live')

        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: REKEY_TARGET_ADDRESS,
                response: {
                    amount: 5_000_000,
                    'min-balance': 100_000,
                    'auth-addr': ALGO25_TEST_ADDRESS,
                },
            }),
            mockAlgodAccountInformation({
                address: ALGO25_TEST_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockAlgodSendRawTransaction(),
            mockIndexerSearchForAccounts(),
        )
    })

    it('Given a rekeyed account, when the user confirms the undo and accepts the warning sheet, then a signed rekey payment is POSTed to algod and the success screen renders', async () => {
        await seedRekeyedSource()

        const sendSpy = vi.fn(async () =>
            HttpResponse.json(
                {
                    txId: 'UNDOREKEYTESTTXID000000000000000000000000000000000000',
                },
                { status: 200 },
            ),
        )
        server.use(http.post('*/v2/transactions', sendSpy))

        renderConfirm()

        await waitFor(() => {
            expect(screen.getByTestId('undo-rekey-confirm-screen')).toBeTruthy()
        })
        const cta = () => screen.getByTestId('undo-rekey-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        const sheet = await waitFor(() =>
            screen.getByTestId('undo-rekey-warning-sheet'),
        )
        fireEvent.click(within(sheet).getByText(WARNING_CONFIRM_KEY))

        await waitFor(
            () => {
                expect(
                    screen.getByTestId('undo-rekey-success-screen'),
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

        // The rekey badge reads the chain-state slice, which only a sync tick
        // clears once algod stops reporting an auth-addr. Model the undo
        // landing on chain, then drive the real sync path and assert the
        // authority clears.
        server.use(
            mockAlgodAccountInformation({
                address: REKEY_TARGET_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
        )
        await fetchAndPersistAccount(REKEY_TARGET_ADDRESS, {
            chainId: ALGORAND_CHAIN_ID,
            networkId: 'mainnet',
        } as const)

        const synced = useAccountsStore
            .getState()
            .accounts.find(a => addressOf(a) === REKEY_TARGET_ADDRESS)
        expect(authorityOf(synced!, MAINNET_SCOPE)).toBeNull()
    })

    it('Given the warning sheet is open, when the user cancels it, then no transaction is submitted and the confirm screen stays mounted', async () => {
        await seedRekeyedSource()

        const sendSpy = vi.fn(async () =>
            HttpResponse.json({ txId: 'SHOULDNOTSUBMIT' }, { status: 200 }),
        )
        server.use(http.post('*/v2/transactions', sendSpy))

        renderConfirm()

        await waitFor(() => {
            expect(screen.getByTestId('undo-rekey-confirm-screen')).toBeTruthy()
        })
        const cta = () => screen.getByTestId('undo-rekey-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        const sheet = await waitFor(() =>
            screen.getByTestId('undo-rekey-warning-sheet'),
        )
        fireEvent.click(within(sheet).getByText(WARNING_CANCEL_KEY))

        await waitFor(() => {
            expect(screen.queryByTestId('undo-rekey-warning-sheet')).toBeNull()
        })
        expect(sendSpy).not.toHaveBeenCalled()
        expect(screen.queryByTestId('undo-rekey-success-screen')).toBeNull()
        expect(screen.getByTestId('undo-rekey-confirm-screen')).toBeTruthy()
    })
})
