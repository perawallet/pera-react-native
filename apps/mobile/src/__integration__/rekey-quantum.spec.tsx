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

// Quantum accounts in the rekey flows: rekey-IN goes through the dedicated
// rekey-to-quantum flow (options-sheet entry → intro → quantum-only target
// list), the standard flow no longer lists quantum targets, and rekey-OUT
// opens the QuantumDowngradeWarningSheet before any signing.
//
// Rekey-out CAN be signed, so the last test drives
// past the sheet with a real Falcon key and a rejecting algod: no algod in
// production accepts `pqsig`, which makes a failed submission the normal
// rekey-out outcome there, and the CTA must recover from it.

import { useEffect } from 'react'
import {
    afterAll,
    afterEach,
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
import { Notifier } from 'react-native-notifier'

import { http, HttpResponse, server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { setCapabilityOverrides } from '@test-utils/capability-overrides'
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
import { algorandQuantumDerivation } from '@perawallet/wallet-core-chain-algorand/accounts'
import {
    useKMS,
    type Algo25KeyResult,
    type QuantumKeyResult,
} from '@perawallet/wallet-core-kms'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import {
    mockAlgodAccountInformation,
    mockAlgodSendRawTransaction,
    mockAlgodStatus,
    mockAlgodTransactionParams,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { RekeyToStandardSelectTargetScreen } from '@modules/rekey/screens/rekey-to-standard/RekeyToStandardSelectTargetScreen'
import { RekeyToStandardConfirmScreen } from '@modules/rekey/screens/rekey-to-standard/RekeyToStandardConfirmScreen'
import { RekeyToStandardSuccessScreen } from '@modules/rekey/screens/rekey-to-standard/RekeyToStandardSuccessScreen'
import { RekeyToQuantumIntroScreen } from '@modules/rekey/screens/rekey-to-quantum/RekeyToQuantumIntroScreen'
import { RekeyToQuantumSelectTargetScreen } from '@modules/rekey/screens/rekey-to-quantum/RekeyToQuantumSelectTargetScreen'
import { AccountOptionsContent } from '@modules/accounts/components/AccountOptionsContent'
import { useBottomSheet } from '@modules/bottom-sheet'

import { isElementDisabled } from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from './__fixtures__/onboarding'
import {
    QUANTUM_TEST_ADDRESS,
    QUANTUM_TEST_MNEMONIC_INDICES,
} from './__fixtures__/quantum'
import { addressOf } from './__fixtures__/accounts'

const MAINNET_SCOPE = {
    chainId: ALGORAND_CHAIN_ID,
    networkId: 'mainnet',
} as const

// The production rekey screens navigate via `navigate('RekeyToStandard', {
// screen, params })`. The flat test navigator can't resolve nested routes, so
// register each screen as a sibling plus a `RekeyToStandard` redirect shim
// (mirrors `rekey-to-standard.spec.tsx`).
const REKEY_SCREENS = [
    {
        name: 'RekeyToStandardConfirm',
        component: RekeyToStandardConfirmScreen,
    },
    {
        name: 'RekeyToStandardSuccess',
        component: RekeyToStandardSuccessScreen,
    },
    { name: 'RekeyToStandard', component: NestedNavigateRedirect },
]

const QUANTUM_REKEY_SCREENS = [
    { name: 'RekeyToQuantumIntro', component: RekeyToQuantumIntroScreen },
    {
        name: 'RekeyToQuantumSelectTarget',
        component: RekeyToQuantumSelectTargetScreen,
    },
    { name: 'RekeyToQuantum', component: NestedNavigateRedirect },
]

// Production opens the account-options sheet through `requestBottomSheet`
// (mirrors AccountOptionsHost in account-management.spec.tsx) — the content
// reads `useBottomSheetResult` from the host's context, so an inline render
// would throw.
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

// Rekey-IN: a real algo25 source (its own signing keys matter for
// `isEligibleQuantumRekeyTarget`'s "not the target" checks elsewhere), and a
// quantum account as the candidate TARGET. A fake `keyPairId` is enough for
// the target — `isEligibleQuantumRekeyTarget` only checks the field is
// non-empty, and this test never signs with it.
const seedRekeyInAccounts = async (): Promise<{
    source: WalletAccount
    quantumTarget: WalletAccount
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
        id: 'rekey-in-source',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: ALGO25_TEST_ADDRESS,
                keyPairId: key!.seedKey.id ?? '',
            },
        },
        name: 'Source',
    }
    const quantumTarget: WalletAccount = {
        id: 'rekey-in-quantum-target',
        custody: { kind: 'local', seed: 'quantum' },
        chains: {
            algorand: {
                address: QUANTUM_TEST_ADDRESS,
                keyPairId: 'rekey-in-quantum-target-key',
            },
        },
        name: 'Quantum target',
    }
    useAccountsStore.getState().setAccounts([source, quantumTarget])
    useAccountsStore.getState().setSelectedAccountId(source.id)

    await seedAlgorandAccountState({
        accountAddress: addressOf(source),
        scope: MAINNET_SCOPE,
        nativeBalance: new Decimal(5_000_000),
        minBalance: new Decimal(100_000),
    })

    return { source, quantumTarget }
}

