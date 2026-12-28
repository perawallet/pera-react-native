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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { PWIcon, PWTouchableOpacity } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { SheetHeader, useBottomSheet } from '@modules/bottom-sheet'
import { ChainLabel } from '@modules/chain-ui/icon'
import { AddAssetView } from '@modules/assets/components/AddAssetView'
import { AddAssetInfoContent } from '@modules/assets/components/AddAssetInfoContent'
import { useStyles } from './styles'

export type AddAssetContentVariant = 'asset' | 'collectible'

export type AddAssetContentProps = {
    variant?: AddAssetContentVariant
    /** The network chip the sheet opens on; null opens on All. */
    chainId: Nullable<ChainId>
    /** Names the sheet's network and says other networks need no opt-in. */
    isMultiChain?: boolean
}

export const AddAssetContent = ({
    variant = 'asset',
    chainId,
    isMultiChain = false,
}: AddAssetContentProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const { request: requestBottomSheet } = useBottomSheet()

    const title =
        variant === 'collectible'
            ? t('add_asset.collectible_title')
            : t('add_asset.title')

    const handleOpenInfo = () => {
        void requestBottomSheet<void>({
            contents: <AddAssetInfoContent />,
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
    }

    return (
        <>
            <SheetHeader
                title={title}
                subtitle={
                    isMultiChain && chainId ? (
                        <ChainLabel chainId={chainId} />
                    ) : undefined
                }
                rightAction={
                    <PWTouchableOpacity
                        style={styles.headerAction}
                        onPress={handleOpenInfo}
                        accessibilityRole='button'
                        accessibilityLabel={t('common.more_info.label')}
                        testID='add_asset_info_button'
                    >
                        <PWIcon
                            name='info'
                            size='md'
                        />
                    </PWTouchableOpacity>
                }
            />
            <AddAssetView
                variant={variant}
                chainId={chainId}
                isMultiChain={isMultiChain}
            />
        </>
    )
}
