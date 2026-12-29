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
import { truncateMiddle } from '@perawallet/wallet-core-shared'
import {
    PWButton,
    PWCheckbox,
    PWFlatList,
    PWLoadingOverlay,
    PWScreen,
    PWText,
    PWView,
} from '@components/core'
import { ScreenHeader } from '@components/ScreenHeader'
import { SelectableAccountCheckboxRow } from '@modules/accounts'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'
import {
    useAsbImportSelectAccountsScreen,
    type AsbAccountListItem,
} from './useAsbImportSelectAccountsScreen'

export const AsbImportSelectAccountsScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        items,
        selectedAddresses,
        canContinue,
        isProcessing,
        isAllSelected,
        areAllImported,
        importableCount,
        unreadableCount,
        toggleSelection,
        toggleSelectAll,
        handleContinue,
    } = useAsbImportSelectAccountsScreen()

    const renderItem = ({ item }: { item: AsbAccountListItem }) => {
        const isSelected = selectedAddresses.has(item.address)
        const isImported = item.isAlreadyImported
        const displayName = item.name?.trim() || truncateMiddle(item.address)

        return (
            <SelectableAccountCheckboxRow
                title={displayName}
                subtitle={truncateMiddle(item.address)}
                isSelected={isSelected}
                isImported={isImported}
                importedLabel={t(
                    'onboarding.asb_import.select.already_imported',
                )}
                onToggle={() => toggleSelection(item.address)}
                checkboxTestID={`asb_import_select_item_${item.address}`}
            />
        )
    }

    return (
        <>
            <PWScreen
                scroll='never'
                footer={
                    <PWButton
                        variant='primary'
                        title={t('onboarding.asb_import.select.continue')}
                        onPress={() => void handleContinue()}
                        isDisabled={!canContinue}
                        testID='asb_import_select_continue_button'
                    />
                }
            >
                <PWView style={styles.content}>
                    <ScreenHeader
                        title={t('onboarding.asb_import.select.title')}
                        description={t('onboarding.asb_import.select.body', {
                            count: items.length,
                        })}
                    />

                    {unreadableCount > 0 && (
                        <PWText
                            variant='body'
                            style={styles.unreadable}
                            testID='asb_import_select_unreadable'
                        >
                            {t('onboarding.asb_import.result.failed_count', {
                                count: unreadableCount,
                            })}
                        </PWText>
                    )}

                    {!areAllImported && (
                        <PWView style={styles.headerRow}>
                            <PWText
                                variant='bodySemibold'
                                style={styles.headerCount}
                                truncate
                            >
                                {t('onboarding.asb_import.select.count', {
                                    count: importableCount,
                                })}
                            </PWText>
                            <PWCheckbox
                                label={
                                    <PWText
                                        variant='link'
                                        style={styles.selectAllText}
                                    >
                                        {t(
                                            'onboarding.asb_import.select.select_all',
                                        )}
                                    </PWText>
                                }
                                boxPosition='trailing'
                                isChecked={isAllSelected}
                                onPress={toggleSelectAll}
                                style={styles.selectAll}
                                testID='asb_import_select_select_all'
                            />
                        </PWView>
                    )}

                    <PWFlatList
                        data={items}
                        renderItem={renderItem}
                        keyExtractor={item => item.address}
                        extraData={selectedAddresses}
                        cardLayout
                        showsVerticalScrollIndicator={false}
                    />
                </PWView>
            </PWScreen>

            <PWLoadingOverlay
                isVisible={isProcessing}
                title={t('onboarding.asb_import.select.importing')}
            />
        </>
    )
}
