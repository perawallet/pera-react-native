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
import type {
    ChainId,
    AssetRef,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { PWButton, PWText } from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { FilterSelection } from '@components/FilterSelection'
import { AccountAssetItemView, AssetSelectionList } from '@modules/assets'
import { scopedAssetKey } from '@utils/scopedAssetKey'
import type { SwapPayHolding } from '@perawallet/wallet-core-swaps'
import { useStyles } from './styles'
import { useSwapFromAssetSelectionList } from './useSwapFromAssetSelectionList'

export type SwapFromAssetSelectionListProps = {
    scope: ChainScope
    excludeAsset?: AssetRef
    onAssetSelected: (holding: SwapPayHolding) => void
    emptyResultTitle: string
    emptyResultBody: string
    emptyChainResultBody: string
}

const keyOf = (holding: SwapPayHolding) =>
    scopedAssetKey(holding.scope, holding.assetId)

export const SwapFromAssetSelectionList = ({
    scope,
    excludeAsset,
    onAssetSelected,
    emptyResultTitle,
    emptyResultBody,
    emptyChainResultBody,
}: SwapFromAssetSelectionListProps) => {
    const styles = useStyles()
    const {
        holdings,
        isLoading,
        isError,
        searchFilter,
        setSearchFilter,
        debouncedSearchFilter,
        chainOptions,
        selectedChainId,
        isChainShown,
        handleSelectChain,
        searchPlaceholder,
        networkLabelOf,
        holderLabelOf,
        zeroBalanceToggleLabel,
        toggleZeroBalances,
    } = useSwapFromAssetSelectionList(scope, excludeAsset)

    const renderItem = useCallback(
        ({ item }: { item: SwapPayHolding }) => (
            <AccountAssetItemView
                onPress={() => onAssetSelected(item)}
                style={styles.item}
                accountBalance={item}
                scope={item.scope}
                subtitle={
                    <PWText
                        style={styles.secondaryLabel}
                        numberOfLines={1}
                    >
                        {networkLabelOf(item.scope.chainId)}
                    </PWText>
                }
                footer={
                    <PWText
                        style={styles.secondaryLabel}
                        // Only an account name may be cut; a total wraps so its count stays readable.
                        numberOfLines={
                            item.holders.length === 1 ? 1 : undefined
                        }
                        testID='swap-from-holder-label'
                    >
                        {holderLabelOf(item)}
                    </PWText>
                }
                // A restricted holding can't be transferred: it stays listed so
                // the user knows it exists, but can't be picked.
                disabled={item.restriction !== null}
                showFrozenBadge={item.restriction !== null}
                showChainBadge={isChainShown}
                testID={
                    isChainShown
                        ? `asset-list-item-${item.scope.chainId}-${item.assetId}`
                        : `asset-list-item-${item.assetId}`
                }
            />
        ),
        [isChainShown, onAssetSelected, networkLabelOf, holderLabelOf, styles],
    )

    const renderListEmpty = () => {
        if (debouncedSearchFilter) {
            return (
                <EmptyState
                    visual='search'
                    placement='sheet'
                    title={emptyResultTitle}
                    body={emptyResultBody}
                />
            )
        }
        if (isError) return undefined
        // Without chips (one network or none can pay), the list would otherwise be blank.
        return selectedChainId !== null || chainOptions.length === 0 ? (
            <EmptyState
                visual='search'
                placement='sheet'
                title={emptyResultTitle}
                body={emptyChainResultBody}
            />
        ) : undefined
    }

    return (
        <AssetSelectionList
            data={holdings}
            renderItem={renderItem}
            keyExtractor={keyOf}
            searchValue={searchFilter}
            onSearchChange={setSearchFilter}
            searchPlaceholder={searchPlaceholder}
            isLoading={isLoading}
            skeletonCount={3}
            inBottomSheet
            ListEmptyComponent={renderListEmpty()}
            ListFooterComponent={
                zeroBalanceToggleLabel ? (
                    <PWButton
                        variant='link'
                        title={zeroBalanceToggleLabel}
                        onPress={toggleZeroBalances}
                        style={styles.zeroBalanceToggle}
                        testID='swap_from_zero_balance_toggle'
                    />
                ) : undefined
            }
            searchAccessory={
                chainOptions.length > 0 ? (
                    <FilterSelection<Nullable<ChainId>>
                        options={chainOptions}
                        selectedValue={selectedChainId}
                        onSelect={handleSelectChain}
                        testID='swap_from_chain_filter'
                    />
                ) : undefined
            }
        />
    )
}