// Rekey-OUT: a quantum SOURCE and a standard (algo25) TARGET. Neither test in
// this suite drives past the downgrade warning sheet, so signing never runs —
// fake `keyPairId`s are enough for both accounts (mirrors the target-side
// pattern in `rekey-to-standard.spec.tsx`).
const seedRekeyOutAccounts = async (): Promise<{
    quantumSource: WalletAccount
    target: WalletAccount
}> => {
    const quantumSource: WalletAccount = {
        id: 'rekey-out-quantum-source',
        custody: { kind: 'local', seed: 'quantum' },
        chains: {
            algorand: {
                address: QUANTUM_TEST_ADDRESS,
                keyPairId: 'rekey-out-quantum-source-key',
            },
        },
        name: 'Quantum source',
    }
    const target: WalletAccount = {
        id: 'rekey-out-target',
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: {
                address: HD_TEST_ADDRESS,
                keyPairId: 'rekey-out-target-key',
            },
        },
        name: 'Target',
    }
    useAccountsStore.getState().setAccounts([quantumSource, target])
    useAccountsStore.getState().setSelectedAccountId(quantumSource.id)

    await seedAlgorandAccountState({
        accountAddress: addressOf(quantumSource),
        scope: MAINNET_SCOPE,
        nativeBalance: new Decimal(5_000_000),
        minBalance: new Decimal(100_000),
    })

    return { quantumSource, target }
}

// Same rekey-OUT pair, but with a REAL Falcon key minted in the in-memory
// keystore so the flow can be driven all the way through signing and submit.
const seedSignableRekeyOutAccounts = async (): Promise<{
    quantumSource: WalletAccount
    target: WalletAccount
}> => {
    const { result: kms } = renderHook(() => useKMS())
    let keyResult: QuantumKeyResult | null = null
    await act(async () => {
        keyResult = await kms.current.createQuantumKey({
            chain: algorandQuantumDerivation,
            mnemonicIndices: QUANTUM_TEST_MNEMONIC_INDICES,
        })
        expect(keyResult).not.toBeNull()
    })

    const { quantumSource, target } = await seedRekeyOutAccounts()
    const signableSource: WalletAccount = {
        ...quantumSource,
        chains: {
            algorand: {
                address: QUANTUM_TEST_ADDRESS,
                keyPairId: keyResult!.signKeyId,
            },
        },
    }
    useAccountsStore.getState().setAccounts([signableSource, target])
    useAccountsStore.getState().setSelectedAccountId(signableSource.id)

    return { quantumSource: signableSource, target }
}

