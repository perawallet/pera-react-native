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

import { PWFlatList, PWSwitch, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useOpenAddAccount } from '@hooks/useOpenAddAccount'
import { useSettingsNotificationsScreen } from '@modules/settings/screens/SettingsNotificationsScreen/useSettingsNotificationsScreen'
import { useBottomSheet } from '@modules/bottom-sheet'
import { EmptyState } from '@components/EmptyState'
import { ListItemDivider } from '@components/ListItemDivider'
import { useCallback, useMemo } from 'react'
import { useStyles } from './styles'
import type { StyleProp, ViewStyle } from 'react-native'
import { AccountNotificationItem } from './AccountNotificationItem'
import { NetworkNotificationsSection } from './NetworkNotificationsSection'

export type NotificationSettingsListProps = {
    style?: StyleProp<ViewStyle>
    contentContainerStyle?: StyleProp<ViewStyle>
    inBottomSheet?: boolean
    testID?: string
}

export const NotificationSettingsList = ({
    style,
    contentContainerStyle,
    inBottomSheet,
    testID,
}: NotificationSettingsListProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { openAddAccount } = useOpenAddAccount()
    const { dismissAll } = useBottomSheet()

    // The sheet renders in a portal above navigation, so a push would land
    // underneath it; navigate one frame out so the teardown commits first.
    const handleAddAccount = useCallback(() => {
        if (!inBottomSheet) {
            openAddAccount()
            return
        }
        dismissAll()
        requestAnimationFrame(openAddAccount)
    }, [inBottomSheet, dismissAll, openAddAccount])

    const {
        isSystemNotificationEnabled,
        isSystemNotificationLoading,
        isPushServiceUnavailable,
        isPushSupported,
        accounts,
        disabledAccounts,
        handleSystemNotificationToggle,
        handleAccountNotificationToggle,
        isAccountNotificationEnabled,
        isAccountNotificationPending,
    } = useSettingsNotificationsScreen()

    // Rows must also re-render while a toggle is in flight, otherwise the
    // switch would stay enabled until the request settles.
    const extraData = useMemo(
        () => [disabledAccounts, isAccountNotificationPending],
        [disabledAccounts, isAccountNotificationPending],
    )

    return (
        <PWFlatList
            data={accounts}
            extraData={extraData}
            keyExtractor={item => item.id}
            style={style}
            inBottomSheet={inBottomSheet}
            contentContainerStyle={contentContainerStyle}
            testID={testID}
            ItemSeparatorComponent={ListItemDivider}
            ListEmptyComponent={
                <EmptyState
                    visual='accounts'
                    placement={inBottomSheet ? 'sheet' : 'screen'}
                    title={t('settings.notifications.no_accounts')}
                    body={t('settings.notifications.no_accounts_body')}
                    action={{
                        label: t('common.add_account.label'),
                        onPress: handleAddAccount,
                        testID: 'notification_settings_add_account_button',
                    }}
                />
            }
            renderItem={({ item }) => (
                <AccountNotificationItem
                    account={item}
                    isEnabled={isAccountNotificationEnabled(item)}
                    isPending={isAccountNotificationPending(item)}
                    onToggle={enabled =>
                        handleAccountNotificationToggle(item, enabled)
                    }
                />
            )}
            ListHeaderComponent={
                <PWView style={styles.header}>
                    {isPushSupported && (
                        <PWView style={styles.headerRow}>
                            <PWView style={styles.headerLabelContainer}>
                                <PWText
                                    variant='body'
                                    truncate
                                >
                                    {t(
                                        'settings.notifications.push_notifications',
                                    )}
                                </PWText>
                            </PWView>
                            <PWView style={styles.switchContainer}>
                                <PWSwitch
                                    value={isSystemNotificationEnabled}
                                    onValueChange={
                                        handleSystemNotificationToggle
                                    }
                                    disabled={isSystemNotificationLoading}
                                    accessibilityLabel={t(
                                        'settings.notifications.push_notifications',
                                    )}
                                    testID='notification_settings_system_switch'
                                />
                            </PWView>
                        </PWView>
                    )}
                    {isPushSupported && isPushServiceUnavailable && (
                        <PWText
                            variant='caption'
                            style={styles.grayText}
                        >
                            {t(
                                'settings.notifications.push_service_unavailable',
                            )}
                        </PWText>
                    )}
                    <NetworkNotificationsSection
                        isPushEnabled={isSystemNotificationEnabled}
                    />
                    <PWView style={styles.headerRow}>
                        <PWView style={styles.headerLabelContainer}>
                            <PWText
                                variant='caption'
                                style={styles.grayText}
                                truncate
                            >
                                {t(
                                    'settings.notifications.account_notifications',
                                )}
                            </PWText>
                        </PWView>
                    </PWView>
                </PWView>
            }
        />
    )
}
