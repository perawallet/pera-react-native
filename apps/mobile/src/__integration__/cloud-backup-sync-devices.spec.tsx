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

// Flow: adding a device to a cloud backup over QR codes. The other device is a
// real pairing session driven from the test, so both screens have to speak the
// protocol, not just each other.

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { server } from '@test-utils/msw-server'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    createBackupSyncReceiver,
    createBackupSyncSender,
    deleteBackupKeys,
    deriveBackupKeys,
    useBackupSyncStateStore,
    useCloudBackupRestoreDraftStore,
    useCloudBackupRestoreSessionStore,
    useCloudBackupStore,
} from '@perawallet/wallet-core-backup'
import { buildSyncHandlers } from '@perawallet/wallet-core-backup/test-handlers'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { useDeviceStore } from '@perawallet/wallet-core-device'

import { CloudBackupRestoreScanScreen } from '@modules/cloud-backup/screens/CloudBackupRestoreScanScreen'
import { CloudBackupSyncDevicesScreen } from '@modules/cloud-backup/screens/CloudBackupSyncDevicesScreen'

import {
    BACKUP_MNEMONIC,
    BACKUP_SALT,
    configureBackup,
    DEVICE_ID,
    restoreFlowScreens,
    seedAlgo25Account,
    startRealSyncManager,
    wipeDevice,
} from './__fixtures__/cloudBackup'
import {
    PIN_FLOW_TEST_TIMEOUT_MS,
    SLOW_WAIT_TIMEOUT_MS,
} from './__fixtures__/timeouts'

const camera = vi.hoisted(() => ({
    onSuccess: null as
        | null
        | ((raw: string, restartScanning: () => void) => void),
}))

vi.mock('@components/QRScannerView', () => ({
    QRScannerView: (props: {
        isVisible: boolean
        onSuccess: (raw: string, restartScanning: () => void) => void
    }) => {
        camera.onSuccess = props.isVisible ? props.onSuccess : null
        return null
    },
    scannerNotifier: { current: null },
}))

const press = (testID: string) => fireEvent.click(screen.getByTestId(testID))

const scan = async (buttonTestID: string, raw: string) => {
    press(buttonTestID)
    await act(async () => camera.onSuccess?.(raw, () => {}))
}

const shownQr = (): string =>
    screen.getByTestId('QRCode').getAttribute('value')!

const shownCode = async (testID: string): Promise<string> =>
    (await screen.findByTestId(testID)).textContent!.replace(' ', '')

const typeCode = (code: string) => {
    for (const digit of code) press(`numpad_key_${digit}`)
}

const backupKeys = () =>
    deriveBackupKeys({ mnemonic: BACKUP_MNEMONIC, salt: BACKUP_SALT })

describe(
    'Flow: Cloud backup → Sync with other devices',
    { timeout: PIN_FLOW_TEST_TIMEOUT_MS },
    () => {
        beforeAll(async () => {
            await setupTestDatabase()
        })

        afterAll(async () => {
            await teardownTestDatabase()
        })

        beforeEach(async () => {
            await resetTestDatabase()
            resetTestKeystore()
            camera.onSuccess = null
            useAccountsStore.getState().setAccounts([])
            useCloudBackupStore.getState().resetState()
            useBackupSyncStateStore.getState().resetState()
            useCloudBackupRestoreDraftStore.getState().resetState()
            useCloudBackupRestoreSessionStore.getState().resetState()
            useDeviceStore
                .getState()
                .setDeviceID(useNetworkStore.getState().mode, DEVICE_ID)
            await deleteBackupKeys().catch(() => undefined)
        })

        it('Given a device with a backup, when it scans a new device and the check codes match, then its last QR gives that device the phrase', async () => {
            await configureBackup(await backupKeys())
            renderWithNavigation(
                CloudBackupSyncDevicesScreen,
                'CloudBackupSyncDevices',
            )

            await screen.findByTestId('QRCode')
            const receiver = createBackupSyncReceiver(shownQr())
            await scan('cloud_backup_sync_scan_button', receiver.request)

            const code = await shownCode('cloud_backup_sync_code')
            typeCode(receiver.enterCode(code))

            await screen.findByTestId(
                'cloud_backup_sync_done_button',
                {},
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
            expect(receiver.openReply(shownQr())).toMatchObject({
                mnemonic: BACKUP_MNEMONIC.join(' '),
                backupSalt: BACKUP_SALT,
            })
        })

        it('Given a new device, when it completes the exchange with the old one, then it reaches the account choice', async () => {
            const keys = await backupKeys()
            server.use(
                ...buildSyncHandlers({ backupId: keys.backupId }).handlers,
            )
            await seedAlgo25Account()
            await configureBackup(keys)
            await startRealSyncManager().syncNow()
            await wipeDevice()
            const sender = createBackupSyncSender()
            renderWithNavigation(
                CloudBackupRestoreScanScreen,
                'CloudBackupRestoreScan',
                { additionalScreens: restoreFlowScreens },
            )

            await scan('cloud_backup_restore_scan_button', sender.offer)
            const code = sender.receiveRequest(shownQr())
            press('cloud_backup_restore_enter_code_button')
            typeCode(code)

            const checkCode = await shownCode('cloud_backup_restore_check_code')
            expect(sender.confirmCheckCode(checkCode)).toBe('confirmed')
            await scan(
                'cloud_backup_restore_scan_reply_button',
                sender.sealReply({
                    mnemonic: BACKUP_MNEMONIC.join(' '),
                    backupSalt: BACKUP_SALT,
                }),
            )

            await waitFor(
                () =>
                    screen.getByTestId('cloud_backup_restore_accounts_button'),
                { timeout: SLOW_WAIT_TIMEOUT_MS },
            )
        })
    },
)
