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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    act,
    cleanup,
    fireEvent,
    screen,
    waitFor,
} from '@testing-library/react'
import { Notifier } from 'react-native-notifier'
import { useBarcodeScannerOutput } from 'react-native-vision-camera-barcode-scanner'

import {
    chainAccountOf,
    hdIndexOf,
    ownAddressOf,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { evmRpcHandlers } from '@perawallet/wallet-core-chain-ethereum/test-handlers'
import {
    mockAlgodAccountInformation,
    mockIndexerSearchForAccounts,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { mockAccountFastLookup } from '@perawallet/wallet-core-shared/test-handlers'
import {
    deleteBackupKeys,
    deriveBackupKeys,
    useBackupSyncStateStore,
    useCloudBackupStore,
    useCloudBackupRestoreDraftStore,
} from '@perawallet/wallet-core-backup'
import { buildSyncHandlers } from '@perawallet/wallet-core-backup/test-handlers'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { server } from '@test-utils/msw-server'
import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { isElementDisabled } from '@test-utils/rnw'
import { OnboardingScreen } from '@modules/onboarding/screens/OnboardingScreen/OnboardingScreen'
import { ImportAccountOptionsScreen } from '@modules/onboarding/screens/ImportAccountOptionsScreen/ImportAccountOptionsScreen'
import { ImportInfoScreen } from '@modules/onboarding/screens/ImportInfoScreen/ImportInfoScreen'
import { ImportAccountScreen } from '@modules/onboarding/screens/ImportAccountScreen/ImportAccountScreen'
import { SearchAccountsScreen } from '@modules/onboarding/screens/SearchAccountsScreen/SearchAccountsScreen'
import { ImportSelectAddressesScreen } from '@modules/onboarding/screens/ImportSelectAddressesScreen/ImportSelectAddressesScreen'
import { ImportRekeyedAddressesScreen } from '@modules/onboarding/screens/ImportRekeyedAddressesScreen/ImportRekeyedAddressesScreen'
import { NameAccountScreen } from '@modules/onboarding/screens/NameAccountScreen/NameAccountScreen'
import { useOnboardingStore } from '@modules/onboarding/hooks/useOnboardingStore'

import {
    deriveTestHDAddress,
    HD_12_ETHEREUM_ADDRESS_0,
    HD_12_ETHEREUM_ADDRESS_1,
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC,
    HD_TEST_MNEMONIC_12,
    HD_TEST_MNEMONIC_12_WORDS,
    HD_TEST_MNEMONIC_24,
    HD_TEST_MNEMONIC_24_WORDS,
    INVALID_HD_MNEMONIC_12_WORDS,
} from './__fixtures__/onboarding'
import { SLOW_WAIT_TIMEOUT_MS } from './__fixtures__/timeouts'
import {
    BACKUP_MNEMONIC,
    BACKUP_SALT,
    DEVICE_ID,
    configureBackup,
    renderCloudBackupFlow,
    runRestoreFlow,
    startRealSyncManager,
    wipeDevice,
} from './__fixtures__/cloudBackup'
import {
    ViewPassphraseHost,
    advanceToDisplayedWords,
    readMnemonicWordsFromGrid,
} from './__fixtures__/viewPassphrase'

// The integration setup registers whichever chains config enables.
vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        config: {
            ...actual.config,
            chains: { enabled: ['algorand', 'ethereum'], capabilities: {} },
        },
        // Ethereum is read from its node alone, whatever a local .env lists.
        peraServicesFor: (
            scope: Parameters<typeof actual.peraServicesFor>[0],
        ) =>
            scope.chainId === 'ethereum'
                ? (new Set() as ReturnType<typeof actual.peraServicesFor>)
                : actual.peraServicesFor(scope),
        chainEndpointsFor: (
            chainId: Parameters<typeof actual.chainEndpointsFor>[0],
        ) =>
            chainId === 'ethereum'
                ? {
                      mainnet: ['https://ethereum.rpc.test/'],
                      sepolia: ['https://ethereum.rpc.test/'],
                  }
                : actual.chainEndpointsFor(chainId),
    }
})

const ETHEREUM_RPC_URL = 'https://ethereum.rpc.test/'

const renderImport = () =>
    renderWithNavigation(OnboardingScreen, 'Onboarding', {
        additionalScreens: [
            {
                name: 'ImportAccountOptions',
                component: ImportAccountOptionsScreen,
            },
            { name: 'ImportInfo', component: ImportInfoScreen },
            { name: 'ImportAccount', component: ImportAccountScreen },
            { name: 'SearchAccounts', component: SearchAccountsScreen },
            {
                name: 'ImportSelectAddresses',
                component: ImportSelectAddressesScreen,
            },
            {
                name: 'ImportRekeyedAddresses',
                component: ImportRekeyedAddressesScreen,
            },
            { name: 'NameAccount', component: NameAccountScreen },
        ],
    })

