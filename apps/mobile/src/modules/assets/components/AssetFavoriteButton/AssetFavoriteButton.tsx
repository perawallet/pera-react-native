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

import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'
import { useAssetFavoriteButton } from './useAssetFavoriteButton'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    PWRoundIcon,
    PWTouchableOpacity,
    type PWTouchableOpacityProps,
} from '@components/core'

export type AssetFavoriteButtonProps = {
    assetId: string
    scope: ChainScope
    isFavorite?: boolean
} & Omit<PWTouchableOpacityProps, 'onPress'>

export const AssetFavoriteButton = ({
    assetId,
    scope,
    isFavorite,
    style,
    ...rest
}: AssetFavoriteButtonProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        handleToggleFavorite,
        isVisible,
        isDisabled,
        isUnavailableOnNetwork,
    } = useAssetFavoriteButton(assetId, isFavorite, scope)

    if (!isVisible) return null

    return (
        <PWTouchableOpacity
            testID='asset_favorite_button'
            onPress={handleToggleFavorite}
            // Unavailable stays tappable so the press can explain why —
            // only the visual disabled state applies.
            disabled={isDisabled && !isUnavailableOnNetwork}
            style={[isUnavailableOnNetwork && styles.unavailable, style]}
            {...rest}
            accessibilityRole='button'
            accessibilityLabel={t(
                isFavorite
                    ? 'discover.dapp_row.unfavorite'
                    : 'discover.dapp_row.favorite',
            )}
        >
            <PWRoundIcon
                icon={isFavorite ? 'star-filled' : 'star'}
                size='sm'
                variant={isFavorite ? 'favorite' : 'secondary'}
                style={styles.icon}
            />
        </PWTouchableOpacity>
    )
}
