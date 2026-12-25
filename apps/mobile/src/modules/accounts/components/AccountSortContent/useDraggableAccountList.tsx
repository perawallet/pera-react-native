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

import { useCallback } from 'react'
import {
    ScaleDecorator,
    type RenderItemParams,
} from 'react-native-draggable-flatlist'
import { type WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import { PWIcon, PWTouchableOpacity, PWView } from '@components/core'
import { AccountDisplay } from '@components/AccountDisplay'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type UseDraggableAccountListProps = {
    onReorder: (orderedIds: string[]) => void
    /** The address the row's test id names. */
    getAccountAddress: (account: WalletAccount) => Optional<string>
}

export type UseDraggableAccountListResult = {
    renderItem: (params: RenderItemParams<WalletAccount>) => React.ReactElement
    keyExtractor: (item: WalletAccount) => string
    handleDragEnd: (params: { data: WalletAccount[] }) => void
}

export const useDraggableAccountList = ({
    onReorder,
    getAccountAddress,
}: UseDraggableAccountListProps): UseDraggableAccountListResult => {
    const { t } = useLanguage()
    const styles = useStyles()

    const renderItem = useCallback(
        ({ item, drag }: RenderItemParams<WalletAccount>) => (
            <ScaleDecorator activeScale={0.97}>
                <PWView
                    style={styles.draggableRow}
                    testID={`draggable_account_${getAccountAddress(item)}`}
                >
                    <PWView style={styles.accountDisplayContainer}>
                        <AccountDisplay
                            account={item}
                            showChevron={false}
                        />
                    </PWView>
                    {/* Never toggles `disabled`: that remounts the touchable holding the
                        touch, and the stale responder eats the next tap (Android). */}
                    <PWTouchableOpacity
                        onPressIn={drag}
                        style={styles.dragHandle}
                        accessibilityRole='button'
                        accessibilityLabel={t('common.reorder.label')}
                    >
                        <PWIcon
                            name='horizontal-line-stack'
                            variant='secondary'
                        />
                    </PWTouchableOpacity>
                </PWView>
            </ScaleDecorator>
        ),
        [styles, getAccountAddress, t],
    )

    const keyExtractor = useCallback((item: WalletAccount) => item.id, [])

    const handleDragEnd = useCallback(
        ({ data }: { data: WalletAccount[] }) => {
            onReorder(data.map(a => a.id))
        },
        [onReorder],
    )

    return { renderItem, keyExtractor, handleDragEnd }
}