const enterTwelveWordSeed = async (words: string[]) => {
    renderImport()
    fireEvent.click(screen.getByTestId('onboarding_import_account_button'))
    await waitFor(() =>
        screen.getByTestId('import_account_options_recover_wallet_button'),
    )
    fireEvent.click(
        screen.getByTestId('import_account_options_recover_wallet_button'),
    )
    await waitFor(() => screen.getByTestId('import_options_twelve_word_button'))
    fireEvent.click(screen.getByTestId('import_options_twelve_word_button'))
    await waitFor(() => screen.getByTestId('import_info_recover_button'))
    fireEvent.click(screen.getByTestId('import_info_recover_button'))
    await waitFor(() => screen.getByTestId('import_account_word_input_0'))
    words.forEach((word, idx) => {
        fireEvent.change(
            screen.getByTestId(`import_account_word_input_${idx}`),
            { target: { value: word } },
        )
    })
    await waitFor(() =>
        expect(
            isElementDisabled(
                screen.getByTestId('import_account_import_button'),
            ),
        ).toBe(false),
    )
}

describe('Flow: Onboarding → Import a 12-word seed', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useOnboardingStore.getState().reset()
        vi.mocked(Notifier.showNotification).mockClear()
    })

    it("Given a 12-word seed used on Ethereum at its first two addresses, when the user imports it and keeps the selection, then each card leads with its 0x address and notes the Algorand one, and Universal Wallet accounts hold Algorand and Ethereum at MetaMask's addresses, in order", async () => {
        const algorandAddress0 = await deriveTestHDAddress(
            0,
            0,
            HD_TEST_MNEMONIC_12,
        )
        const algorandAddress1 = await deriveTestHDAddress(
            0,
            1,
            HD_TEST_MNEMONIC_12,
        )
        server.use(
            mockAccountFastLookup({
                address: ':any',
                response: { account_exists: false },
            }),
            mockIndexerSearchForAccounts(),
            ...evmRpcHandlers({
                rpcUrl: ETHEREUM_RPC_URL,
                responses: {
                    eth_getTransactionCount: params =>
                        [
                            HD_12_ETHEREUM_ADDRESS_0,
                            HD_12_ETHEREUM_ADDRESS_1,
                        ].some(
                            address =>
                                address.toLowerCase() ===
                                String(params[0]).toLowerCase(),
                        )
                            ? '0x2'
                            : '0x0',
                },
            }),
        )

        // The walk the import leaves running derives keys until it ends, so the
        // next test's empty keystore must wait for it.
        const walk = vi.spyOn(
            useAccountsStore.getState(),
            'discoverWalletAccounts',
        )

        await enterTwelveWordSeed(HD_TEST_MNEMONIC_12_WORDS)
        expect(screen.queryByTestId('import_account_word_input_12')).toBeNull()
        fireEvent.click(screen.getByTestId('import_account_import_button'))

        await waitFor(
            () =>
                expect(
                    screen.getByTestId(
                        'import_select_addresses_continue_button',
                    ),
                ).toBeTruthy(),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        const first = screen.getByTestId(
            `import_select_addresses_address_${HD_12_ETHEREUM_ADDRESS_0}`,
        )
        const second = screen.getByTestId(
            `import_select_addresses_address_${HD_12_ETHEREUM_ADDRESS_1}`,
        )
        expect(
            first.compareDocumentPosition(second) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        for (const [evmAddress, algorandAddress] of [
            [HD_12_ETHEREUM_ADDRESS_0, algorandAddress0],
            [HD_12_ETHEREUM_ADDRESS_1, algorandAddress1],
        ]) {
            const evmLine = screen.getByTestId(
                `import_select_addresses_address_${evmAddress}`,
            )
            const algorandLine = screen.getByTestId(
                `import_select_addresses_address_${algorandAddress}`,
            )
            expect(
                evmLine.compareDocumentPosition(algorandLine) &
                    Node.DOCUMENT_POSITION_FOLLOWING,
            ).toBeTruthy()
            expect(
                screen.getByTestId(
                    `import_select_addresses_secondary_note_${algorandAddress}`,
                ),
            ).toBeTruthy()
        }

        fireEvent.click(
            screen.getByTestId('import_select_addresses_continue_button'),
        )
        await waitFor(
            () => expect(useAccountsStore.getState().accounts).toHaveLength(2),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )

        const [account0, account1] = useAccountsStore
            .getState()
            .accounts.toSorted(
                (a, b) => hdIndexOf(a)!.keyIndex - hdIndexOf(b)!.keyIndex,
            )
        expect(account0.custody).toMatchObject({ kind: 'local', seed: 'bip39' })
        expect(hdIndexOf(account0)).toEqual({ account: 0, keyIndex: 0 })
        expect(hdIndexOf(account1)).toEqual({ account: 0, keyIndex: 1 })
        expect(chainAccountOf(account0, 'algorand')?.address).toBe(
            algorandAddress0,
        )
        expect(chainAccountOf(account1, 'algorand')?.address).toBe(
            algorandAddress1,
        )
        expect(chainAccountOf(account0, 'ethereum')?.address).toBe(
            HD_12_ETHEREUM_ADDRESS_0,
        )
        expect(chainAccountOf(account1, 'ethereum')?.address).toBe(
            HD_12_ETHEREUM_ADDRESS_1,
        )
        expect(ownAddressOf(account0)).toBe(HD_12_ETHEREUM_ADDRESS_0)
        expect(ownAddressOf(account1)).toBe(HD_12_ETHEREUM_ADDRESS_1)
        await waitFor(() => expect(walk).toHaveBeenCalledOnce())
        await walk.mock.results[0].value
    })

    it('Given 12 words whose checksum is wrong, when the user taps Recover, then an error toast is raised and nothing is created', async () => {
        server.use(
            mockAccountFastLookup({
                address: ':any',
                response: { account_exists: false },
            }),
            mockIndexerSearchForAccounts(),
        )

        await enterTwelveWordSeed(INVALID_HD_MNEMONIC_12_WORDS)
        fireEvent.click(screen.getByTestId('import_account_import_button'))

        await waitFor(
            () =>
                expect(
                    vi.mocked(Notifier.showNotification),
                ).toHaveBeenCalledWith(
                    expect.objectContaining({
                        title: 'onboarding.import_account.invalid_mnemonic_title',
                        description:
                            'onboarding.import_account.invalid_checksum_body',
                    }),
                ),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
        expect(getKeystoreStore().state.keys).toHaveLength(0)
        expect(
            screen.queryByTestId('import_select_addresses_continue_button'),
        ).toBeNull()
    })

    it('Given the wallet is already in Pera, when the user imports its 12-word seed again, then nothing new is offered, going on to the wallet adds nothing', async () => {
        const algorandAddress0 = await deriveTestHDAddress(
            0,
            0,
            HD_TEST_MNEMONIC_12,
        )
        useAccountsStore.getState().setAccounts([
            {
                id: 'existing-1',
                name: '',
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 0 },
                },
                chains: {
                    algorand: {
                        address: algorandAddress0,
                        keyPairId: 'pre-seeded',
                    },
                },
            },
        ])
        server.use(
            mockAccountFastLookup({
                address: algorandAddress0,
                response: { account_exists: true },
            }),
            mockAccountFastLookup({
                address: ':any',
                response: { account_exists: false },
            }),
            mockIndexerSearchForAccounts(),
            ...evmRpcHandlers({
                rpcUrl: ETHEREUM_RPC_URL,
                responses: { eth_getTransactionCount: () => '0x0' },
            }),
        )

        await enterTwelveWordSeed(HD_TEST_MNEMONIC_12_WORDS)
        fireEvent.click(screen.getByTestId('import_account_import_button'))

        await waitFor(
            () =>
                expect(
                    screen.getByTestId(
                        'import_select_addresses_continue_button',
                    ),
                ).toBeTruthy(),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        // Nothing new to pick: no row is selectable, and the only way on is
        // to go to the wallet.
        expect(
            document.querySelector(
                '[data-testid^="import_select_addresses_item_"]',
            ),
        ).toBeNull()
        expect(
            screen.getByText('onboarding.import_select_addresses.go_to_wallet'),
        ).toBeTruthy()

        fireEvent.click(
            screen.getByTestId('import_select_addresses_continue_button'),
        )
        await waitFor(
            () =>
                expect(useOnboardingStore.getState().isOnboarding).toBe(false),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
    })

    it('Given a 12-word seed imported on Algorand and Ethereum, when the user views it, backs up to cloud and restores on a wiped device, then the same 12 words and the same Algorand and Ethereum accounts come back', async () => {
        useCloudBackupStore.getState().resetState()
        useBackupSyncStateStore.getState().resetState()
        useCloudBackupRestoreDraftStore.getState().resetState()
        useDeviceStore
            .getState()
            .setDeviceID(useNetworkStore.getState().mode, DEVICE_ID)
        await deleteBackupKeys().catch(() => undefined)
        server.use(
            mockAccountFastLookup({
                address: ':any',
                response: { account_exists: false },
            }),
            mockIndexerSearchForAccounts(),
            ...evmRpcHandlers({
                rpcUrl: ETHEREUM_RPC_URL,
                responses: {
                    eth_getTransactionCount: params =>
                        [
                            HD_12_ETHEREUM_ADDRESS_0,
                            HD_12_ETHEREUM_ADDRESS_1,
                        ].some(
                            address =>
                                address.toLowerCase() ===
                                String(params[0]).toLowerCase(),
                        )
                            ? '0x2'
                            : '0x0',
                },
            }),
        )
        await enterTwelveWordSeed(HD_TEST_MNEMONIC_12_WORDS)
        fireEvent.click(screen.getByTestId('import_account_import_button'))
        await waitFor(
            () =>
                expect(
                    screen.getByTestId(
                        'import_select_addresses_continue_button',
                    ),
                ).toBeTruthy(),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        fireEvent.click(
            screen.getByTestId('import_select_addresses_continue_button'),
        )
        await waitFor(
            () => expect(useAccountsStore.getState().accounts).toHaveLength(2),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        const addressesByKeyIndex = () =>
            useAccountsStore
                .getState()
                .accounts.toSorted(
                    (a, b) => hdIndexOf(a)!.keyIndex - hdIndexOf(b)!.keyIndex,
                )
                .map(account => ({
                    algorand: chainAccountOf(account, 'algorand')?.address,
                    ethereum: chainAccountOf(account, 'ethereum')?.address,
                }))
        const imported = addressesByKeyIndex()
        expect(imported[1].ethereum).toBe(HD_12_ETHEREUM_ADDRESS_1)
        cleanup()

        render(<ViewPassphraseHost address={imported[1].algorand!} />)
        await advanceToDisplayedWords()
        expect(readMnemonicWordsFromGrid()).toEqual(HD_TEST_MNEMONIC_12_WORDS)
        cleanup()

        const keys = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })
        await configureBackup(keys)
        const { handlers } = buildSyncHandlers({ backupId: keys.backupId })
        server.use(...handlers)
        await startRealSyncManager().syncNow()

        await wipeDevice()
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
        renderCloudBackupFlow()
        await runRestoreFlow()

        await waitFor(
            () => expect(useAccountsStore.getState().accounts).toHaveLength(2),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        expect(addressesByKeyIndex()).toEqual(imported)
        cleanup()

        render(<ViewPassphraseHost address={imported[1].algorand!} />)
        await advanceToDisplayedWords()
        expect(readMnemonicWordsFromGrid()).toEqual(HD_TEST_MNEMONIC_12_WORDS)
    })
})

const ethereumActivityHandlers = () =>
    evmRpcHandlers({
        rpcUrl: ETHEREUM_RPC_URL,
        responses: {
            eth_getTransactionCount: params =>
                String(params[0]).toLowerCase() ===
                HD_12_ETHEREUM_ADDRESS_0.toLowerCase()
                    ? '0x2'
                    : '0x0',
        },
    })

// Enters through the real scanner: the barcode callback the camera output is
// built with is what a frame hands the screen.
const scanQr = async (rawValue: string) => {
    await waitFor(() =>
        expect(vi.mocked(useBarcodeScannerOutput)).toHaveBeenCalled(),
    )
    const { onBarcodeScanned } = vi.mocked(useBarcodeScannerOutput).mock
        .lastCall![0]
    act(() => onBarcodeScanned([{ rawValue }] as never))
}

const openRecoverFromQr = async () => {
    renderImport()
    fireEvent.click(screen.getByTestId('onboarding_import_account_button'))
    await waitFor(() =>
        screen.getByTestId('import_account_options_see_other_options_button'),
    )
    fireEvent.click(
        screen.getByTestId('import_account_options_see_other_options_button'),
    )
    await waitFor(() =>
        screen.getByTestId('import_account_options_recover_qr_button'),
    )
    fireEvent.click(
        screen.getByTestId('import_account_options_recover_qr_button'),
    )
}

const enteredWords = (count: number): string[] =>
    Array.from(
        { length: count },
        (_, idx) =>
            (
                screen.getByTestId(
                    `import_account_word_input_${idx}`,
                ) as HTMLInputElement
            ).value,
    )

describe('Flow: Onboarding → Recover from a recovery phrase QR', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useOnboardingStore.getState().reset()
        vi.mocked(Notifier.showNotification).mockClear()
        vi.mocked(useBarcodeScannerOutput).mockClear()
        server.use(
            mockAccountFastLookup({
                address: ':any',
                response: { account_exists: false },
            }),
            mockIndexerSearchForAccounts(),
            ...ethereumActivityHandlers(),
        )
    })

    it('Given a QR holding a plain 12-word phrase, when the user scans it and recovers, then the words fill in and the same Universal Wallet account is imported as when typed', async () => {
        // The walk the import leaves running derives keys until it ends, so the
        // next test's empty keystore must wait for it.
        const walk = vi.spyOn(
            useAccountsStore.getState(),
            'discoverWalletAccounts',
        )
        await openRecoverFromQr()
        await scanQr(HD_TEST_MNEMONIC_12)

        await waitFor(() => screen.getByTestId('import_account_word_input_11'))
        expect(screen.queryByTestId('import_account_word_input_12')).toBeNull()
        expect(enteredWords(12)).toEqual(HD_TEST_MNEMONIC_12_WORDS)

        fireEvent.click(screen.getByTestId('import_account_import_button'))
        await waitFor(
            () =>
                expect(
                    screen.getByTestId(
                        'import_select_addresses_continue_button',
                    ),
                ).toBeTruthy(),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        fireEvent.click(
            screen.getByTestId('import_select_addresses_continue_button'),
        )
        await waitFor(
            () =>
                expect(
                    useAccountsStore.getState().accounts.length,
                ).toBeGreaterThan(0),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        const [account] = useAccountsStore.getState().accounts
        expect(account.custody).toMatchObject({ kind: 'local', seed: 'bip39' })
        expect(chainAccountOf(account, 'ethereum')?.address).toBe(
            HD_12_ETHEREUM_ADDRESS_0,
        )
        await waitFor(() => expect(walk).toHaveBeenCalledOnce())
        await walk.mock.results[0].value
    })

    it('Given a QR holding a plain 24-word phrase, when the user scans it, then the 24 words fill in', async () => {
        await openRecoverFromQr()
        await scanQr(HD_TEST_MNEMONIC_24)

        await waitFor(() => screen.getByTestId('import_account_word_input_23'))
        expect(enteredWords(24)).toEqual(HD_TEST_MNEMONIC_24_WORDS)
    })

    it('Given a QR holding a plain 25-word Algorand phrase, when the user scans it and recovers, then it imports as a standalone account', async () => {
        server.use(
            mockAlgodAccountInformation({
                address: ':any',
                response: {},
            }),
        )
        await openRecoverFromQr()
        await scanQr(ALGO25_TEST_MNEMONIC)

        await waitFor(() => screen.getByTestId('import_account_word_input_24'))
        fireEvent.click(screen.getByTestId('import_account_import_button'))

        await waitFor(
            () => expect(useAccountsStore.getState().accounts).toHaveLength(1),
            { timeout: SLOW_WAIT_TIMEOUT_MS },
        )
        const [account] = useAccountsStore.getState().accounts
        expect(account.custody).toMatchObject({ kind: 'local', seed: null })
        expect(chainAccountOf(account, 'algorand')?.address).toBe(
            ALGO25_TEST_ADDRESS,
        )
    })

    it("Given Pera's own recovery link in a QR, when the user scans it, then the words fill in", async () => {
        await openRecoverFromQr()
        await scanQr(
            `perawallet://app/recover-address?mnemonic=${HD_TEST_MNEMONIC_12_WORDS.join(',')}`,
        )

        await waitFor(() => screen.getByTestId('import_account_word_input_11'))
        expect(enteredWords(12)).toEqual(HD_TEST_MNEMONIC_12_WORDS)
    })

    it('Given a QR of 12 words whose checksum is wrong, when the user scans it, then the checksum error is toasted and nothing is entered or imported', async () => {
        await openRecoverFromQr()
        await scanQr(INVALID_HD_MNEMONIC_12_WORDS.join(' '))

        await waitFor(() =>
            expect(vi.mocked(Notifier.showNotification)).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: 'onboarding.add_account.qr_scan_invalid_mnemonic_title',
                    description:
                        'onboarding.add_account.qr_scan_invalid_checksum_body',
                }),
            ),
        )
        expect(screen.queryByTestId('import_account_word_input_0')).toBeNull()
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
        expect(getKeystoreStore().state.keys).toHaveLength(0)
    })
})
