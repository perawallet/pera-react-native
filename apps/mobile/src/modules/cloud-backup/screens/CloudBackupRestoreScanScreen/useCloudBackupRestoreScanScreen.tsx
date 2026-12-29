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
import {
    createBackupSyncReceiver,
    parseBackupSyncQr,
    useCloudBackupRestoreDraftStore,
    type BackupSyncQrContents,
    type BackupSyncReceiver,
} from '@perawallet/wallet-core-backup'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { scannerNotifier } from '@components/QRScannerView'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { useToast } from '@hooks/useToast'
import { useRequirePinVerification } from '@modules/security'
import {
    useCloudBackupRestoreProgress,
    type UseCloudBackupRestoreProgressResult,
} from '../../hooks/useCloudBackupRestoreProgress'
import { usePrepareCloudBackupRestore } from '../../hooks/usePrepareCloudBackupRestore'
import { syncQrFailureToast } from '../../utils/syncQrFailureToast'

export type RestoreScanStep =
    | { name: 'start' }
    | { name: 'request'; qr: string }
    | { name: 'code' }
    | { name: 'check'; checkCode: string }

export type UseCloudBackupRestoreScanScreenResult = {
    step: RestoreScanStep
    isScannerVisible: boolean
    isRestoring: boolean
    restoreProgress: UseCloudBackupRestoreProgressResult
    handleScanned: (raw: string, restartScanning: () => void) => Promise<void>
    handleScanSuccess: (raw: string, restartScanning: () => void) => void
    handleOpenScanner: () => void
    handleCloseScanner: () => void
    handleEnterCode: () => void
    handleCodeComplete: (code: string) => void
    handleRestart: () => void
}

export const useCloudBackupRestoreScanScreen =
    (): UseCloudBackupRestoreScanScreenResult => {
        const { t } = useLanguage()
        const { requirePinVerification } = useRequirePinVerification()
        const { showToast } = useToast()
        const setMnemonic = useCloudBackupRestoreDraftStore(
            state => state.setMnemonic,
        )
        const clearDraft = useCloudBackupRestoreDraftStore(
            state => state.clearDraft,
        )
        const sessionRef = useRef<Nullable<BackupSyncReceiver>>(null)
        const [step, setStep] = useState<RestoreScanStep>({ name: 'start' })

        const disposeSession = useCallback(() => {
            sessionRef.current?.dispose()
            sessionRef.current = null
        }, [])

        // Scrubs the scanned phrase and the session keys however the screen is
        // left. Not sooner: a failed restore scans the same reply again.
        useEffect(
            () => () => {
                disposeSession()
                clearDraft()
            },
            [disposeSession, clearDraft],
        )

        // Closed on mount: the screen body explains what to do on the other
        // device first, and the OS camera prompt is meaningless without it.
        const {
            isOpen: isScannerVisible,
            open: handleOpenScanner,
            close: handleCloseScanner,
        } = useModalState()

        const { prepare, isRestoring } = usePrepareCloudBackupRestore()
        const restoreProgress = useCloudBackupRestoreProgress()

        const handleScanned = useCallback(
            async (raw: string, restartScanning: () => void) => {
                let contents: BackupSyncQrContents
                try {
                    const session = sessionRef.current
                    const isReplyExpected =
                        step.name === 'check' &&
                        parseBackupSyncQr(raw).step !== 'offer'
                    if (!isReplyExpected || !session) {
                        const next = createBackupSyncReceiver(raw)
                        disposeSession()
                        sessionRef.current = next
                        handleCloseScanner()
                        setStep({ name: 'request', qr: next.request })
                        return
                    }
                    contents = session.openReply(raw)
                } catch (error) {
                    showToast(
                        syncQrFailureToast({ error, role: 'receiver', t }),
                        // The camera is its own OS window, so a toast on the global
                        // notifier stays hidden behind it until the scanner closes.
                        { notifier: scannerNotifier.current ?? undefined },
                    )
                    restartScanning()
                    return
                }

                handleCloseScanner()
                if (!(await requirePinVerification())) return

                setMnemonic(contents.mnemonic.split(' '))
                // The reply carries the parameters the backup was created
                // under; deriving on this build's defaults instead would yield a
                // different backupId and surface as bad credentials.
                prepare({
                    salt: contents.backupSalt,
                    argon2id: contents.argon2id,
                    // The phrase came from the QR, not from the user.
                    credentialsConfirmed: false,
                })
            },
            [
                step.name,
                t,
                showToast,
                disposeSession,
                handleCloseScanner,
                requirePinVerification,
                setMnemonic,
                prepare,
            ],
        )

        // Stable identity: QRScannerView memoises the native barcode callback
        // on this, and an inline arrow at the call site would rebuild the
        // camera output every render.
        const handleScanSuccess = useCallback(
            (raw: string, restartScanning: () => void) =>
                void handleScanned(raw, restartScanning),
            [handleScanned],
        )

        const handleEnterCode = useCallback(() => setStep({ name: 'code' }), [])

        const handleCodeComplete = useCallback((code: string) => {
            const session = sessionRef.current
            if (!session) return
            setStep({ name: 'check', checkCode: session.enterCode(code) })
        }, [])

        const handleRestart = useCallback(() => {
            disposeSession()
            setStep({ name: 'start' })
        }, [disposeSession])

        return {
            step,
            isScannerVisible,
            isRestoring,
            restoreProgress,
            handleScanned,
            handleScanSuccess,
            handleOpenScanner,
            handleCloseScanner,
            handleEnterCode,
            handleCodeComplete,
            handleRestart,
        }
    }
