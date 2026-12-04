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

import { UISheet, UIText } from '@components/core'
import { useT } from '../../../../i18n'
import { QRCameraScanner } from './QRCameraScanner'
import { useQRScanSheet } from './useQRScanSheet'
import { useStyles } from './styles'

export type QRScanSheetProps = {
    isOpen: boolean
    onClose: () => void
    /** The raw payload; the caller decides what it holds. */
    onScanned: (payload: string) => void
}

export const QRScanSheet = ({
    isOpen,
    onClose,
    onScanned,
}: QRScanSheetProps) => {
    const t = useT()
    const styles = useStyles()
    const {
        isCameraActive,
        device,
        hasPermission,
        isPermissionDenied,
        onBarcodeScanned,
        onError,
    } = useQRScanSheet({ isOpen, onScanned })

    const renderBody = () => {
        if (!device) {
            return (
                <UIText color='textSecondary'>
                    {t('send.scan.no_camera')}
                </UIText>
            )
        }
        if (!hasPermission) {
            return isPermissionDenied ? (
                <UIText color='textSecondary'>
                    {t('send.scan.permission_denied')}
                </UIText>
            ) : null
        }
        return (
            <QRCameraScanner
                device={device}
                isActive={isCameraActive}
                style={styles.camera}
                onBarcodeScanned={onBarcodeScanned}
                onError={onError}
            />
        )
    }

    return (
        <UISheet
            isOpen={isOpen}
            onClose={onClose}
            title={t('send.scan.title')}
        >
            {renderBody()}
        </UISheet>
    )
}
