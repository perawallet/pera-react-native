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

import { Dialog, useTheme } from '@rneui/themed'
import { formatDatetime } from '@perawallet/wallet-core-shared'

import {
    PWBadge,
    PWButton,
    PWIcon,
    PWImage,
    PWScreen,
    PWText,
    PWTouchableOpacity,
    PWView,
} from '@components/core'
import { KeyValueRow } from '@components/KeyValueRow'
import { TitledExpandablePanel } from '@components/ExpandablePanel/TitledExpandablePanel'
import { InfoButton } from '@components/InfoButton'
import { useLanguage } from '@hooks/useLanguage'
import { AccountDisplay } from '@components/AccountDisplay'
import { ConnectAccountRow, PermissionItem } from '@modules/walletconnect'
import { useSettingsWalletConnectDetailsScreen } from './useSettingsWalletConnectDetailsScreen'
import { useStyles } from './styles'

import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { WalletConnectSettingsStackParamsList } from '@modules/settings/routes'
import { ConnectedNetworks } from './ConnectedNetworks'

export type SettingsWalletConnectDetailsScreenProps = NativeStackScreenProps<
    WalletConnectSettingsStackParamsList,
    'WalletConnectSettingsDetails'
>

export const SettingsWalletConnectDetailsScreen = ({
    route,
}: SettingsWalletConnectDetailsScreenProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { theme } = useTheme()
    const { connection } = route.params

    const {
        isSite,
        peer,
        copy,
        preferredIcon,
        connectedAccounts,
        permissions,
        isLoading,
        deleteModalState,
        handleDelete,
        handleOpenLink,
        evmChainId,
        activeEvmAccount,
        isChangingAccount,
        handleChangeAccount,
    } = useSettingsWalletConnectDetailsScreen(connection)

    const deleteTitle = t(copy.deleteTitleKey)

    return (
        <PWScreen testID='wallet_connect_details_screen'>
            <PWView style={styles.container}>
                {!!preferredIcon && (
                    <PWImage
                        source={{ uri: preferredIcon }}
                        style={styles.icon}
                    />
                )}
                {!preferredIcon && (
                    <PWIcon
                        name={copy.fallbackIcon}
                        size='xl'
                    />
                )}
                <PWText variant='h3'>{peer.name}</PWText>
                {!!peer.url && (
                    <PWTouchableOpacity
                        onPress={handleOpenLink}
                        testID='wallet_connect_details_url_link'
                    >
                        <PWText
                            style={styles.link}
                            numberOfLines={1}
                            ellipsizeMode='head'
                        >
                            {peer.url}
                        </PWText>
                    </PWTouchableOpacity>
                )}
                {!!peer.description && (
                    <PWText style={styles.description}>
                        {peer.description}
                    </PWText>
                )}
                {connection.protocolVersion !== undefined && (
                    <PWView style={styles.versionContainer}>
                        <PWBadge
                            variant='secondary'
                            value={`WCV${connection.protocolVersion}`}
                        />
                        <PWText style={styles.version}>
                            {t('walletconnect.settings.version', {
                                version: connection.protocolVersion,
                            })}
                        </PWText>
                    </PWView>
                )}
                <PWView style={styles.connectionContainer}>
                    <KeyValueRow
                        title={t('walletconnect.settings.created_at', {
                            date: '',
                        })}
                    >
                        <PWText style={styles.createdAt}>
                            {formatDatetime(
                                new Date(connection.createdAt),
                                undefined,
                                'medium',
                            )}
                        </PWText>
                    </KeyValueRow>
                </PWView>
                {evmChainId !== undefined && (
                    <ConnectAccountRow
                        account={activeEvmAccount}
                        chainId={evmChainId}
                        labelKey='change'
                        onPress={() => void handleChangeAccount()}
                        isDisabled={isChangingAccount}
                        testID='wc_details_change_account'
                    />
                )}
                {!!connectedAccounts?.length && (
                    <PWView style={styles.accountContainer}>
                        <PWText>
                            {t('walletconnect.settings.connected_accounts')}
                        </PWText>
                        {connectedAccounts.map(
                            ({ account, chainId, networks }) => (
                                <PWView
                                    style={styles.accountRow}
                                    key={account.id}
                                >
                                    <AccountDisplay
                                        account={account}
                                        chainId={chainId}
                                        showChevron={false}
                                        style={styles.accountDisplay}
                                    />
                                    <ConnectedNetworks networks={networks} />
                                </PWView>
                            ),
                        )}
                    </PWView>
                )}
                <TitledExpandablePanel
                    title={
                        <PWView style={styles.permissionsTitle}>
                            <PWText>
                                {t('walletconnect.settings.permissions')}
                            </PWText>
                            {!isSite && (
                                <InfoButton
                                    size='sm'
                                    title={t(
                                        'walletconnect.settings.permissions_info_title',
                                    )}
                                >
                                    <PWText>
                                        {t(
                                            'walletconnect.settings.permissions_info_body',
                                        )}
                                    </PWText>
                                </InfoButton>
                            )}
                        </PWView>
                    }
                >
                    <PWView style={styles.permissionsContainer}>
                        {permissions.map(permission => (
                            <PermissionItem
                                key={permission}
                                permission={permission}
                            />
                        ))}
                    </PWView>
                </TitledExpandablePanel>

                <PWView style={styles.deleteContainer}>
                    <PWButton
                        variant='secondary'
                        title={deleteTitle}
                        onPress={deleteModalState.open}
                        testID='wallet_connect_details_delete_button'
                    />
                </PWView>
                <Dialog
                    isVisible={deleteModalState.isOpen}
                    onBackdropPress={deleteModalState.close}
                >
                    <Dialog.Title title={deleteTitle} />
                    <PWText>
                        {t(copy.deleteBodyKey, { origin: connection.subtitle })}
                    </PWText>
                    <Dialog.Actions>
                        <Dialog.Button
                            title={t(copy.confirmKey)}
                            titleStyle={{
                                color: theme.colors.alertNegative,
                            }}
                            onPress={handleDelete}
                            disabled={isLoading}
                            testID='wallet_connect_details_confirm_delete_button'
                        />
                        <Dialog.Button
                            title={t(copy.cancelKey)}
                            onPress={deleteModalState.close}
                            disabled={isLoading}
                            testID='wallet_connect_details_cancel_button'
                        />
                    </Dialog.Actions>
                </Dialog>
            </PWView>
        </PWScreen>
    )
}
