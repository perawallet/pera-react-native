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

import { act, renderHook } from '@testing-library/react'
import {
    createBackupSyncReceiver,
    parseBackupSyncQr,
    type BackupSyncSender,
} from '@perawallet/wallet-core-backup'

// The pairing sessions under test are real, sealing and opening included.
vi.unmock('@perawallet/wallet-core-kms')

const {
    pinGate,
    store,
    senders,
    withIndicesMock,
    goBackMock,
    showToastMock,
    errorToastMock,
    showErrorMock,
    finishCameraTabMock,
    preventCaptureMock,
    scannerNotifier,
} = vi.hoisted(() => ({
    pinGate: { isResolved: true },
    store: { salt: null as string | null },
    senders: [] as BackupSyncSender[],
    withIndicesMock: vi.fn(),
    goBackMock: vi.fn(),
    showToastMock: vi.fn(),
    errorToastMock: vi.fn(),
    showErrorMock: vi.fn(),
    finishCameraTabMock: vi.fn(),
    preventCaptureMock: vi.fn(),
    scannerNotifier: { current: null as unknown },
}))

vi.mock('@perawallet/wallet-core-backup', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-backup')>()
    return {
        ...actual,
        createBackupSyncSender: () => {
            const session = actual.createBackupSyncSender()
            vi.spyOn(session, 'dispose')
            senders.push(session)
            return session
        },
        useCloudBackupStore: (selector: (state: typeof store) => unknown) =>
            selector(store),
        withBackupMnemonicIndices: withIndicesMock,
    }
})
vi.mock('@react-navigation/native', () => {
    const navigation = { goBack: goBackMock }
    return { useNavigation: () => navigation }
})
vi.mock('@modules/security', () => ({
    usePinGatedScreen: () => pinGate.isResolved,
}))
vi.mock('@components/QRScannerView', () => ({ scannerNotifier }))
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        showToast: showToastMock,
        errorToast: errorToastMock,
    }),
}))
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: showErrorMock }),
}))
vi.mock('@hooks/useFinishCameraTab', () => ({
    useFinishCameraTab: () => ({ finishCameraTab: finishCameraTabMock }),
}))
vi.mock('@hooks/usePreventScreenCapture', () => ({
    usePreventScreenCapture: preventCaptureMock,
}))
vi.mock('@hooks/useLanguage', () => {
    const t = (key: string) => key
    return { useLanguage: () => ({ t }) }
})

import { useCloudBackupSyncDevicesScreen } from '../useCloudBackupSyncDevicesScreen'

const SALT = 'q311Z4ReDNWpMVuH8XdvSw=='
const restartScanning = vi.fn()

const renderSender = () => renderHook(() => useCloudBackupSyncDevicesScreen())
type Sender = ReturnType<typeof renderSender>['result']

const qrOf = (result: Sender): string => {
    const { step } = result.current
    if (step?.name !== 'offer' && step?.name !== 'reply') {
        throw new Error(`no QR on step ${step?.name}`)
    }
    return step.qr
}

const scan = (result: Sender, raw: string) => {
    act(() => result.current.handleOpenScanner())
    act(() => result.current.handleScanSuccess(raw, restartScanning))
}

/** Scans a new device's request and returns what that device would show. */
const scanNewDevice = (result: Sender) => {
    const receiver = createBackupSyncReceiver(qrOf(result))
    scan(result, receiver.request)
    const { step } = result.current
    if (step?.name !== 'code') throw new Error('no code shown')
    return { receiver, checkCode: receiver.enterCode(step.code) }
}

const wrongCodeFor = (checkCode: string): string =>
    String((Number(checkCode) + 1) % 1_000_000).padStart(6, '0')

const enter = (result: Sender, checkCode: string) =>
    act(() => result.current.handleCheckCode(checkCode))

describe('useCloudBackupSyncDevicesScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        senders.length = 0
        pinGate.isResolved = true
        store.salt = SALT
        scannerNotifier.current = null
        withIndicesMock.mockImplementation(
            async (handler: (indices: Uint16Array) => unknown) =>
                handler(new Uint16Array([0, 1, 2])),
        )
    })

    test('starts nothing before the PIN is verified', () => {
        pinGate.isResolved = false

        const { result } = renderSender()

        expect(result.current.step).toBeNull()
        expect(senders).toHaveLength(0)
        expect(withIndicesMock).not.toHaveBeenCalled()
    })

    test('blocks screen capture while mounted', () => {
        renderSender()

        expect(preventCaptureMock).toHaveBeenCalledWith(
            'cloud-backup-sync-devices',
        )
    })

    test('shows an offer once the PIN is verified', () => {
        const { result } = renderSender()

        expect(parseBackupSyncQr(qrOf(result)).step).toBe('offer')
    })

    test('goes back when there is no backup salt', () => {
        store.salt = null

        const { result, rerender } = renderSender()
        rerender()

        expect(showErrorMock).toHaveBeenCalledWith(
            expect.any(Error),
            'cloud_backup.sync_devices.error',
        )
        expect(goBackMock).toHaveBeenCalledTimes(1)
        expect(result.current.step).toBeNull()
    })

    test('closes the scanner and shows a code for the scanned request', () => {
        const { result } = renderSender()

        scanNewDevice(result)

        expect(result.current.isScannerVisible).toBe(false)
        expect(result.current.step).toEqual({
            name: 'code',
            code: expect.stringMatching(/^\d{6}$/),
        })
    })

    test('reads the phrase only once the check code matches', async () => {
        const { result } = renderSender()
        const { receiver, checkCode } = scanNewDevice(result)
        expect(withIndicesMock).not.toHaveBeenCalled()

        await enter(result, checkCode)

        expect(withIndicesMock).toHaveBeenCalledTimes(1)
        expect(result.current.step?.name).toBe('reply')
        expect(receiver.openReply(qrOf(result))).toMatchObject({
            mnemonic: 'abandon ability able',
            backupSalt: SALT,
        })
    })

    test('lets a mistyped check code be entered again', async () => {
        const { result } = renderSender()
        const { checkCode } = scanNewDevice(result)

        await enter(result, wrongCodeFor(checkCode))

        expect(result.current.hasCodeError).toBe(true)
        expect(result.current.step?.name).toBe('code')
        expect(errorToastMock).toHaveBeenCalledWith(
            'cloud_backup.sync_devices.mismatch_title',
            'cloud_backup.sync_devices.code_error',
        )
        expect(withIndicesMock).not.toHaveBeenCalled()

        act(() => result.current.handleCodeErrorShown())
        expect(result.current.hasCodeError).toBe(false)

        await enter(result, checkCode)
        expect(result.current.step?.name).toBe('reply')
    })

    test('stops at a mismatch after three wrong codes, then starts over', async () => {
        const { result } = renderSender()
        const firstOffer = qrOf(result)
        const { checkCode } = scanNewDevice(result)

        for (let attempt = 0; attempt < 3; attempt++) {
            await enter(result, wrongCodeFor(checkCode))
        }

        expect(result.current.step).toEqual({ name: 'mismatch' })
        expect(withIndicesMock).not.toHaveBeenCalled()

        act(() => result.current.handleRestart())

        expect(result.current.hasCodeError).toBe(false)
        expect(qrOf(result)).not.toBe(firstOffer)
    })

    test('keeps scanning after an unrelated QR', () => {
        const notifier = { showNotification: vi.fn() }
        scannerNotifier.current = notifier
        const { result } = renderSender()

        scan(result, 'junk')

        expect(showToastMock).toHaveBeenCalledWith(
            expect.objectContaining({
                body: 'cloud_backup.sync_devices.invalid_request_body',
            }),
            { notifier },
        )
        expect(restartScanning).toHaveBeenCalled()
        expect(result.current.isScannerVisible).toBe(true)
        expect(result.current.step?.name).toBe('offer')

        act(() => result.current.handleCloseScanner())
        expect(result.current.isScannerVisible).toBe(false)
    })

    test('says a request for an abandoned offer is from another attempt', () => {
        const { result } = renderSender()
        const abandoned = createBackupSyncReceiver(qrOf(result))
        scanNewDevice(result)
        act(() => result.current.handleRestart())

        scan(result, abandoned.request)

        expect(showToastMock).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'cloud_backup.sync_devices.wrong_attempt_title',
            }),
            expect.anything(),
        )
        expect(result.current.step?.name).toBe('offer')
    })

    test.each([
        ['there is no stored phrase', () => Promise.resolve(null)],
        ['the keystore read fails', () => Promise.reject(new Error('boom'))],
    ])('goes back when %s', async (_, read) => {
        withIndicesMock.mockImplementation(read)
        const { result } = renderSender()
        const { checkCode } = scanNewDevice(result)

        await enter(result, checkCode)

        expect(showErrorMock).toHaveBeenCalledWith(
            expect.any(Error),
            'cloud_backup.sync_devices.error',
        )
        expect(goBackMock).toHaveBeenCalledTimes(1)
        expect(result.current.step?.name).toBe('code')
    })

    test('stays quiet when the user starts over while the phrase is being read', async () => {
        let release = () => {}
        withIndicesMock.mockImplementation(
            (handler: (indices: Uint16Array) => unknown) =>
                new Promise((resolve, reject) => {
                    release = () => {
                        try {
                            resolve(handler(new Uint16Array([0, 1, 2])))
                        } catch (error) {
                            reject(error)
                        }
                    }
                }),
        )
        const { result } = renderSender()
        const { checkCode } = scanNewDevice(result)
        let pending: Promise<void> = Promise.resolve()
        act(() => {
            pending = result.current.handleCheckCode(checkCode)
        })
        act(() => result.current.handleRestart())

        await act(async () => {
            release()
            await pending
        })

        expect(showErrorMock).not.toHaveBeenCalled()
        expect(goBackMock).not.toHaveBeenCalled()
        expect(result.current.step?.name).toBe('offer')
    })

    test('reads the phrase once when the code is entered twice', async () => {
        const { result } = renderSender()
        const { checkCode } = scanNewDevice(result)

        await act(async () => {
            await Promise.all([
                result.current.handleCheckCode(checkCode),
                result.current.handleCheckCode(checkCode),
            ])
        })

        expect(withIndicesMock).toHaveBeenCalledTimes(1)
        expect(showErrorMock).not.toHaveBeenCalled()
    })

    // The code entry reports a full code on a short delay.
    test('ignores a check code that lands after starting over', async () => {
        const { result } = renderSender()
        const { checkCode } = scanNewDevice(result)
        const { handleCheckCode } = result.current
        act(() => result.current.handleRestart())

        await act(() => handleCheckCode(checkCode))

        expect(withIndicesMock).not.toHaveBeenCalled()
        expect(showErrorMock).not.toHaveBeenCalled()
        expect(result.current.step?.name).toBe('offer')
    })

    // The numpad re-renders on a new handler.
    test('keeps one code handler while checking what it is given', async () => {
        const { result } = renderSender()
        const { handleCodeComplete } = result.current
        const { checkCode } = scanNewDevice(result)

        await act(async () => result.current.handleCodeComplete(checkCode))

        expect(result.current.handleCodeComplete).toBe(handleCodeComplete)
        expect(result.current.step?.name).toBe('reply')
    })

    test('leaves for the overview when done', () => {
        const { result } = renderSender()

        act(() => result.current.handleDone())

        expect(goBackMock).toHaveBeenCalledTimes(1)
        expect(finishCameraTabMock).toHaveBeenCalledTimes(1)
    })

    test('disposes the session on unmount', () => {
        const { unmount } = renderSender()
        expect(senders[0]!.dispose).not.toHaveBeenCalled()

        unmount()

        expect(senders[0]!.dispose).toHaveBeenCalled()
    })
})
