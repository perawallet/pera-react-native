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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import * as Clipboard from 'expo-clipboard'
import { Notifier } from 'react-native-notifier'

// The mute-notifications flow below now re-registers the whole
// device via `useDevice().registerDevice` instead of a per-account PATCH, so
// it reaches `getProvider().deviceInfo.getAppVersion()`. The default driver
// mock in vitest.setup.ts predates that payload (its `deviceInfo` stub only
// exposes `getVersion`) — unmock it (and the platform contract it runs
// against) to route `getProvider()` through the real
// in-memory driver at test-utils/platform-driver-test.ts. Mirrors
// migration-inbox.spec.tsx.
vi.unmock('@perawallet/wallet-extension-platform-driver')
vi.unmock('@perawallet/wallet-extension-platform')

import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useCardSessionStore } from '@perawallet/wallet-core-card'
import {
    useDeviceStore,
    type DeviceRegistrationRequest,
} from '@perawallet/wallet-core-device'
import { useKMS, type Algo25KeyResult } from '@perawallet/wallet-core-kms'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import {
    useNotificationPreferences,
    useNotificationsStore,
} from '@perawallet/wallet-core-messages'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { AccountMenu } from '@modules/accounts/components/AccountMenu/AccountMenu'
import { AccountSelection } from '@modules/accounts'
import { AccountOptionsContent } from '@modules/accounts/components/AccountOptionsContent'
import { useBottomSheet } from '@modules/bottom-sheet'

// Pera Card is gated behind a remote-config feature flag; enable it so the
// account-switcher card row renders in these flows.
vi.mock('@hooks/useIsPeraCardEnabled', () => ({
    useIsPeraCardEnabled: () => true,
}))

// Production opens the account-options sheet through `requestBottomSheet`
// (see useAccountOverview.openAccountOptions). Mirror that here so the
// content mounts inside a real BottomSheetHost — the content reads
// `useBottomSheetResult` from the host's context, so an inline render
// would throw. The BottomSheetManager itself is provided by TestProviders
// (apps/mobile/src/test-utils/render.tsx), mirroring production's
// app-root wiring.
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

import {
    findEnabledByTestId,
    isElementDisabled,
    longPress,
    queryPressableByText,
    waitPastDoublePressGuard,
} from '@test-utils/rnw'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC_INDICES,
    HD_TEST_ADDRESS,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const CARD_SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const ACCOUNT_A: WalletAccount = {
    id: 'a-1',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: ALGO25_TEST_ADDRESS, keyPairId: 'a-key' } },
    name: 'Trading',
}

const ACCOUNT_B: WalletAccount = {
    id: 'b-1',
    custody: { kind: 'watch' },
    chains: { algorand: { address: HD_TEST_ADDRESS } },
    name: 'Cold backup',
}

// i18n falls back to the key string under the integration setup, so buttons
// are matched by key. (Several remove-flow buttons don't carry testids.)
const tapButtonByLabel = (i18nKey: string) => {
    const button = queryPressableByText(i18nKey)
    if (!button) {
        throw new Error(`Button not found for label "${i18nKey}"`)
    }
    fireEvent.click(button)
}

// The top actions are round buttons whose label sits outside the pressable.
const tapOption = (id: string) => {
    fireEvent.click(screen.getByTestId(`account_option_${id}`))
}

