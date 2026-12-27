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

import React, { useMemo } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import DateTimePicker from '@react-native-community/datetimepicker'
import type { TransactionHistoryType } from '@perawallet/wallet-core-transactions'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    PWDivider,
    PWIcon,
    PWText,
    PWTouchableOpacity,
    PWView,
} from '@components/core'
import { FilterSelection } from '@components/FilterSelection'
import { FilterRow } from '../FilterRow'

import { isIOS } from '@utils/platform'
import { useStyles } from './styles'
import { TransactionFilter, type CustomDateRange } from './types'
import { useLanguage } from '@hooks/useLanguage'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import {
    useTransactionsFilterContent,
    type TransactionsFilterResult,
} from './useTransactionsFilterContent'

export type { TransactionsFilterResult }

export type TransactionsFilterContentProps = {
    activeFilter: TransactionFilter
    initialCustomRange?: CustomDateRange
    /** Undefined hides the Type section; null is All. */
    activeHistoryType?: Nullable<TransactionHistoryType>
    /** Undefined hides the toggle, on a list that doesn't offer it. */
    isSuspiciousShown?: boolean
}

export const TransactionsFilterContent = ({
    activeFilter,
    initialCustomRange,
    activeHistoryType,
    isSuspiciousShown,
}: TransactionsFilterContentProps) => {
    const insets = useSafeAreaInsets()
    const styles = useStyles({ bottomInset: insets.bottom })
    const { t } = useLanguage()
    const isDarkMode = useIsDarkMode()

    const {
        view,
        setView,
        customRange,
        activeDateInput,
        isPickerVisible,
        handleFilterPress,
        handleHistoryTypePress,
        handleToggleSuspiciousShown,
        handleDatePress,
        handleDateValueChange,
        handlePickerDismiss,
        handleApplyCustomRange,
    } = useTransactionsFilterContent({
        activeFilter,
        initialCustomRange,
        activeHistoryType,
        isSuspiciousShown,
    })

    const historyTypeOptions = useMemo(
        () =>
            (
                [
                    [null, t('transactions.filter.type_all')],
                    ['swaps', t('transactions.filter.type_swaps')],
                    ['approvals', t('transactions.filter.type_approvals')],
                    ['defi', t('transactions.filter.type_defi')],
                    ['transfers', t('transactions.filter.type_transfers')],
                    ['other', t('transactions.filter.type_other')],
                ] satisfies [Nullable<TransactionHistoryType>, string][]
            ).map(([value, label]) => ({
                value,
                label,
                testID: `history-type-${value ?? 'all'}`,
            })),
        [t],
    )

    const formatDate = (date: Date) => {
        return date.toLocaleDateString('en-GB').replace(/\//g, '.')
    }

    const getDateRangeSubtitle = (filter: TransactionFilter) => {
        const today = new Date()

        // Helper to format: "MMM DD" or "MMM DD-DD"
        const format = (d: Date) =>
            d.toLocaleDateString('en-US', { month: 'short', day: '2-digit' })

        switch (filter) {
            case TransactionFilter.Today: {
                return format(today)
            }
            case TransactionFilter.Yesterday: {
                const y = new Date()
                y.setDate(y.getDate() - 1)
                return format(y)
            }
            case TransactionFilter.LastWeek: {
                const end = new Date()
                // "Last Week" as 7 days ago
                const start = new Date()
                start.setDate(end.getDate() - 6)
                return `${format(start)}–${end.getDate()}` // Simplified
            }
            case TransactionFilter.LastMonth: {
                // "Last Month": Previous calendar month? Or last 30 days?
                // Screenshot says "Jan 01-31" for Feb. So Previous Calendar Month.
                const start = new Date(
                    today.getFullYear(),
                    today.getMonth() - 1,
                    1,
                )
                const end = new Date(today.getFullYear(), today.getMonth(), 0)
                return `${format(start)}–${end.getDate()}`
            }
            default: {
                return ''
            }
        }
    }

    const renderMainView = () => (
        <>
            <PWView style={styles.header}>
                <PWView style={styles.headerSpacer} />
                <PWView style={styles.titleContainer}>
                    <PWText
                        variant='h4'
                        style={styles.title}
                        truncate
                    >
                        {t('transactions.filter.title')}
                    </PWText>
                </PWView>
                <PWView style={styles.headerSpacer} />
            </PWView>

            {activeHistoryType !== undefined && (
                <PWView style={styles.typeSection}>
                    <PWText
                        variant='body'
                        style={styles.sectionLabel}
                        truncate
                    >
                        {t('transactions.filter.type')}
                    </PWText>
                    <FilterSelection
                        options={historyTypeOptions}
                        selectedValue={activeHistoryType}
                        onSelect={handleHistoryTypePress}
                        contentContainerStyle={styles.typeChips}
                        testID='history-type-filter'
                    />
                </PWView>
            )}

            {isSuspiciousShown !== undefined && (
                <>
                    <PWView style={styles.suspiciousSection}>
                        <FilterRow
                            label={t('transactions.filter.show_suspicious')}
                            description={t(
                                'transactions.filter.show_suspicious_description',
                            )}
                            value={isSuspiciousShown}
                            onToggle={handleToggleSuspiciousShown}
                            testID='history_filter_show_suspicious'
                        />
                    </PWView>
                    <PWDivider style={styles.suspiciousDivider} />
                </>
            )}

            {[
                {
                    id: TransactionFilter.AllTime,
                    icon: 'text-document' as const,
                    title: t('transactions.filter.all_time'),
                },
                {
                    id: TransactionFilter.Today,
                    icon: 'text-document' as const,
                    title: t('transactions.filter.today'),
                },
                {
                    id: TransactionFilter.Yesterday,
                    icon: 'text-document' as const,
                    title: t('transactions.filter.yesterday'),
                },
                {
                    id: TransactionFilter.LastWeek,
                    icon: 'text-document' as const,
                    title: t('transactions.filter.last_week'),
                },
                {
                    id: TransactionFilter.LastMonth,
                    icon: 'text-document' as const,
                    title: t('transactions.filter.last_month'),
                },
                {
                    id: TransactionFilter.CustomRange,
                    icon: 'sliders' as const,
                    title: t('transactions.filter.custom_range'),
                },
            ].map(item => {
                const isSelected = activeFilter === item.id
                const subtitle = getDateRangeSubtitle(item.id)

                return (
                    <PWTouchableOpacity
                        key={item.id}
                        style={styles.listItem}
                        onPress={() => handleFilterPress(item.id)}
                        testID={`history_date_filter_${item.id}`}
                    >
                        <PWIcon
                            name={item.icon}
                            size='md'
                            style={styles.listIcon}
                        />
                        <PWView style={styles.listContent}>
                            <PWText
                                variant='h4'
                                style={styles.listTitle}
                                truncate
                            >
                                {item.title}
                            </PWText>
                            {subtitle ? (
                                <PWText
                                    variant='body'
                                    style={styles.listSubtitle}
                                    truncate
                                >
                                    {subtitle}
                                </PWText>
                            ) : null}
                        </PWView>
                        {isSelected && (
                            <PWView style={styles.checkIcon}>
                                <PWIcon
                                    name='check'
                                    size='md'
                                    variant='positive'
                                />
                            </PWView>
                        )}
                    </PWTouchableOpacity>
                )
            })}

            <PWView style={styles.bottomSpacer} />
        </>
    )

    const renderCustomRangeView = () => (
        <>
            <PWView style={styles.header}>
                <PWTouchableOpacity
                    style={styles.headerAction}
                    onPress={() => setView('main')}
                    accessibilityRole='button'
                    accessibilityLabel={t('common.go_back.label')}
                    testID='history_custom_range_back'
                >
                    <PWIcon name='chevron-left' />
                </PWTouchableOpacity>
                <PWView style={styles.titleContainer}>
                    <PWText
                        variant='h4'
                        style={styles.title}
                        truncate
                    >
                        {t('transactions.filter.custom_range')}
                    </PWText>
                </PWView>
                <PWTouchableOpacity
                    style={styles.headerAction}
                    onPress={handleApplyCustomRange}
                    testID='history_custom_range_apply'
                >
                    <PWText
                        variant='h4'
                        style={styles.doneButton}
                        truncate
                    >
                        {t('common.done')}
                    </PWText>
                </PWTouchableOpacity>
            </PWView>

            <PWView style={styles.customRangeContainer}>
                <PWView style={styles.dateInputsContainer}>
                    <PWTouchableOpacity
                        style={[
                            styles.dateInputWrapper,
                            activeDateInput === 'from' &&
                                styles.activeDateInput,
                        ]}
                        onPress={() => handleDatePress('from')}
                        testID='history_custom_range_from'
                    >
                        <PWText
                            variant='body'
                            style={styles.dateLabel}
                            truncate
                        >
                            {t('transactions.common.from')}
                        </PWText>
                        <PWText
                            variant='h4'
                            style={styles.dateValue}
                            truncate
                        >
                            {formatDate(customRange.from)}
                        </PWText>
                    </PWTouchableOpacity>
                    <PWTouchableOpacity
                        style={[
                            styles.dateInputWrapper,
                            activeDateInput === 'to' && styles.activeDateInput,
                        ]}
                        onPress={() => handleDatePress('to')}
                        testID='history_custom_range_to'
                    >
                        <PWText
                            variant='body'
                            style={styles.dateLabel}
                            truncate
                        >
                            {t('transactions.common.to')}
                        </PWText>
                        <PWText
                            variant='h4'
                            style={styles.dateValue}
                            truncate
                        >
                            {formatDate(customRange.to)}
                        </PWText>
                    </PWTouchableOpacity>
                </PWView>

                {isPickerVisible && (
                    <DateTimePicker
                        value={
                            activeDateInput === 'from'
                                ? customRange.from
                                : customRange.to
                        }
                        mode='date'
                        display={isIOS() ? 'inline' : 'default'}
                        onValueChange={handleDateValueChange}
                        onDismiss={handlePickerDismiss}
                        themeVariant={isDarkMode ? 'dark' : 'light'}
                        testID='history_custom_range_picker'
                    />
                )}
            </PWView>
        </>
    )

    return view === 'main' ? renderMainView() : renderCustomRangeView()
}
