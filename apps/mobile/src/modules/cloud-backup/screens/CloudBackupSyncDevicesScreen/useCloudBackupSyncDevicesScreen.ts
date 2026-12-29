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

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigation } from '@react-navigation/native'
import {
    createBackupSyncSender,
    useCloudBackupStore,
    withBackupMnemonicIndices,
    type BackupSyncSender,
} from '@perawallet/wallet-core-backup'
import { mnemonicIndexToWord } from '@perawallet/wallet-core-kms'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { scannerNotifier } from '@components/QRScannerView'
import { useErrorToast } from '@hooks/useErrorToast'
import { useFinishCameraTab } from '@hooks/useFinishCameraTab'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { useToast } from '@hooks/useToast'
import { usePinGatedScreen } from '@modules/security'
import { syncQrFailureToast } from '../../utils/syncQrFailureToast'

const SCREEN_CAPTURE_TAG = 'cloud-backup-sync-devices'

export type SyncDevicesStep =
    | { name: 'offer'; qr: string }
    | { name: 'code'; code: string }
    | { name: 'reply'; qr: string }
    | { name: 'mismatch' }

// The whole seal runs inside the accessor: it zeroes the index buffer as soon as
// the handler returns, so only the ciphertext may leave.
const sealStoredPhrase = (session: BackupSyncSender, backupSalt: string) =>
    withBackupMnemonicIndices(indices =>
        session.sealReply({
            // lanekeep-ignore-next-line pera/no-secret-strings reason: the sync QR payload carries the phrase as space-joined words
            mnemonic: Array.from(indices, mnemonicIndexToWord).join(' '),
            backupSalt,
        }),
    )

type UseCloudBackupSyncDevicesScreenResult = {
    /** Null until the PIN gate resolves. */
    step: Nullable<SyncDevicesStep>
    hasCodeError: boolean
    isScannerVisible: boolean
    handleOpenScanner: () => void
    handleCloseScanner: () => void
    handleScanSuccess: (raw: string, restartScanning: () => void) => void
    handleCheckCode: (checkCode: string) => Promise<void>
    handleCodeComplete: (checkCode: string) => void
    handleCodeErrorShown: () => void
    handleRestart: () => void
    handleDone: () => void
}

export const useCloudBackupSyncDevicesScreen =
    (): UseCloudBackupSyncDevicesScreenResult => {
        const { t } = useLanguage()
        const navigation = useNavigation()
        const { showToast, errorToast } = useToast()
        const { showError } = useErrorToast()
        const { finishCameraTab } = useFinishCameraTab()
        const isPinGateResolved = usePinGatedScreen()
        const backupSalt = useCloudBackupStore(state => state.salt)
        const sessionRef = useRef<Nullable<BackupSyncSender>>(null)
        // The code entry reports on a delay, so a code can land after its step.
        const isAwaitingCodeRef = useRef(false)
        const hasFailedRef = useRef(false)
        const [step, setStep] = useState<Nullable<SyncDevicesStep>>(null)
        const [hasCodeError, setHasCodeError] = useState(false)
        const {
            isOpen: isScannerVisible,
            open: handleOpenScanner,
            close: handleCloseScanner,
        } = useModalState()

        usePreventScreenCapture(SCREEN_CAPTURE_TAG)

        const fail = useCallback(
            (error: unknown) => {
                // A second goBack would pop the screen underneath too.
                if (hasFailedRef.current) return
                hasFailedRef.current = true
                showError(error, t('cloud_backup.sync_devices.error'))
                navigation.goBack()
            },
            [showError, t, navigation],
        )

        const startSession = useCallback(() => {
            sessionRef.current?.dispose()
            const session = createBackupSyncSender()
            sessionRef.current = session
            isAwaitingCodeRef.current = false
            setHasCodeError(false)
            handleCloseScanner()
            setStep({ name: 'offer', qr: session.offer })
        }, [handleCloseScanner])

        useEffect(() => {
            if (!isPinGateResolved || sessionRef.current) return
            if (!backupSalt) {
                fail(new Error('No backup salt is stored on this device'))
                return
            }
            startSession()
        }, [isPinGateResolved, backupSalt, fail, startSession])

        useEffect(
            () => () => {
                sessionRef.current?.dispose()
                sessionRef.current = null
            },
            [],
        )

        const handleScanSuccess = useCallback(
            (raw: string, restartScanning: () => void) => {
                const session = sessionRef.current
                if (!session) return
                try {
                    const code = session.receiveRequest(raw)
                    isAwaitingCodeRef.current = true
                    handleCloseScanner()
                    setStep({ name: 'code', code })
                } catch (error) {
                    showToast(
                        syncQrFailureToast({ error, role: 'sender', t }),
                        // The camera is its own OS window, so a toast on the
                        // global notifier stays hidden behind it.
                        { notifier: scannerNotifier.current ?? undefined },
                    )
                    restartScanning()
                }
            },
            [t, showToast, handleCloseScanner],
        )

        const handleCheckCode = useCallback(
            async (checkCode: string) => {
                const session = sessionRef.current
                if (!session || !isAwaitingCodeRef.current) return

                const result = session.confirmCheckCode(checkCode)
                if (result === 'retry') {
                    setHasCodeError(true)
                    errorToast(
                        t('cloud_backup.sync_devices.mismatch_title'),
                        t('cloud_backup.sync_devices.code_error'),
                    )
                    return
                }
                isAwaitingCodeRef.current = false
                if (result === 'rejected') {
                    setStep({ name: 'mismatch' })
                    return
                }

                try {
                    if (!backupSalt) {
                        throw new Error(
                            'No backup salt is stored on this device',
                        )
                    }
                    const reply = await sealStoredPhrase(session, backupSalt)
                    if (!reply) {
                        throw new Error(
                            'No backup phrase is stored on this device',
                        )
                    }
                    if (sessionRef.current === session) {
                        setStep({ name: 'reply', qr: reply })
                    }
                } catch (error) {
                    // Starting over or leaving mid-read disposes the session,
                    // which is not a failure to report.
                    if (sessionRef.current === session) fail(error)
                }
            },
            [t, errorToast, backupSalt, fail],
        )

        const handleCodeComplete = useCallback(
            (checkCode: string) => void handleCheckCode(checkCode),
            [handleCheckCode],
        )

        const handleCodeErrorShown = useCallback(
            () => setHasCodeError(false),
            [],
        )

        const handleDone = useCallback(() => {
            navigation.goBack()
            finishCameraTab()
        }, [navigation, finishCameraTab])

        return {
            step,
            hasCodeError,
            isScannerVisible,
            handleOpenScanner,
            handleCloseScanner,
            handleScanSuccess,
            handleCheckCode,
            handleCodeComplete,
            handleCodeErrorShown,
            handleRestart: startSession,
            handleDone,
        }
    }