describe('Flow: Account management', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useNotificationsStore.getState().resetState()
        vi.mocked(Notifier.showNotification).mockClear()
        vi.mocked(Clipboard.setStringAsync).mockClear()
        // Other tests in this file (rename, remove) also piggyback a
        // best-effort device PUT once a device id is registered — leave the
        // store at its ambient "no device" default here so they're unaffected.
        // The notification-mute test below seeds its own device id locally.
        useDeviceStore.getState().resetState()
    })

    afterEach(() => {
        useAccountsStore.getState().setAccounts([])
        // Reset the card session so an activated state doesn't leak into other
        // tests (it flips the Pera Card row between its activate/connected forms).
        useCardSessionStore.getState().setAuthenticated(CARD_SCOPE, false)
        useDeviceStore.getState().resetState()
        useRemoteConfigStore.getState().resetState()
    })

    it('Given two accounts with the first selected, when the user taps the second in the account menu, then the selected address switches', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        const handleSelected = vi.fn()
        const noop = () => {}
        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={handleSelected}
                    onAddAccount={noop}
                    onOpenSort={noop}
                />
            ),
            'AccountMenuHost',
        )

        fireEvent.click(
            screen.getByTestId(`account_switcher_row_${addressOf(ACCOUNT_B)}`),
        )

        await waitFor(() => {
            expect(useAccountsStore.getState().selectedAccountId).toBe(
                ACCOUNT_B.id,
            )
        })
        // The host also fires the onSelected callback so callers (e.g.
        // bottom-sheet host) can dismiss themselves.
        expect(handleSelected).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACCOUNT_B.id }),
        )
    })

    it('Given two accounts in the account menu, when the user long-presses a row, then its address is copied and the selection is untouched', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        const noop = () => {}
        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={noop}
                    onAddAccount={noop}
                    onOpenSort={noop}
                />
            ),
            'AccountMenuHost',
        )

        await longPress(
            screen.getByTestId(`account_switcher_row_${addressOf(ACCOUNT_B)}`),
        )

        await waitFor(() => {
            expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
                addressOf(ACCOUNT_B),
            )
        })
        expect(useAccountsStore.getState().selectedAccountId).toBe(ACCOUNT_A.id)
    })

    it('Given the account header trigger, when the user long-presses it, then the selected account address is copied', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(() => <AccountSelection />, 'AccountSelectionHost')

        await longPress(screen.getByTestId('account_selection_button'))

        await waitFor(() => {
            expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
                addressOf(ACCOUNT_A),
            )
        })
    })

    it('Given two accounts and the watch account selected, when the user removes it via the options sheet, then it is gone from the store and the other account is selected', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_B.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_B} />,
            'AccountOptionsHost',
        )

        // Open the destructive remove option in the management section.
        // Watch accounts skip the backup warning and go straight to the
        // confirmation sheet.
        tapOption('remove-account')

        // Tap "Confirm remove" in the confirmation sheet.
        await waitFor(() => tapButtonByLabel('account_options.remove_confirm'))

        await waitFor(() => {
            expect(useAccountsStore.getState().accounts).toHaveLength(1)
        })
        expect(useAccountsStore.getState().accounts[0].id).toBe(ACCOUNT_A.id)
        // setAccounts re-points selectedAccountAddress to the first
        // remaining account when the previously selected one is gone.
        expect(useAccountsStore.getState().selectedAccountId).toBe(ACCOUNT_A.id)
    })

    it('Given a Ledger account imported without an id, when the user removes it via the options sheet, then it is gone from the store and sibling accounts from the same device stay', async () => {
        // Hardware accounts from the Ledger pairing flow carry no `id`
        // (they are deduped by address). Removal must not silently no-op
        // for them while still showing the success toast.
        const ledgerAccount = (
            address: string,
            accountIndex: number,
            name: string,
        ): WalletAccount => ({
            id: `hw-ledger-${accountIndex}`,
            custody: {
                kind: 'hardware',
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'nano-x-1',
                    deviceName: 'Ledger Nano X',
                    transportType: 'ble',
                },
                accountIndex: accountIndex,
            },
            chains: { algorand: { address } },
            name,
        })
        const ledgerA = ledgerAccount(ALGO25_TEST_ADDRESS, 0, 'Ledger 1')
        const ledgerB = ledgerAccount(HD_TEST_ADDRESS, 1, 'Ledger 2')
        useAccountsStore.getState().setAccounts([ledgerA, ledgerB])
        useAccountsStore.getState().setSelectedAccountId(ledgerA.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ledgerA} />,
            'AccountOptionsHost',
        )

        // Hardware accounts hold no local key material, so the
        // backup-warning gate is skipped — straight to the confirm.
        tapOption('remove-account')

        await waitFor(() => tapButtonByLabel('account_options.remove_confirm'))

        await waitFor(() => {
            expect(useAccountsStore.getState().accounts).toHaveLength(1)
        })
        // The sibling from the same device (same deviceId, different
        // address) must survive the removal.
        expect(addressOf(useAccountsStore.getState().accounts[0])).toBe(
            addressOf(ledgerB),
        )
    })

    it('Given an algo25 account with real keystore keys, when the user removes it, then the backup-warning gate appears, the account is removed, and the keystore key plus its `-seed` sibling are wiped (no orphans)', async () => {
        // Mint a real algo25 key from the pinned mnemonic so the
        // keystore actually has both the root key and its `-seed`
        // sibling — the production removal path strips both, so we
        // need both present to assert they end up gone.
        const { result: kms } = renderHook(() => useKMS())
        let key: Algo25KeyResult | null = null
        await act(async () => {
            key = await kms.current.createAlgo25Key({
                mnemonicIndices: ALGO25_TEST_MNEMONIC_INDICES,
            })
            expect(key).not.toBeNull()
        })
        const seedKeyId = key!.seedKey.id ?? ''
        const childKeyId = key!.signKeyId
        // Sanity: both keystore entries are present before removal —
        // the seed and the ed25519 signing child committed alongside.
        const keysBefore = getKeystoreStore().state.keys.map(k => k.id)
        expect(keysBefore).toContain(seedKeyId)
        expect(keysBefore).toContain(childKeyId)

        // Account.keyPairId references the derived ed25519 child key;
        // the seed is reachable via the child's metadata.parentKeyId.
        const algo25Account: WalletAccount = {
            id: 'signer-1',
            custody: { kind: 'local', seed: null },
            chains: {
                algorand: {
                    address: ALGO25_TEST_ADDRESS,
                    keyPairId: childKeyId,
                },
            },
            name: 'Signing account',
        }
        // Watch account stays in the list so the post-removal
        // "select fallback" branch fires and we can sanity-check
        // it.
        useAccountsStore.getState().setAccounts([algo25Account, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(algo25Account.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={algo25Account} />,
            'AccountOptionsHost',
        )

        tapOption('remove-account')

        // Algo25 accounts have signing keys → the production flow
        // routes through `BackupWarningBottomSheet` first (so the
        // user can't accidentally orphan a non-backed-up key).
        // Confirm the gate is showing, then continue past it.
        await waitFor(() =>
            tapButtonByLabel('account_options.backup_warning_continue'),
        )

        // The confirm view reuses the gate's button.
        await waitPastDoublePressGuard()
        await waitFor(() => tapButtonByLabel('account_options.remove_confirm'))

        await waitFor(() => {
            expect(useAccountsStore.getState().accounts).toHaveLength(1)
        })
        expect(useAccountsStore.getState().accounts[0].id).toBe(ACCOUNT_B.id)
        expect(useAccountsStore.getState().selectedAccountId).toBe(ACCOUNT_B.id)

        // Both the seed and its ed25519 signing child are gone — the
        // removal path follows the child up to its parent seed and
        // sweeps both. Leaving the seed behind would be a security
        // bug (it carries the mnemonic-recoverable bytes, so an
        // attacker could re-import the supposedly-deleted account).
        const keysAfter = getKeystoreStore().state.keys.map(k => k.id)
        expect(keysAfter).not.toContain(seedKeyId)
        expect(keysAfter).not.toContain(childKeyId)
    })

    it('Given another account is rekeyed to this one, when the user removes it, then confirm waits for the on-chain check and the notice says so', async () => {
        let answer = () => {}
        const answered = new Promise<void>(resolve => {
            answer = resolve
        })
        server.use(
            http.get('*/v2/accounts', async () => {
                await answered
                return HttpResponse.json({
                    'current-round': 1,
                    accounts: [{ address: HD_TEST_ADDRESS }],
                })
            }),
        )
        useAccountsStore.getState().setAccounts([ACCOUNT_A])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )
        tapOption('remove-account')
        await waitFor(() =>
            tapButtonByLabel('account_options.backup_warning_continue'),
        )

        const confirmId = 'remove_account_confirm_button'
        const noticeId = 'remove_account_dependents_notice'
        expect(isElementDisabled(await screen.findByTestId(confirmId))).toBe(
            true,
        )
        expect(screen.getByTestId(noticeId).textContent).toContain(
            'account_options.remove_dependents_checking_title',
        )

        answer()

        await findEnabledByTestId(confirmId)
        expect(screen.getByTestId(noticeId).textContent).toContain(
            'account_options.remove_dependents_title',
        )
    })

    it('Given cloud backup is enabled, when the removal backup-warning gate appears, then the copy names Cloud Backup alongside the passphrase and Ledger', async () => {
        useRemoteConfigStore
            .getState()
            .setConfigOverride('enable_cloud_backup', true)
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        tapOption('remove-account')

        await waitFor(() => {
            expect(
                screen.getByText(
                    'account_options.backup_warning_message_with_cloud_backup',
                ),
            ).toBeTruthy()
        })
    })

    it('Given cloud backup is disabled, when the removal backup-warning gate appears, then the copy stays on the passphrase-and-Ledger wording', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        tapOption('remove-account')

        await waitFor(() => {
            expect(
                screen.getByText('account_options.backup_warning_message'),
            ).toBeTruthy()
        })
    })

    it('Given an account whose notifications are enabled, when the user taps "mute notifications" in the options sheet, then the address is added to the notification-disabled list', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)
        // v3 has no per-account route: `useAccountNotificationToggle`
        // re-registers the whole device via `useDevice().registerDevice`
        // instead. Seed a known device id (both networks, since the test
        // env's default network isn't pinned here) so the registration
        // reuses it rather than minting a new one; the shared afterEach
        // resets it for other tests.
        useDeviceStore.getState().setDeviceID('live', 'test-device-id')
        useDeviceStore.getState().setDeviceID('developer', 'test-device-id')
        // Sanity: notifications are enabled by default — we want to
        // observe the toggle flipping a fresh account, not the
        // recovery from a prior disabled state.
        const { result: notifBefore } = renderHook(() =>
            useNotificationPreferences(),
        )
        expect(notifBefore.current.disabledAccounts).toEqual([])

        // The toggle genuinely re-registers the device, so mock it here
        // rather than letting the request escape to the real network. Captures the payload too, so this
        // pins the real guarantee: the right account and status are
        // actually sent, not just the local store flip.
        let deviceBody: DeviceRegistrationRequest | undefined
        server.use(
            http.post('*/api/v4/devices/', async ({ request }) => {
                deviceBody = (await request.json()) as DeviceRegistrationRequest
                return HttpResponse.json({ id: 'test-device-id' })
            }),
        )

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        // Initial label is the "mute" form because notifications are
        // currently enabled. After the tap, the production hook flips
        // the entry into `notificationDisabledAccounts` and the toast
        // is shown via Notifier.
        tapOption('toggle-notifications')

        const { result: notifAfter } = renderHook(() =>
            useNotificationPreferences(),
        )
        await waitFor(() => {
            expect(
                notifAfter.current.isAccountEnabled(addressOf(ACCOUNT_A)),
            ).toBe(false)
        })
        // The non-selected account is unaffected — confirms we
        // didn't accidentally globally mute.
        expect(notifAfter.current.isAccountEnabled(addressOf(ACCOUNT_B))).toBe(
            true,
        )

        // The hook also fires a toast so the user gets feedback —
        // assert a toast with the muted-state title was shown. We match
        // by title rather than asserting on the *last* call: toasts
        // dispatch on real-timer setTimeouts, so a delayed toast from a
        // prior test can land here and isn't necessarily the most recent
        // call.
        await waitFor(() => {
            const titles = vi
                .mocked(Notifier.showNotification)
                .mock.calls.map(call => call[0].title)
            expect(titles).toContain('account_options.notifications_muted')
        })

        // The success toast only fires after the registration resolves,
        // so by this point the request has already landed — confirm the
        // v3 body carried the correct `receive_notifications` flag for
        // each account: disabled for the one just muted, still enabled
        // for the untouched sibling.
        expect(deviceBody?.accounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    address: addressOf(ACCOUNT_A),
                    receive_notifications: false,
                }),
                expect.objectContaining({
                    address: addressOf(ACCOUNT_B),
                    receive_notifications: true,
                }),
            ]),
        )
    })

    it('Given an account in the options sheet, when the user taps copy on the Algorand row, then the address is written to the clipboard', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        fireEvent.click(screen.getByTestId('account_network_algorand_copy'))

        // useClipboard.copyToClipboard awaits Clipboard.setStringAsync
        // before the toast fires. Wait for the call rather than
        // asserting synchronously.
        await waitFor(() => {
            expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
                addressOf(ACCOUNT_A),
            )
        })
    })

    it('Given an account in the options sheet, when the user renames it, then the new name is persisted', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        tapOption('rename-account')

        await waitFor(() => screen.getByTestId('rename_account_input'))
        fireEvent.change(screen.getByTestId('rename_account_input'), {
            target: { value: 'Long-term hold' },
        })
        fireEvent.click(screen.getByTestId('rename_account_save_button'))

        await waitFor(() => {
            const updated = useAccountsStore
                .getState()
                .accounts.find(a => a.id === ACCOUNT_A.id)
            expect(updated?.name).toBe('Long-term hold')
        })
    })

    it('Given another account with the same name, when the user renames an account to it in other case, then the name-taken message shows and the name is not saved', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        renderWithNavigation(
            () => <AccountOptionsHost account={ACCOUNT_A} />,
            'AccountOptionsHost',
        )

        tapOption('rename-account')

        await waitFor(() => screen.getByTestId('rename_account_input'))
        fireEvent.change(screen.getByTestId('rename_account_input'), {
            target: { value: '  cold BACKUP ' },
        })
        fireEvent.click(screen.getByTestId('rename_account_save_button'))

        await waitFor(() => {
            expect(screen.getByText('account_info.name_taken')).toBeTruthy()
        })
        expect(
            useAccountsStore
                .getState()
                .accounts.find(a => a.id === ACCOUNT_A.id)?.name,
        ).toBe('Trading')
    })

    it('Given two accounts that share a name, when the account menu opens, then each row shows its short address', () => {
        const twin: WalletAccount = {
            ...ACCOUNT_A,
            id: 'a-2',
            chains: {
                algorand: { address: HD_TEST_ADDRESS, keyPairId: 'a2-key' },
            },
        }
        useAccountsStore.getState().setAccounts([ACCOUNT_A, twin])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        const noop = () => {}
        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={noop}
                    onAddAccount={noop}
                    onOpenSort={noop}
                />
            ),
            'AccountMenuHost',
        )

        const { truncate } = addressCodecs.get(ALGORAND_CHAIN_ID)
        expect(screen.getByText(truncate(ALGO25_TEST_ADDRESS))).toBeTruthy()
        expect(screen.getByText(truncate(HD_TEST_ADDRESS))).toBeTruthy()
    })

    it('Given two accounts with different names, when the account menu opens, then rows show no address under the name', () => {
        const other: WalletAccount = {
            ...ACCOUNT_A,
            id: 'a-2',
            name: 'Savings',
            chains: {
                algorand: { address: HD_TEST_ADDRESS, keyPairId: 'a2-key' },
            },
        }
        useAccountsStore.getState().setAccounts([ACCOUNT_A, other])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)

        const noop = () => {}
        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={noop}
                    onAddAccount={noop}
                    onOpenSort={noop}
                />
            ),
            'AccountMenuHost',
        )

        const { truncate } = addressCodecs.get(ALGORAND_CHAIN_ID)
        expect(screen.queryByText(truncate(ALGO25_TEST_ADDRESS))).toBeNull()
        expect(screen.queryByText(truncate(HD_TEST_ADDRESS))).toBeNull()
    })

    it('Given showPeraCardActivation, when the Pera Card Activate button is tapped, then the row renders and the activate intent fires', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)
        const handlePeraCardActivate = vi.fn()

        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={vi.fn()}
                    onAddAccount={() => {}}
                    onOpenSort={() => {}}
                    onPeraCardActivate={handlePeraCardActivate}
                    showPeraCardActivation
                />
            ),
            'AccountMenuHost',
        )

        // i18n falls back to the raw key under the integration setup, so
        // match the title/button keys directly.
        await waitFor(() => {
            expect(screen.getByText('peraCard.account_item.title')).toBeTruthy()
        })

        tapButtonByLabel('peraCard.account_item.activate')

        // The intent fires so the host can close the menu sheet and
        // navigate to the Pera Card intro.
        expect(handlePeraCardActivate).toHaveBeenCalledTimes(1)
    })

    it('Given an activated card session, when the connected Pera Card row is tapped, then the open intent fires', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
        useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)
        // An authenticated card session renders the connected (tappable)
        // row instead of the dashed Activate CTA.
        useCardSessionStore.getState().setAuthenticated(CARD_SCOPE, true)
        const handlePeraCardOpen = vi.fn()

        renderWithNavigation(
            () => (
                <AccountMenu
                    onSelected={vi.fn()}
                    onAddAccount={() => {}}
                    onOpenSort={() => {}}
                    onPeraCardOpen={handlePeraCardOpen}
                    showPeraCardActivation
                />
            ),
            'AccountMenuHost',
        )

        const row = await screen.findByTestId('pera_card_connected_row')
        fireEvent.click(row)

        expect(handlePeraCardOpen).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['ACTIVE', '•••• 8533'],
        ['FROZEN', 'peraCard.account_item.status_frozen'],
    ])(
        'Given an activated card session and a %s card, when the account menu opens, then the connected row shows %s',
        async (status, expectedLabel) => {
            useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])
            useAccountsStore.getState().setSelectedAccountId(ACCOUNT_A.id)
            useCardSessionStore.getState().setAuthenticated(CARD_SCOPE, true)
            server.use(
                http.get('*/v1/card/status', () =>
                    HttpResponse.json({
                        id: 'card_1',
                        panLast4: '8533',
                        status,
                        type: 'VIRTUAL',
                        orderedAt: '2026-06-23T09:39:30.771Z',
                    }),
                ),
            )

            renderWithNavigation(
                () => (
                    <AccountMenu
                        onSelected={vi.fn()}
                        onAddAccount={() => {}}
                        onOpenSort={() => {}}
                        showPeraCardActivation
                    />
                ),
                'AccountMenuHost',
            )

            const label = await screen.findByTestId(
                'pera_card_connected_row_status',
            )
            expect(label.textContent).toBe(expectedLabel)
        },
    )
})
