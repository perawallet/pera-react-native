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
} from '@testing-library/react'

import { Notifier } from 'react-native-notifier'

import { render } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { findEnabledByTestId, isElementDisabled } from '@test-utils/rnw'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    BACKUP_ACCESS_DOMAIN,
    entropyChildIdOf,
    mnemonicIndexToWord,
    removeSecret,
    useKMS,
    type HDWalletKeyResult,
} from '@perawallet/wallet-core-kms'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { BackupRestorePassphraseScreen } from '@modules/backup/screens/BackupRestorePassphraseScreen'

import {
    HD_TEST_ADDRESS,
    HD_TEST_MNEMONIC_24_ALT,
    HD_TEST_MNEMONIC_24_INDICES,
    HD_TEST_MNEMONIC_24_WORDS,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'
import { ViewPassphraseHost } from './__fixtures__/viewPassphrase'

// The XHD root (so Algorand signing) is intact, but the entropy record the
// phrase is rebuilt from is gone.
const seedWalletWithoutEntropy = async (): Promise<{
    account: WalletAccount
    rootKeyId: string
}> => {
    const { result: kms } = renderHook(() => useKMS())
    let rootKey: HDWalletKeyResult | null = null
    await act(async () => {
        rootKey = await kms.current.createHDWalletKey({
            mnemonicIndices: HD_TEST_MNEMONIC_24_INDICES!.slice(),
        })
    })
    const rootKeyId = rootKey!.seedKey.id
    const entropyId = entropyChildIdOf(rootKeyId, getKeystoreStore().state.keys)
    expect(entropyId).toBeDefined()
    await act(async () => {
        await removeSecret(entropyId!)
    })

    const account: WalletAccount = {
        id: 'hd-root',
        custody: {
            kind: 'local',
            seed: 'bip39',
            hd: { account: 0, keyIndex: 0 },
        },
        chains: {
            algorand: { address: HD_TEST_ADDRESS, keyPairId: rootKeyId },
        },
        name: 'HD Root',
    }
    useAccountsStore.getState().setAccounts([account])
    useAccountsStore.getState().setSelectedAccountId(account.id)
    return { account, rootKeyId }
}

const readPassphrase = async (rootKeyId: string): Promise<string[]> => {
    const { result: kms } = renderHook(() => useKMS())
    let words: string[] = []
    await act(async () => {
        words = await kms.current.executeWithMnemonic(
            rootKeyId,
            BACKUP_ACCESS_DOMAIN,
            indices => Array.from(indices, mnemonicIndexToWord),
        )
    })
    return words
}

const typePassphrase = async (words: readonly string[]) => {
    await screen.findByTestId('restore_passphrase_word_input_0')
    words.forEach((word, index) => {
        fireEvent.change(
            screen.getByTestId(`restore_passphrase_word_input_${index}`),
            { target: { value: word } },
        )
    })
}

describe('Flow: Restore an unreadable Universal Wallet passphrase', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        await resetTestDatabase()
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        vi.clearAllMocks()
    })

    it('Given a Universal Wallet whose passphrase record is gone, when the user reveals the passphrase, then the sheet offers to restore it instead of a generic error', async () => {
        const { account } = await seedWalletWithoutEntropy()

        render(<ViewPassphraseHost address={addressOf(account)} />)
        fireEvent.click(screen.getByTestId('open_view_passphrase'))
        for (let i = 0; i < 4; i++) {
            fireEvent.click(
                await screen.findByTestId(
                    `passphrase_acknowledge_bottom_sheet_row_${i}`,
                ),
            )
        }
        fireEvent.click(
            await findEnabledByTestId(
                'passphrase_acknowledge_bottom_sheet_reveal',
            ),
        )

        expect(
            await screen.findByTestId(
                'view_passphrase_bottom_sheet_restore',
                {},
                { timeout: 5000 },
            ),
        ).toBeTruthy()
        expect(
            screen.getByText('restore_passphrase.unreadable_title'),
        ).toBeTruthy()
        expect(
            screen.queryByText('view_passphrase.screen.error_title'),
        ).toBeNull()
    })

    it('Given the restore screen, when the user types the wallet’s own passphrase and restores, then the passphrase can be read again', async () => {
        const { account, rootKeyId } = await seedWalletWithoutEntropy()

        renderWithNavigation(
            BackupRestorePassphraseScreen,
            'BackupRestorePassphrase',
            {
                initialParams: {
                    address: addressOf(account),
                    accountId: account.id,
                },
            },
        )
        await typePassphrase(HD_TEST_MNEMONIC_24_WORDS)
        fireEvent.click(await findEnabledByTestId('restore_passphrase_submit'))

        await waitFor(
            () =>
                expect(
                    entropyChildIdOf(rootKeyId, getKeystoreStore().state.keys),
                ).toBeDefined(),
            { timeout: 5000 },
        )
        expect(await readPassphrase(rootKeyId)).toEqual(
            HD_TEST_MNEMONIC_24_WORDS,
        )
        expect(
            vi
                .mocked(Notifier.showNotification)
                .mock.calls.map(([toast]) => toast.title),
        ).toContain('restore_passphrase.screen.success_title')
    })

    it('Given the restore screen, when the user types another wallet’s passphrase, then nothing is saved', async () => {
        const { account, rootKeyId } = await seedWalletWithoutEntropy()

        renderWithNavigation(
            BackupRestorePassphraseScreen,
            'BackupRestorePassphrase',
            {
                initialParams: {
                    address: addressOf(account),
                    accountId: account.id,
                },
            },
        )
        await typePassphrase(HD_TEST_MNEMONIC_24_ALT.split(' '))
        fireEvent.click(await findEnabledByTestId('restore_passphrase_submit'))

        await waitFor(
            () =>
                expect(
                    vi
                        .mocked(Notifier.showNotification)
                        .mock.calls.map(([toast]) => toast.title),
                ).toContain('restore_passphrase.screen.error_title'),
            { timeout: 5000 },
        )
        expect(
            isElementDisabled(screen.getByTestId('restore_passphrase_submit')),
        ).toBe(false)
        expect(
            entropyChildIdOf(rootKeyId, getKeystoreStore().state.keys),
        ).toBeUndefined()
    })
})
