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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    act,
    createQueryClientWrapper,
    fireEvent,
    render,
    renderHook,
    screen,
    waitFor,
} from '@test-utils/render'
import {
    chainAccountOf,
    FOUND_ACCOUNTS_SNOOZE_MS,
    reconcileAccountsAndKeys,
    rehydrateAccountsStore,
    seedOf,
    useAccountRecoveryStore,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
    useRemoveAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { keyDerivations } from '@perawallet/wallet-core-chain-contract'
import {
    kmsCore,
    SIGNING_ACCESS_DOMAIN,
    useKMS,
} from '@perawallet/wallet-core-kms'
import { quarantineKeyFor } from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { FoundWalletsScreen } from '@modules/account-recovery/routes'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
    HD_TEST_MNEMONIC_24_INDICES,
} from './__fixtures__/onboarding'

const ACCOUNTS_STORE_KEY = 'accounts-store'
const ALGO25_NAME = 'Savings'
const HD_NAME = 'Trading'

const addressOnAlgorand = (account: WalletAccount): string | undefined =>
    chainAccountOf(account, 'algorand')?.address

const mintAlgo25Account = async (name: string): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    let signKeyId = ''
    await act(async () => {
        const key = await kms.current.createAlgo25Key({
            mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
        })
        expect(key).not.toBeNull()
        signKeyId = key!.signKeyId
    })
    const account: WalletAccount = {
        id: 'algo25-account',
        name,
        custody: { kind: 'local', seed: null },
        chains: {
            algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: signKeyId },
        },
    }
    useAccountsStore.getState().setAccounts([account])
    return account
}

const mintHdAccount = async (name: string): Promise<WalletAccount> => {
    const { result: kms } = renderHook(() => useKMS())
    let seedId = ''
    await act(async () => {
        const created = await kms.current.createHDWalletKey({
            mnemonicIndices: HD_TEST_MNEMONIC_24_INDICES,
        })
        expect(created).not.toBeNull()
        seedId = created!.seedKey.id
    })
    return useAccountsStore
        .getState()
        .addChainAccount(seedId, 'algorand', { account: 0, keyIndex: 0 }, name)
}

// What a quarantined accounts blob looks like: the stored value, kept byte for byte.
const writeQuarantinedAccounts = (accounts: WalletAccount[]): string => {
    const raw = JSON.stringify({
        state: {
            accounts,
            selectedAccountId: null,
            sortMode: 'manual',
            manualAccountOrder: accounts.map(({ id }) => id),
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
            authorities: {},
            unscopedAuthorities: {},
            connectionRevokedThrough: {},
            preservedRecords: [],
        },
        version: 7,
    })
    getProvider().keyValueStorage.setItem(
        quarantineKeyFor(ACCOUNTS_STORE_KEY),
        JSON.stringify([
            {
                reason: 'migrate-failed',
                storedVersion: 7,
                codeVersion: 7,
                quarantinedAt: 1,
                raw,
            },
        ]),
    )
    return getProvider().keyValueStorage.getItem(
        quarantineKeyFor(ACCOUNTS_STORE_KEY),
    ) as string
}

