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

import { QRScannerView } from '@components/QRScannerView'
import { ScreenHeader } from '@components/ScreenHeader'
import { PWButton, PWScreen, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'

import { BackupCodeEntry } from '../../components/BackupCodeEntry'
import { SyncCodeDisplay } from '../../components/SyncCodeDisplay'
import { SyncQrCode } from '../../components/SyncQrCode'
import { useCloudBackupSyncDevicesScreen } from './useCloudBackupSyncDevicesScreen'
import { useStyles } from './styles'

export const CloudBackupSyncDevicesScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        step,
        hasCodeError,
        isScannerVisible,
        handleOpenScanner,
        handleCloseScanner,
        handleScanSuccess,
        handleCheckCode,
        handleCodeErrorShown,
        handleRestart,
        handleDone,
    } = useCloudBackupSyncDevicesScreen()

    if (!step) return <PWScreen testID='cloud_backup_sync_devices_screen' />

    return (
        <>
            <PWScreen
                testID='cloud_backup_sync_devices_screen'
                footer={
                    <PWView style={styles.footer}>
                        {step.name === 'offer' && (
                            <PWButton
                                variant='primary'
                                title={t(
                                    'cloud_backup.sync_devices.offer_button',
                                )}
                                icon='qr'
                                onPress={handleOpenScanner}
                                testID='cloud_backup_sync_scan_button'
                            />
                        )}
                        {step.name === 'reply' && (
                            <PWButton
                                variant='primary'
                                title={t('common.done')}
                                onPress={handleDone}
                                testID='cloud_backup_sync_done_button'
                            />
                        )}
                        {step.name !== 'offer' && (
                            <PWButton
                                variant='secondary'
                                title={t(
                                    'cloud_backup.sync_devices.restart_button',
                                )}
                                onPress={handleRestart}
                                testID='cloud_backup_sync_restart_button'
                            />
                        )}
                    </PWView>
                }
            >
                <PWView style={styles.container}>
                    {step.name === 'offer' && (
                        <>
                            <ScreenHeader
                                title={t('cloud_backup.sync_devices.title')}
                                description={t(
                                    'cloud_backup.sync_devices.offer_description',
                                )}
                            />
                            <PWView style={styles.content}>
                                <SyncQrCode
                                    value={step.qr}
                                    testID='cloud_backup_sync_offer_qr'
                                />
                                <PWText
                                    variant='body'
                                    style={styles.hint}
                                >
                                    {t(
                                        'cloud_backup.sync_devices.no_camera_hint',
                                    )}
                                </PWText>
                            </PWView>
                        </>
                    )}
                    {step.name === 'code' && (
                        <>
                            <ScreenHeader
                                title={t(
                                    'cloud_backup.sync_devices.code_title',
                                )}
                                description={t(
                                    'cloud_backup.sync_devices.code_description',
                                )}
                            />
                            <SyncCodeDisplay
                                code={step.code}
                                testID='cloud_backup_sync_code'
                            />
                            <BackupCodeEntry
                                onCodeComplete={code =>
                                    void handleCheckCode(code)
                                }
                                hasError={hasCodeError}
                                onErrorAnimationComplete={handleCodeErrorShown}
                                testID='cloud_backup_sync_check_code_entry'
                            />
                        </>
                    )}
                    {step.name === 'reply' && (
                        <>
                            <ScreenHeader
                                title={t(
                                    'cloud_backup.sync_devices.reply_title',
                                )}
                                description={t(
                                    'cloud_backup.sync_devices.reply_description',
                                )}
                            />
                            <PWView style={styles.content}>
                                <SyncQrCode
                                    value={step.qr}
                                    testID='cloud_backup_sync_reply_qr'
                                />
                            </PWView>
                        </>
                    )}
                    {step.name === 'mismatch' && (
                        <ScreenHeader
                            title={t(
                                'cloud_backup.sync_devices.mismatch_title',
                            )}
                            description={t(
                                'cloud_backup.sync_devices.mismatch_body',
                            )}
                        />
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