describe('rekey quantum account', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterEach(() => {
        useRemoteConfigStore.getState().resetState()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useRemoteConfigStore.getState().resetState()
        vi.mocked(Notifier.showNotification).mockClear()

        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: ALGO25_TEST_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodAccountInformation({
                address: QUANTUM_TEST_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodAccountInformation({
                address: HD_TEST_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockAlgodSendRawTransaction(),
            mockIndexerSearchForAccounts(),
        )
    })

    it('When the user opens the rekey options sheet and taps the quantum entry, then the rekey-to-quantum flow lists the quantum account as a target', async () => {
        const { source, quantumTarget } = await seedRekeyInAccounts()

        renderWithNavigation(
            () => <AccountOptionsHost account={source} />,
            'AccountOptionsHost',
            { additionalScreens: QUANTUM_REKEY_SCREENS },
        )

        // An account on Algorand alone opens with that network expanded.
        fireEvent.click(
            await screen.findByTestId('account_option_rekey-account'),
        )
        fireEvent.click(await screen.findByTestId('rekey_option_quantum'))

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-quantum-intro-screen'),
            ).toBeTruthy()
        })
        fireEvent.click(screen.getByTestId('rekey-to-quantum-intro-start'))

        await waitFor(() => {
            expect(
                screen.getByTestId(
                    `rekey-target-row-${addressOf(quantumTarget)}`,
                ),
            ).toBeTruthy()
        })
    })

    it('Given an Algo25 source, when the user opens the quantum intro, then it shows the Algorand lead and no other-networks point', async () => {
        const { source } = await seedRekeyInAccounts()

        renderWithNavigation(
            RekeyToQuantumIntroScreen,
            'RekeyToQuantumIntro',
            {
                initialParams: { sourceAddress: addressOf(source) },
                additionalScreens: QUANTUM_REKEY_SCREENS,
            },
        )

        expect(
            await screen.findByText('rekey.to_quantum.intro.lead'),
        ).toBeTruthy()
        expect(
            screen.queryByText(
                'rekey.to_quantum.intro.expect_other_networks_title',
            ),
        ).toBeNull()
    })

    it('Given no Quantum account exists, when the user opens the rekey-to-quantum picker, then it offers to create one', async () => {
        const { source } = await seedRekeyInAccounts()
        useAccountsStore.getState().setAccounts([source])

        renderWithNavigation(
            RekeyToQuantumSelectTargetScreen,
            'RekeyToQuantumSelectTarget',
            {
                initialParams: { sourceAddress: addressOf(source) },
                additionalScreens: QUANTUM_REKEY_SCREENS,
            },
        )

        expect(
            await screen.findByText('rekey.to_quantum.select.empty_title'),
        ).toBeTruthy()
        expect(screen.getByText('rekey.to_quantum.select.empty')).toBeTruthy()
        expect(screen.getByTestId('rekey_quantum_create_button')).toBeTruthy()
    })

    it('Given Quantum accounts are switched off, when the picker has no targets, then it explains the empty list without a create button', async () => {
        setCapabilityOverrides({ quantumAccounts: false }, ALGORAND_CHAIN_ID)
        const { source } = await seedRekeyInAccounts()
        useAccountsStore.getState().setAccounts([source])

        renderWithNavigation(
            RekeyToQuantumSelectTargetScreen,
            'RekeyToQuantumSelectTarget',
            {
                initialParams: { sourceAddress: addressOf(source) },
                additionalScreens: QUANTUM_REKEY_SCREENS,
            },
        )

        expect(
            await screen.findByText('rekey.to_quantum.select.empty_title'),
        ).toBeTruthy()
        expect(screen.queryByTestId('rekey_quantum_create_button')).toBeNull()
    })

    it('When the user opens rekey-to-standard select-target, then the quantum account is not listed (the dedicated flow owns quantum targets)', async () => {
        const { source, quantumTarget } = await seedRekeyInAccounts()

        renderWithNavigation(
            RekeyToStandardSelectTargetScreen,
            'RekeyToStandardSelectTarget',
            {
                initialParams: { sourceAddress: addressOf(source) },
                additionalScreens: REKEY_SCREENS,
            },
        )

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-standard-select-target-screen'),
            ).toBeTruthy()
        })
        expect(
            screen.queryByTestId(
                `rekey-target-row-${addressOf(quantumTarget)}`,
            ),
        ).toBeNull()
    })

    it('Given a quantum source and a standard target, when the user confirms the rekey, then the quantum-downgrade warning sheet appears before any signing occurs', async () => {
        const { quantumSource, target } = await seedRekeyOutAccounts()

        // Registered before driving to confirm so we can assert the
        // downgrade warning sheet blocks the flow before any broadcast
        // is attempted.
        const submitSpy = vi.fn(() =>
            HttpResponse.json({ txId: 'REKEY_MOCK' }, { status: 200 }),
        )
        server.use(http.post('*/v2/transactions', submitSpy))

        renderWithNavigation(
            RekeyToStandardConfirmScreen,
            'RekeyToStandardConfirm',
            {
                initialParams: {
                    sourceAddress: addressOf(quantumSource),
                    targetAddress: addressOf(target),
                },
                additionalScreens: REKEY_SCREENS,
            },
        )

        await waitFor(() => {
            expect(
                screen.getByTestId('rekey-to-standard-confirm-screen'),
            ).toBeTruthy()
        })
        const cta = () => screen.getByTestId('rekey-to-standard-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        await waitFor(() => {
            expect(
                screen.getByTestId('quantum-downgrade-warning-sheet'),
            ).toBeTruthy()
        })
        expect(submitSpy).not.toHaveBeenCalled()

        // The suite stops here on purpose (see the file-level comment):
        // this test's job is the warning sheet gate, not full
        // sign/submit coverage — confirming past it is out of scope
        // here even though signing quantum accounts now works.
        expect(
            screen.queryByTestId('rekey-to-standard-success-screen'),
        ).toBeNull()
    })

    it('Given the downgrade is confirmed and algod rejects the submission, when the error toast surfaces, then the confirm CTA leaves its loading state so the user can retry', async () => {
        const { quantumSource, target } = await seedSignableRekeyOutAccounts()

        server.use(
            http.post('*/v2/transactions', () =>
                HttpResponse.json(
                    { message: 'TransactionPool.Remember: rejected' },
                    { status: 400 },
                ),
            ),
        )

        renderWithNavigation(
            RekeyToStandardConfirmScreen,
            'RekeyToStandardConfirm',
            {
                initialParams: {
                    sourceAddress: addressOf(quantumSource),
                    targetAddress: addressOf(target),
                },
                additionalScreens: REKEY_SCREENS,
            },
        )

        await screen.findByTestId('rekey-to-standard-confirm-cta')
        const cta = () => screen.getByTestId('rekey-to-standard-confirm-cta')
        await waitFor(() => {
            expect(isElementDisabled(cta())).toBe(false)
        })
        fireEvent.click(cta())

        await waitFor(() => {
            expect(
                screen.getByTestId('quantum-downgrade-warning-sheet'),
            ).toBeTruthy()
        })
        fireEvent.click(
            screen.getByText('rekey.quantum_downgrade_warning.confirm'),
        )

        await waitFor(
            () => {
                expect(Notifier.showNotification).toHaveBeenCalled()
            },
            { timeout: 25_000 },
        )

        await waitFor(() => {
            expect(screen.queryByTestId('activity-indicator')).toBeNull()
        })
        expect(isElementDisabled(cta())).toBe(false)

        vi.mocked(Notifier.showNotification).mockClear()
        fireEvent.click(cta())
        await waitFor(() => {
            expect(
                screen.getByTestId('quantum-downgrade-warning-sheet'),
            ).toBeTruthy()
        })
        fireEvent.click(
            screen.getByText('rekey.quantum_downgrade_warning.confirm'),
        )
        await waitFor(
            () => {
                expect(Notifier.showNotification).toHaveBeenCalled()
            },
            { timeout: 25_000 },
        )
        await waitFor(() => {
            expect(screen.queryByTestId('activity-indicator')).toBeNull()
        })
    })
})
