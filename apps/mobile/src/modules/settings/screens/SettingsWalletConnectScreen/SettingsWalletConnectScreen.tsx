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

import { useCallback, useState } from 'react'
import { Dialog } from '@rneui/themed'
import type { ConnectionSettingsRow } from '@perawallet/wallet-core-connections'

import {
    PWButton,
    PWFlatList,
    PWIcon,
    PWScreen,
    PWText,
    PWView,
} from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { QRScannerView } from '@components/QRScannerView'
import { useCapability } from '@hooks/useCapability'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { useNavigationHeader } from '@hooks/useNavigationHeader'
import { ConnectionSettingsItem } from '@modules/settings/components/ConnectionSettingsItem'
import { useConnectionSettingsList } from '@modules/settings/hooks/useConnectionSettingsList'
import { useStyles } from './styles'

const renderItem = ({ item }: { item: ConnectionSettingsRow }) => (
    <ConnectionSettingsItem connection={item} />
)

export const SettingsWalletConnectScreen = () => {
    const { t } = useLanguage()
    // No UI surface may own a WC connector on the extension.
    const { showError } = useErrorToast()
    const { connections, isHydrated, revokeAll, keyExtractor } =
        useConnectionSettingsList()
    const scannerState = useModalState()
    // Existing sessions stay listed and revocable while dappConnect is off; only a new one is refused.
    const canConnect = useCapability({ anyChain: 'dappConnect' })
    const deleteState = useModalState()
    const styles = useStyles()
    const [isLoading, setIsLoading] = useState(false)

    useNavigationHeader({
        title: t('settings.main.wallet_connect_title'),
        right:
            canConnect && connections.length > 0 ? (
                <PWView testID='wallet_connect_qr_scanner_button'>
                    <PWIcon
                        name='camera'
                        onPress={scannerState.open}
                        accessibilityLabel={t('address_entry.scan_qr')}
                        testID='wallet_connect_scan_button'
                    />
                </PWView>
            ) : null,
    })

    const handleDeleteAll = useCallback(() => {
        setIsLoading(true)
        void revokeAll()
            .catch((error: unknown) => {
                // Partial failure is possible: `registry.disconnectAll` settles every
                // peer independently, so surviving rows stay on screen. Report; don't roll back.
                showError(error, t('common.error.title'))
            })
            .finally(() => {
                setIsLoading(false)
                deleteState.close()
            })
    }, [revokeAll, deleteState, showError, t])

    return (
        <PWScreen
            scroll='never'
            testID='wallet_connect_screen'
        >
            <PWFlatList
                contentContainerStyle={styles.listContainer}
                data={connections}
                keyExtractor={keyExtractor}
                renderItem={renderItem}
                ListEmptyComponent={
                    <EmptyState
                        visual='walletConnect'
                        placement='screen'
                        isLoading={!isHydrated}
                        title={t('walletconnect.settings.empty_title')}
                        body={t('walletconnect.settings.empty_body')}
                        action={
                            canConnect
                                ? {
                                      label: t(
                                          'walletconnect.settings.empty_button',
                                      ),
                                      onPress: scannerState.open,
                                      testID: 'wallet_connect_connect_button',
                                  }
                                : undefined
                        }
                    />
                }
                ListFooterComponentStyle={styles.listFooter}
                ListFooterComponent={
                    canConnect && connections.length > 0 ? (
                        <PWButton
                            title={t('walletconnect.settings.clear_all')}
                            variant='secondary'
                            onPress={deleteState.open}
                            testID='wallet_connect_clear_all_button'
                        />
                    ) : null
                }
            />
            <QRScannerView
                isVisible={scannerState.isOpen}
                onSuccess={scannerState.close}
                onClose={scannerState.close}
                animationType='slide'
            />
            <Dialog
                isVisible={deleteState.isOpen}
                onBackdropPress={deleteState.close}
            >
                <Dialog.Title
                    title={t('walletconnect.settings.delete_all_title')}
                />
                <PWText>{t('walletconnect.settings.delete_all_body')}</PWText>
                <Dialog.Actions>
                    <Dialog.Button
                        title={t('common.delete.label')}
                        titleStyle={styles.deleteButtonTitle}
                        onPress={handleDeleteAll}
                        disabled={isLoading}
                        testID='wallet_connect_clear_all_confirm'
                    />
                    <Dialog.Button
                        title={t('common.cancel.label')}
                        onPress={deleteState.close}
                        disabled={isLoading}
                        testID='wallet_connect_clear_all_cancel'
                    />
                </Dialog.Actions>
            </Dialog>
        </PWScreen>
    )
}
