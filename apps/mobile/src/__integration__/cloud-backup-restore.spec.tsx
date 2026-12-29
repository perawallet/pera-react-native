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
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'
import { Notifier } from 'react-native-notifier'
import { File } from 'expo-file-system'
import { server } from '@test-utils/msw-server'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    seedOf,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    buildBackupCredentialsFile,
    deriveBackupKeys,
    persistBackupKeys,
    deleteBackupKeys,
    useCloudBackupContactImport,
    useCloudBackupImport,
    useCloudBackupStore,
    useBackupSyncStateStore,
    useCloudBackupRestoreDraftStore,
    useResolveHdSeedForBackup,
    useMnemonicBackupStore,
    useIsAccountCoveredByCloudBackup,
    useRequiresMnemonicBackup,
    useResolveMnemonicForBackup,
    createBackupSyncStoreSources,
    initializeBackupSyncManager,
    withBackupEncryptionKey,
} from '@perawallet/wallet-core-backup'
import {
    accountRecordItemKey,
    buildRestoreHandlers,
    buildSyncHandlers,
    contactItemKey,
    contactRecordItemKey,
    createItemKeyHasher,
    secretsItemKey,
    type ItemKeyHasher,
} from '@perawallet/wallet-core-backup/test-handlers'
import { useContactsStore } from '@perawallet/wallet-core-contacts'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import {
    useNetworkStore,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

import {
    BACKUP_MNEMONIC,
    BACKUP_SALT,
    confirmRestoreAccounts,
    enterRestoreCredentials,
    renderCloudBackupFlow,
    renderQueryHook,
    seedHDWalletAccounts,
} from './__fixtures__/cloudBackup'
import {
    ALGO25_TEST_ADDRESS,
    ALGO25_TEST_MNEMONIC,
} from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const typeBackupWords = (words: string[]) => {
    words.forEach((word, index) => {
        fireEvent.change(
            screen.getByTestId(`cloud_backup_restore_word_input_${index}`),
            { target: { value: word } },
        )
    })
}

const runRestoreFlow = async () => {
    await enterRestoreCredentials()
    await confirmRestoreAccounts()
}

/** Matches the toast title, not just its presence: the partial-success toast
 *  lands on the overview too. */
const expectRestoreLandedOnOverview = async () => {
    expect(
        await screen.findByTestId('cloud_backup_overview_screen'),
    ).toBeTruthy()
    await waitFor(() => {
        const titles = vi
            .mocked(Notifier.showNotification)
            .mock.calls.map(call => call[0].title)
        expect(titles).toContain('cloud_backup.restore.success')
    })
}

/** The pair a pushed Algo25 account leaves behind. */
const algo25BackupItems = (hashAddress: ItemKeyHasher) => [
    {
        key: accountRecordItemKey(hashAddress(ALGO25_TEST_ADDRESS)),
        plaintext: JSON.stringify({
            formatVersion: 2,
            customName: 'Restored',
            updatedAt: 1,
            chains: [
                {
                    chain: 'algorand',
                    type: 'algo25',
                    address: ALGO25_TEST_ADDRESS,
                },
            ],
        }),
    },
    {
        key: secretsItemKey(hashAddress(ALGO25_TEST_ADDRESS)),
        plaintext: JSON.stringify({
            type: 'algo25',
            mnemonic: ALGO25_TEST_MNEMONIC,
            address: ALGO25_TEST_ADDRESS,
        }),
    },
]

// A restore never writes a manual-backup mark: the restored account reads as
// backed up only while the restored Cloud Backup covers it.
const expectRestoredCoveredByCloudBackup = (account: WalletAccount): void => {
    expect(useMnemonicBackupStore.getState().isBackedUp(seedOf(account))).toBe(
        false,
    )
    const { result: requires } = renderHook(() =>
        useRequiresMnemonicBackup(account),
    )
    expect(requires.current).toBe(true)
    const { result: covered } = renderHook(() =>
        useIsAccountCoveredByCloudBackup(account),
    )
    expect(covered.current).toBe(true)

    const configured = useCloudBackupStore.getState()
    act(() => {
        useCloudBackupStore.getState().resetState()
    })
    expect(covered.current).toBe(false)
    act(() => {
        useCloudBackupStore.setState(configured)
    })
}

describe('Flow: Cloud backup → Restore', () => {
    beforeEach(async () => {
        resetTestKeystore()
        useMnemonicBackupStore.getState().resetState()
        useAccountsStore.getState().setAccounts([])
        useContactsStore.getState().resetState()
        useCloudBackupStore.getState().resetState()
        useBackupSyncStateStore.getState().resetState()
        useCloudBackupRestoreDraftStore.getState().resetState()
        // Restore reads the device id for the active network; without it the
        // hook bails to onError('UNKNOWN') before pulling anything.
        useDeviceStore
            .getState()
            .setDeviceID(useNetworkStore.getState().mode, 'test-device-id')
        await deleteBackupKeys().catch(() => undefined)
        vi.mocked(Notifier.showNotification).mockClear()
        vi.mocked(File.pickFileAsync).mockReset()
    })

    it('Given a valid backup passphrase and encryption key, when the user restores, then the encrypted Algo25 account is decrypted and imported into the wallet', async () => {
        const { backupId, encryptionKey, itemKey } = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })

        server.use(
            ...buildRestoreHandlers({
                backupId,
                encryptionKey,
                items: algo25BackupItems(createItemKeyHasher(itemKey)),
            }),
        )

        renderCloudBackupFlow()
        await runRestoreFlow()

        await waitFor(
            () => {
                expect(
                    useAccountsStore
                        .getState()
                        .accounts.some(
                            a => addressOf(a) === ALGO25_TEST_ADDRESS,
                        ),
                ).toBe(true)
            },
            { timeout: 10_000 },
        )

        // `isConfigured` flips only after import + name update complete.
        await waitFor(() => {
            expect(useCloudBackupStore.getState().isConfigured()).toBe(true)
        })
        // Typed by the user, so both credentials count as held.
        expect(useCloudBackupStore.getState().credentialsConfirmed).toBe(true)

        const restored = useAccountsStore
            .getState()
            .accounts.find(a => addressOf(a) === ALGO25_TEST_ADDRESS)
        expect(restored?.custody).toEqual({ kind: 'local', seed: null })
        expect(restored?.name).toBe('Restored')
        expectRestoredCoveredByCloudBackup(restored!)

        // The restore has to hand the sync engine the versions the server
        // holds. Tracking an item at 0 offers it as new, the server refuses
        // the write, and no delta ever follows to correct it.
        const syncState = useBackupSyncStateStore.getState().syncState
        expect(syncState).not.toBeNull()
        const tracked = Object.values(syncState?.items ?? {})
        expect(tracked.length).toBeGreaterThan(0)
        expect(tracked.every(item => item.knownVer > 0)).toBe(true)

        await expectRestoreLandedOnOverview()
    })

    it('Given a backup was configured on this device meanwhile, when the user restores another, then it is refused and the configured keys are kept', async () => {
        const { backupId, encryptionKey, itemKey } = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })
        server.use(
            ...buildRestoreHandlers({
                backupId,
                encryptionKey,
                items: algo25BackupItems(createItemKeyHasher(itemKey)),
            }),
        )
        const configuredKey = new Uint8Array(32).fill(9)

        renderCloudBackupFlow()
        await enterRestoreCredentials()
        await screen.findByTestId('cloud_backup_restore_accounts_button')

        await persistBackupKeys({
            encryptionKey: configuredKey.slice(),
            authSecretKey: new Uint8Array(64).fill(4),
            itemKey: new Uint8Array(32).fill(6),
            mnemonic: BACKUP_MNEMONIC,
        })
        act(() => {
            useCloudBackupStore.getState().setConfigured({
                backupId: 'did:pera:configured',
                salt: BACKUP_SALT,
                deviceId: 'test-device-id',
                credentialsConfirmed: true,
            })
        })
        await confirmRestoreAccounts()

        await waitFor(() => {
            const titles = vi
                .mocked(Notifier.showNotification)
                .mock.calls.map(call => call[0].title)
            expect(titles).toContain(
                'onboarding.import_account_options.cloud_backup_already_enabled_title',
            )
        })
        expect(useCloudBackupStore.getState().backupId).toBe(
            'did:pera:configured',
        )
        expect(
            await withBackupEncryptionKey(bytes => Array.from(bytes)),
        ).toEqual(Array.from(configuredKey))
        expect(useAccountsStore.getState().accounts).toHaveLength(0)
    })

    it('Given an HD backup (hdWallet items + an hdSeed secret), when the user restores, then the seed is reconstructed and all HD accounts are imported', async () => {
        const { backupId, encryptionKey, authSecretKey, itemKey } =
            await deriveBackupKeys({
                mnemonic: BACKUP_MNEMONIC,
                salt: BACKUP_SALT,
            })
        const hashAddress = createItemKeyHasher(itemKey)

        // Restore out of what a real push wrote: a hand-written fixture
        // would keep passing against a payload shape nothing produces.
        const { first, second } = await seedHDWalletAccounts()
        await persistBackupKeys({
            encryptionKey,
            authSecretKey,
            itemKey,
            mnemonic: BACKUP_MNEMONIC,
        })
        useCloudBackupStore.getState().setConfigured({
            backupId,
            salt: BACKUP_SALT,
            deviceId: 'test-device-id',
            credentialsConfirmed: true,
        })

        const { handlers, getItem } = buildSyncHandlers({ backupId })
        server.use(...handlers)

        const importHook = renderQueryHook(() =>
            useCloudBackupImport(useSelectedScope(ALGORAND_CHAIN_ID)),
        )
        const hdHook = renderQueryHook(() =>
            useResolveHdSeedForBackup(ALGORAND_CHAIN_ID),
        )
        const contactImportHook = renderQueryHook(() =>
            useCloudBackupContactImport(),
        )
        const mnemonicHook = renderQueryHook(() =>
            useResolveMnemonicForBackup(ALGORAND_CHAIN_ID),
        )
        await initializeBackupSyncManager({
            chainId: ALGORAND_CHAIN_ID,
            sources: createBackupSyncStoreSources(ALGORAND_CHAIN_ID),
            importAccounts: importHook.current.importAccounts,
            importContacts: contactImportHook.current.importContacts,
            resolveMnemonic: mnemonicHook.current,
            resolveHd: hdHook.current,
            isLocked: () => false,
            listPasskeys: async () => [],
            importPasskeys: async () => ({
                imported: 0,
                skipped: [],
                failed: [],
            }),
            subscribePasskeyChanges: () => () => {},
        }).syncNow()

        // One record per HD account, keyed by its seed position
        // (test-handlers doesn't re-export the record key builder).
        expect(
            getItem(
                accountRecordItemKey(hashAddress(`${addressOf(first)}/0/0`)),
            ),
        ).toBeDefined()
        expect(
            getItem(secretsItemKey(hashAddress(addressOf(first)))),
        ).toBeDefined()

        // Wipe the device; the fake backend keeps what was pushed.
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useCloudBackupStore.getState().resetState()
        useBackupSyncStateStore.getState().resetState()
        await deleteBackupKeys().catch(() => undefined)

        renderCloudBackupFlow()
        await runRestoreFlow()

        await waitFor(
            () => {
                const addresses = useAccountsStore
                    .getState()
                    .accounts.map(a => addressOf(a))
                expect(addresses).toContain(addressOf(first))
                expect(addresses).toContain(addressOf(second))
            },
            { timeout: 10_000 },
        )

        await waitFor(() => {
            expect(useCloudBackupStore.getState().isConfigured()).toBe(true)
        })

        const accounts = useAccountsStore.getState().accounts
        const restoredFirst = accounts.find(
            a => addressOf(a) === addressOf(first),
        )
        const restoredSecond = accounts.find(
            a => addressOf(a) === addressOf(second),
        )
        expect(restoredFirst?.custody).toMatchObject({
            kind: 'local',
            seed: 'bip39',
        })
        expect(restoredSecond?.custody).toMatchObject({
            kind: 'local',
            seed: 'bip39',
        })
        expect(restoredFirst?.name).toBe('HD First')
        expect(restoredSecond?.name).toBe('HD Second')
        expectRestoredCoveredByCloudBackup(restoredFirst!)
        expectRestoredCoveredByCloudBackup(restoredSecond!)

        expect(useBackupSyncStateStore.getState().syncState).not.toBeNull()
        await expectRestoreLandedOnOverview()
    })

    // The restore is the only path that can deliver them: it seeds
    // `lastSyncedSeq` from the manifest, so no later delta mentions an item
    // that was already in the backup when this device joined.
    it('Given a backup holding contacts, when the user restores, then the contacts are on the device', async () => {
        const { backupId, encryptionKey, itemKey } = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })
        const hashAddress = createItemKeyHasher(itemKey)
        const contactKey = contactItemKey(hashAddress('CONTACT_A'))

        server.use(
            ...buildRestoreHandlers({
                backupId,
                encryptionKey,
                items: [
                    ...algo25BackupItems(hashAddress),
                    {
                        key: contactKey,
                        plaintext: JSON.stringify({
                            address: 'CONTACT_A',
                            name: 'Alice',
                            updatedAt: 1,
                        }),
                    },
                ],
            }),
        )

        renderCloudBackupFlow()
        await runRestoreFlow()

        await waitFor(
            () => {
                expect(useContactsStore.getState().contacts).toEqual([
                    {
                        id: 'algorand:CONTACT_A',
                        addresses: { algorand: 'CONTACT_A' },
                        name: 'Alice',
                    },
                ])
            },
            { timeout: 10_000 },
        )

        // Tracked at the server's version, so the first sync after the
        // restore does not offer it back as new.
        await waitFor(() => {
            const item =
                useBackupSyncStateStore.getState().syncState?.items[contactKey]
            expect(item?.knownVer).toBeGreaterThan(0)
        })
        await expectRestoreLandedOnOverview()
    })

    it('Given a backup holding a contact record, when the user restores, then the contact is on the device with every address', async () => {
        const { backupId, encryptionKey, itemKey } = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })
        const hashAddress = createItemKeyHasher(itemKey)

        server.use(
            ...buildRestoreHandlers({
                backupId,
                encryptionKey,
                items: [
                    ...algo25BackupItems(hashAddress),
                    {
                        key: contactRecordItemKey(hashAddress('id-A')),
                        plaintext: JSON.stringify({
                            formatVersion: 1,
                            id: 'id-A',
                            name: 'Alice',
                            updatedAt: 1,
                            addresses: [
                                { family: 'algorand', address: 'CONTACT_A' },
                                { family: 'evm', address: '0xA11CE' },
                            ],
                        }),
                    },
                ],
            }),
        )

        renderCloudBackupFlow()
        await runRestoreFlow()

        await waitFor(
            () => {
                expect(useContactsStore.getState().contacts).toEqual([
                    {
                        id: 'id-A',
                        addresses: { algorand: 'CONTACT_A', evm: '0xA11CE' },
                        name: 'Alice',
                    },
                ])
            },
            { timeout: 10_000 },
        )
        await expectRestoreLandedOnOverview()
    })

    it('Given an encryption key file saved on the device, when the user imports it and types the passphrase, then the key screen shows the imported key and the backup restores from it', async () => {
        const { backupId, encryptionKey, itemKey } = await deriveBackupKeys({
            mnemonic: BACKUP_MNEMONIC,
            salt: BACKUP_SALT,
        })
        server.use(
            ...buildRestoreHandlers({
                backupId,
                encryptionKey,
                items: algo25BackupItems(createItemKeyHasher(itemKey)),
            }),
        )
        vi.mocked(File.pickFileAsync).mockResolvedValueOnce({
            canceled: false,
            result: {
                size: buildBackupCredentialsFile(BACKUP_SALT).length,
                text: async () => buildBackupCredentialsFile(BACKUP_SALT),
            },
        } as never)

        renderCloudBackupFlow()
        fireEvent.click(screen.getByTestId('cloud_backup_restore_option'))
        fireEvent.click(
            await screen.findByTestId('cloud_backup_restore_sheet_device'),
        )

        await waitFor(() =>
            screen.getByTestId('cloud_backup_restore_word_input_0'),
        )
        typeBackupWords(BACKUP_MNEMONIC)
        fireEvent.click(
            screen.getByTestId('cloud_backup_restore_passphrase_continue'),
        )

        const keyInput = await screen.findByTestId(
            'cloud_backup_restore_key_input',
        )
        expect((keyInput as HTMLInputElement).value).toBe(BACKUP_SALT)
        fireEvent.click(screen.getByTestId('cloud_backup_restore_key_button'))
        await confirmRestoreAccounts()

        await waitFor(
            () => {
                expect(
                    useAccountsStore
                        .getState()
                        .accounts.some(
                            a => addressOf(a) === ALGO25_TEST_ADDRESS,
                        ),
                ).toBe(true)
            },
            { timeout: 10_000 },
        )
        await expectRestoreLandedOnOverview()
    })

    it('Given an encryption key pasted cut short, when the user presses Restore, then the key screen says the key is incomplete and nothing is restored', async () => {
        renderCloudBackupFlow()
        fireEvent.click(screen.getByTestId('cloud_backup_restore_option'))
        fireEvent.click(
            await screen.findByTestId('cloud_backup_restore_sheet_manual'),
        )
        await waitFor(() =>
            screen.getByTestId('cloud_backup_restore_word_input_0'),
        )
        typeBackupWords(BACKUP_MNEMONIC)
        fireEvent.click(
            screen.getByTestId('cloud_backup_restore_passphrase_continue'),
        )

        fireEvent.change(
            await screen.findByTestId('cloud_backup_restore_key_input'),
            { target: { value: BACKUP_SALT.slice(0, 16) } },
        )
        fireEvent.click(screen.getByTestId('cloud_backup_restore_key_button'))

        expect(
            (await screen.findByTestId('cloud_backup_restore_key_error'))
                .textContent,
        ).toBe('cloud_backup.restore.error_invalid_encryption_key')
        expect(await withBackupEncryptionKey(() => true)).toBeNull()
        expect(useAccountsStore.getState().accounts).toEqual([])
    })
})
