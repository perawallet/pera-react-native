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

import { renderHook, act } from '@testing-library/react'
import {
    CloudBackupRestoreError,
    createBackupSyncSender,
    parseBackupSyncQr,
    type BackupSyncReceiver,
} from '@perawallet/wallet-core-backup'

vi.mock('@utils/accountFunnel', () => ({ accountFunnel: { failed: vi.fn() } }))

// The pairing sessions under test are real, sealing and opening included.
vi.unmock('@perawallet/wallet-core-kms')

const {
    receivers,
    restoreMock,
    setMnemonicMock,
    clearDraftMock,
    showToastMock,
    navigateMock,
    requirePinMock,
    scannerNotifier,
} = vi.hoisted(() => ({
    receivers: [] as BackupSyncReceiver[],
    restoreMock: vi.fn(),
    setMnemonicMock: vi.fn(),
    clearDraftMock: vi.fn(),
    showToastMock: vi.fn(),
    navigateMock: vi.fn(),
    requirePinMock: vi.fn(),
    scannerNotifier: { current: null as unknown },
}))

let restoreCallbacks: {
    onSuccess: () => void
    onError: (error: unknown) => void
}

vi.mock('@perawallet/wallet-core-backup', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-backup')>()
    return {
        ...actual,
        createBackupSyncReceiver: (raw: string) => {
            const session = actual.createBackupSyncReceiver(raw)
            vi.spyOn(session, 'dispose')
            receivers.push(session)
            return session
        },
        useCloudBackupRestoreDraftStore: (
            selector: (state: unknown) => unknown,
        ) =>
            selector({
                setMnemonic: setMnemonicMock,
                clearDraft: clearDraftMock,
            }),
        usePrepareCloudBackupRestoreMutation: (
            options: typeof restoreCallbacks,
        ) => {
            restoreCallbacks = options
            return { mutate: restoreMock, isPending: false }
        },
    }
})
vi.mock('@components/QRScannerView', () => ({ scannerNotifier }))
vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: navigateMock }),
}))
vi.mock('@hooks/useNavigationLock', () => ({
    useNavigationLock: () => ({ allowProgrammaticNavigation: () => {} }),
}))
vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: requirePinMock,
    }),
}))
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: showToastMock }),
}))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, options?: unknown) =>
            options ? `${key}:${JSON.stringify(options)}` : key,
    }),
}))

import { useCloudBackupRestoreScanScreen } from '../useCloudBackupRestoreScanScreen'

const SALT = 'q311Z4ReDNWpMVuH8XdvSw=='
const ARGON2ID = {
    timeCost: 3,
    memoryCost: 256,
    parallelism: 1,
    outputLength: 32,
}
const restartScanning = vi.fn()

const renderScanScreen = () =>
    renderHook(() => useCloudBackupRestoreScanScreen())
type Screen = ReturnType<typeof renderScanScreen>['result']

const scan = async (result: Screen, raw: string) => {
    act(() => result.current.handleOpenScanner())
    await act(() => result.current.handleScanned(raw, restartScanning))
}

const requestOf = (result: Screen): string => {
    const { step } = result.current
    if (step.name !== 'request') throw new Error(`on step ${step.name}`)
    return step.qr
}

/** Runs the exchange up to the check step, with the old device confirmed. */
const reachCheckStep = async (result: Screen) => {
    const sender = createBackupSyncSender()
    await scan(result, sender.offer)
    const code = sender.receiveRequest(requestOf(result))
    act(() => result.current.handleEnterCode())
    act(() => result.current.handleCodeComplete(code))
    const { step } = result.current
    if (step.name !== 'check') throw new Error(`on step ${step.name}`)
    expect(sender.confirmCheckCode(step.checkCode)).toBe('confirmed')
    return {
        sender,
        reply: sender.sealReply({
            mnemonic: 'w1 w2 w3',
            backupSalt: SALT,
        }),
    }
}

describe('useCloudBackupRestoreScanScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        receivers.length = 0
        scannerNotifier.current = null
        requirePinMock.mockResolvedValue(true)
    })

    test('keeps the camera closed until the user asks for it, so the instructions are readable', () => {
        const { result } = renderScanScreen()

        expect(result.current.step).toEqual({ name: 'start' })
        expect(result.current.isScannerVisible).toBe(false)

        act(() => result.current.handleOpenScanner())
        expect(result.current.isScannerVisible).toBe(true)

        act(() => result.current.handleCloseScanner())
        expect(result.current.isScannerVisible).toBe(false)
    })

    test('toasts over the live camera and keeps scanning for a non-backup QR', async () => {
        const notifier = { showNotification: vi.fn() }
        scannerNotifier.current = notifier
        const { result } = renderScanScreen()

        await scan(result, 'junk')

        expect(showToastMock).toHaveBeenCalledWith(
            {
                title: 'cloud_backup.restore_scan.invalid_qr_title',
                body: 'cloud_backup.restore_scan.invalid_qr_body',
                type: 'error',
            },
            { notifier },
        )
        expect(restartScanning).toHaveBeenCalled()
        expect(result.current.isScannerVisible).toBe(true)
        expect(result.current.step).toEqual({ name: 'start' })
    })

    test('asks to update the other device for a version 1 QR, without asking for a code', async () => {
        const { result } = renderScanScreen()
        const released = JSON.stringify({
            v: 1,
            t: 'backup-sync',
            kdf: { salt: SALT },
            payload: 'c2VhbGVk',
        })

        await scan(result, released)

        expect(showToastMock).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'cloud_backup.restore_scan.outdated_version_title',
                body: 'cloud_backup.restore_scan.outdated_version_body',
            }),
            expect.anything(),
        )
        expect(result.current.step).toEqual({ name: 'start' })
        expect(requirePinMock).not.toHaveBeenCalled()
    })

    test('answers an offer with a request and closes the camera', async () => {
        const { result } = renderScanScreen()

        await scan(result, createBackupSyncSender().offer)

        expect(parseBackupSyncQr(requestOf(result)).step).toBe('request')
        expect(result.current.isScannerVisible).toBe(false)
    })

    test('verifies the PIN, then writes the phrase before restoring with the sealed salt and config', async () => {
        const { result } = renderScanScreen()
        const { reply } = await reachCheckStep(result)

        await scan(result, reply)

        expect(result.current.isScannerVisible).toBe(false)
        expect(requirePinMock).toHaveBeenCalledTimes(1)
        expect(setMnemonicMock).toHaveBeenCalledWith(['w1', 'w2', 'w3'])
        expect(restoreMock).toHaveBeenCalledWith({
            salt: SALT,
            argon2id: ARGON2ID,
            credentialsConfirmed: false,
        })
        expect(setMnemonicMock.mock.invocationCallOrder[0]).toBeLessThan(
            restoreMock.mock.invocationCallOrder[0]!,
        )
    })

    test('neither keeps the phrase nor restores when the PIN is not verified', async () => {
        requirePinMock.mockResolvedValue(false)
        const { result } = renderScanScreen()
        const { reply } = await reachCheckStep(result)

        await scan(result, reply)

        expect(setMnemonicMock).not.toHaveBeenCalled()
        expect(restoreMock).not.toHaveBeenCalled()
        expect(result.current.step.name).toBe('check')
    })

    test('opens the same reply again after a restore fails', async () => {
        const { result } = renderScanScreen()
        const { reply } = await reachCheckStep(result)
        await scan(result, reply)
        act(() =>
            restoreCallbacks.onError(new CloudBackupRestoreError('UNKNOWN')),
        )

        await scan(result, reply)

        expect(restoreMock).toHaveBeenCalledTimes(2)
        expect(receivers[0]!.dispose).not.toHaveBeenCalled()
    })

    test('keeps scanning on the check step for a QR that is not the reply', async () => {
        const { result } = renderScanScreen()
        await reachCheckStep(result)

        await scan(result, 'junk')

        expect(restartScanning).toHaveBeenCalled()
        expect(result.current.isScannerVisible).toBe(true)
        expect(result.current.step.name).toBe('check')
    })

    test('starts over with new keys when the check step scans an offer', async () => {
        const { result } = renderScanScreen()
        await reachCheckStep(result)

        await scan(result, createBackupSyncSender().offer)

        expect(result.current.step.name).toBe('request')
        expect(receivers).toHaveLength(2)
        expect(receivers[0]!.dispose).toHaveBeenCalled()
    })

    test('lets the code be entered again from the check step', async () => {
        const { result } = renderScanScreen()
        await reachCheckStep(result)

        act(() => result.current.handleEnterCode())

        expect(result.current.step).toEqual({ name: 'code' })
    })

    test('goes back to the start on restart', async () => {
        const { result } = renderScanScreen()
        await scan(result, createBackupSyncSender().offer)

        act(() => result.current.handleRestart())

        expect(result.current.step).toEqual({ name: 'start' })
        expect(receivers[0]!.dispose).toHaveBeenCalled()
    })

    test('disposes the session and clears the draft on unmount', async () => {
        const { result, unmount } = renderScanScreen()
        await scan(result, createBackupSyncSender().offer)
        expect(clearDraftMock).not.toHaveBeenCalled()

        unmount()

        expect(receivers[0]!.dispose).toHaveBeenCalled()
        expect(clearDraftMock).toHaveBeenCalled()
    })

    test('opens the account choice once the backup is downloaded', () => {
        renderScanScreen()

        act(() => restoreCallbacks.onSuccess())

        expect(navigateMock).toHaveBeenCalledWith(
            'CloudBackupRestoreSelectAccounts',
        )
        expect(clearDraftMock).not.toHaveBeenCalled()
    })

    test('reports a failed restore by category and stays on the screen', () => {
        renderScanScreen()

        act(() =>
            restoreCallbacks.onError(new CloudBackupRestoreError('NOT_FOUND')),
        )

        expect(showToastMock).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'cloud_backup.restore.error_not_found',
                type: 'error',
            }),
        )
        expect(navigateMock).not.toHaveBeenCalled()
    })
})