describe('Flow: wallets found on this device', () => {
    beforeEach(async () => {
        resetTestKeystore()
        getProvider().keyValueStorage.removeItem(
            quarantineKeyFor(ACCOUNTS_STORE_KEY),
        )
        await rehydrateAccountsStore()
        useAccountsStore.getState().resetState()
        useAccountRecoveryStore.getState().resetState()
        useAccountRemovalTombstoneStore.getState().resetState()
        useFoundAccountDeclinesStore.getState().resetState()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        useAccountsStore.getState().resetState()
        useAccountRecoveryStore.getState().resetState()
        useAccountRemovalTombstoneStore.getState().resetState()
        useFoundAccountDeclinesStore.getState().resetState()
    })

    // The extension shows the offer in place of its navigators, outside any container.
    it('Given found accounts and no navigator, when the user restores them, then they are held', async () => {
        await mintHdAccount(HD_NAME)
        useAccountsStore.getState().resetState()
        await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })

        render(<FoundWalletsScreen />)
        fireEvent.click(screen.getByTestId('found_wallets_restore_button'))

        await waitFor(() =>
            expect(useAccountsStore.getState().accounts).toHaveLength(1),
        )
    })

    it('Given a scan left the key of an unused address of a wallet in the list, when the app boots, then the address is not offered and its key stays on the device', async () => {
        const hd = await mintHdAccount(HD_NAME)
        const { keyPairId } = await keyDerivations
            .get('algorand')
            .deriveAccount(kmsCore, seedOf(hd)!, 0, 1, {
                scheme: getProvider().chains.get('algorand').descriptor.signing
                    .schemes[0],
                networkId: 'mainnet',
            })

        const reconciliation = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(reconciliation?.foundAccounts).toEqual([])
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toContain(
            keyPairId,
        )
    })

    it('Given the accounts store was reset with the keys intact, when the user restores the wallets found on the device, then each account is back under its old name and still signs, and the quarantined blob is untouched', async () => {
        const algo25 = await mintAlgo25Account(ALGO25_NAME)
        const hd = await mintHdAccount(HD_NAME)
        // The ordering the user had, which differs from the keystore's.
        const quarantined = writeQuarantinedAccounts([
            { ...hd, name: HD_NAME },
            { ...algo25, name: ALGO25_NAME },
        ])
        useAccountsStore.getState().resetState()
        expect(useAccountsStore.getState().accounts).toEqual([])

        const reconciliation = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(reconciliation?.foundAccounts).toHaveLength(2)
        renderWithNavigation(FoundWalletsScreen, 'FoundWallets')
        expect(await screen.findByText(HD_NAME)).toBeTruthy()
        expect(screen.getByText(ALGO25_NAME)).toBeTruthy()

        fireEvent.click(screen.getByTestId('found_wallets_restore_button'))

        await waitFor(() =>
            expect(useAccountsStore.getState().accounts).toHaveLength(2),
        )
        const restored = useAccountsStore.getState().accounts
        expect(restored.map(({ name }) => name)).toEqual([HD_NAME, ALGO25_NAME])
        expect(restored.map(addressOnAlgorand)).toEqual([
            HD_TEST_ADDRESS,
            ALGO25_TEST_ADDRESS,
        ])
        for (const account of restored) {
            const keyPairId = chainAccountOf(account, 'algorand')!.keyPairId!
            const signature = await kmsCore.sign(
                keyPairId,
                new Uint8Array([1, 2, 3]),
                SIGNING_ACCESS_DOMAIN,
            )
            expect(signature).toHaveLength(64)
        }
        expect(
            getProvider().keyValueStorage.getItem(
                quarantineKeyFor(ACCOUNTS_STORE_KEY),
            ),
        ).toBe(quarantined)
        expect(useAccountRecoveryStore.getState().foundAccounts).toEqual([])
    })

    it('Given a removal cut short before its key was deleted, when the accounts store is later reset and the app boots, then the removed account is not offered and its key is deleted', async () => {
        const algo25 = await mintAlgo25Account(ALGO25_NAME)
        const keyPairId = chainAccountOf(algo25, 'algorand')!.keyPairId!
        const keyStore = getProvider().key.store
        const remove = vi
            .spyOn(keyStore, 'remove')
            .mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useRemoveAccount(), {
            wrapper: createQueryClientWrapper(),
        })

        await act(async () => {
            await result.current(algo25.id)
        })

        expect(remove).toHaveBeenCalled()
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toContain(
            keyPairId,
        )
        expect(
            useAccountRemovalTombstoneStore.getState().tombstones,
        ).toHaveLength(1)

        useAccountsStore.getState().resetState()
        const reconciliation = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(reconciliation?.foundAccounts).toEqual([])
        expect(reconciliation?.finishedRemovalCount).toBe(1)
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).not.toContain(
            keyPairId,
        )
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
    })
    it("Given a wallet found on the device, when the user taps Not now and later Don't show again, then it is hidden on the next launches, back after the snooze, gone for good after the decline, and its key stays on the device", async () => {
        const algo25 = await mintAlgo25Account(ALGO25_NAME)
        const keyPairId = chainAccountOf(algo25, 'algorand')!.keyPairId!
        useAccountsStore.getState().resetState()
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
        const boot = () =>
            reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })
        const offeredCount = () =>
            useAccountRecoveryStore.getState().foundAccounts.length

        await boot()
        expect(offeredCount()).toBe(1)
        const view = renderWithNavigation(FoundWalletsScreen, 'FoundWallets')
        fireEvent.click(
            await screen.findByTestId('found_wallets_not_now_button'),
        )
        expect(offeredCount()).toBe(0)
        view.unmount()

        await boot()
        expect(offeredCount()).toBe(0)

        now.mockReturnValue(1_800_000_000_000 + FOUND_ACCOUNTS_SNOOZE_MS)
        await boot()
        expect(offeredCount()).toBe(1)
        renderWithNavigation(FoundWalletsScreen, 'FoundWallets')
        fireEvent.click(
            await screen.findByTestId('found_wallets_do_not_show_again_button'),
        )
        expect(offeredCount()).toBe(0)

        now.mockReturnValue(1_800_000_000_000 + 100 * FOUND_ACCOUNTS_SNOOZE_MS)
        await boot()
        expect(offeredCount()).toBe(0)
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toContain(
            keyPairId,
        )
    })
})
