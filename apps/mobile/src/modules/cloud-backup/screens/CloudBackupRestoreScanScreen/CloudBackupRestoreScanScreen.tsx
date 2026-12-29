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

import { LoadingView } from '@components/LoadingView'
import { QRScannerView } from '@components/QRScannerView'
import { ScreenHeader } from '@components/ScreenHeader'
import { PWButton, PWScreen, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'

import { BackupCodeEntry } from '../../components/BackupCodeEntry'
import { SyncCodeDisplay } from '../../components/SyncCodeDisplay'
import { SyncQrCode } from '../../components/SyncQrCode'
import { useCloudBackupRestoreScanScreen } from './useCloudBackupRestoreScanScreen'
import { useStyles } from './styles'

export const CloudBackupRestoreScanScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        step,
        isScannerVisible,
        isRestoring,
        restoreProgress,
        handleScanSuccess,
        handleOpenScanner,
        handleCloseScanner,
        handleEnterCode,
        handleCodeComplete,
        handleRestart,
    } = useCloudBackupRestoreScanScreen()

    return (
        <>
            <PWScreen testID='cloud_backup_restore_scan_screen'>
                <PWView style={styles.container}>
                    {(isRestoring || step.name === 'start') && (
                        <ScreenHeader
                            title={t('cloud_backup.restore_scan.title')}
                            description={t(
                                'cloud_backup.restore_scan.instructions',
                            )}
                        />
                    )}
                    {isRestoring ? (
                        <PWView style={styles.progress}>
                            <LoadingView variant='circle' />
                            <PWText style={styles.progressTitle}>
                                {restoreProgress.title}
                            </PWText>
                            <PWText
                                variant='caption'
                                style={styles.progressDescription}
                            >
                                {restoreProgress.description}
                            </PWText>
                        </PWView>
                    ) : (
                        <>
                            {step.name === 'start' && (
                                <PWButton
                                    variant='primary'
                                    title={t(
                                        'cloud_backup.restore_scan.scan_button',
                                    )}
                                    icon='qr'
                                    onPress={handleOpenScanner}
                                    testID='cloud_backup_restore_scan_button'
                                />
                            )}
                            {step.name === 'request' && (
                                <>
                                    <ScreenHeader
                                        title={t(
                                            'cloud_backup.restore_scan.request_title',
                                        )}
                                        description={t(
                                            'cloud_backup.restore_scan.request_description',
                                        )}
                                    />
                                    <PWView style={styles.content}>
                                        <SyncQrCode
                                            value={step.qr}
                                            testID='cloud_backup_restore_request_qr'
                                        />
                                    </PWView>
                                    <PWButton
                                        variant='primary'
                                        title={t(
                                            'cloud_backup.restore_scan.request_button',
                                        )}
                                        onPress={handleEnterCode}
                                        testID='cloud_backup_restore_enter_code_button'
                                    />
                                </>
                            )}
                            {step.name === 'code' && (
                                <>
                                    <ScreenHeader
                                        title={t(
                                            'cloud_backup.restore_scan.code_title',
                                        )}
                                        description={t(
                                            'cloud_backup.restore_scan.code_description',
                                        )}
                                    />
                                    <BackupCodeEntry
                                        onCodeComplete={handleCodeComplete}
                                        testID='cloud_backup_restore_code_entry'
                                    />
                                </>
                            )}
                            {step.name === 'check' && (
                                <>
                                    <ScreenHeader
                                        title={t(
                                            'cloud_backup.restore_scan.check_title',
                                        )}
                                        description={t(
                                            'cloud_backup.restore_scan.check_description',
                                        )}
                                    />
                                    <SyncCodeDisplay
                                        code={step.checkCode}
                                        testID='cloud_backup_restore_check_code'
                                    />
                                    <PWButton
                                        variant='primary'
                                        title={t(
                                            'cloud_backup.restore_scan.check_button',
                                        )}
                                        icon='qr'
                                        onPress={handleOpenScanner}
                                        testID='cloud_backup_restore_scan_reply_button'
                                    />
                                    <PWButton
                                        variant='secondary'
                                        title={t(
                                            'cloud_backup.restore_scan.check_retry_button',
                                        )}
                                        onPress={handleEnterCode}
                                        testID='cloud_backup_restore_retry_code_button'
                                    />
                                </>
                            )}
                            {step.name !== 'start' && (
                                <PWButton
                                    variant='link'
                                    title={t(
                                        'cloud_backup.restore_scan.restart_button',
                                    )}
                                    onPress={handleRestart}
                                    testID='cloud_backup_restore_restart_button'
                                />
                            )}
                        </>
                    )}
                </PWView>
            </PWScreen>

            <QRScannerView
                isVisible={isScannerVisible}
                onClose={handleCloseScanner}
                onSuccess={handleScanSuccess}
                animationType='slide'
                skipDeepLinkHandler
            />
        </>
    )
}
