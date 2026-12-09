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

import { FlashList } from '@shopify/flash-list'
import { UIEmptyState, UIScreen } from '@components/core'
import {
    HoldingRow,
    HoldingRowSkeleton,
    type HoldingRowModel,
} from '@modules/portfolio'
import { useT } from '../../../../i18n'
import { useSelectAssetScreen } from './useSelectAssetScreen'

export const SelectAssetScreen = () => {
    const t = useT()
    const { holdings, currency, isLoading, select, goBack } =
        useSelectAssetScreen()

    const renderItem = ({ item }: { item: HoldingRowModel }) => (
        <HoldingRow
            holding={item}
            currency={currency}
            onPress={select}
        />
    )

    const renderEmpty = () =>
        isLoading ? (
            <HoldingRowSkeleton />
        ) : (
            <UIEmptyState
                icon='info'
                title={t('send.select_asset.empty_title')}
            />
        )

    return (
        <UIScreen
            title={t('send.select_asset.title')}
            onBack={goBack}
            backLabel={t('common.back')}
        >
            <FlashList
                data={holdings}
                keyExtractor={item => item.key}
                renderItem={renderItem}
                extraData={currency}
                ListEmptyComponent={renderEmpty}
            />
        </UIScreen>
    )
}
