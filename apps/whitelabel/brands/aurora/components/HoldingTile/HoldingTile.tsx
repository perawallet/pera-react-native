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

import { getInitials } from '@perawallet/wallet-core-shared'
import { UIAvatar, UICard, UIText, UIView } from '@components/core'
import {
    formatAssetBalance,
    formatFiatTotal,
    type HoldingRowModel,
} from '@modules/portfolio'
import { nativeAssetIconOf } from '@utils/nativeAssetIcon'
import { useStyles } from './styles'

export type HoldingTileProps = {
    holding: HoldingRowModel
    currency: string
    onPress: (holding: HoldingRowModel) => void
}

export const HoldingTile = ({
    holding,
    currency,
    onPress,
}: HoldingTileProps) => {
    const styles = useStyles()

    return (
        <UICard
            onPress={() => onPress(holding)}
            accessibilityLabel={holding.name}
            style={styles.tile}
            testID={`holding-${holding.key}`}
        >
            <UIAvatar
                icon={nativeAssetIconOf(holding)}
                uri={holding.logoUri}
                svgXml={holding.logoSvg}
                fallbackText={getInitials(holding.symbol || holding.name)}
            />
            <UIView>
                <UIText
                    variant='heading'
                    numberOfLines={1}
                >
                    {formatFiatTotal(holding.fiatValue, currency)}
                </UIText>
                <UIText
                    variant='caption'
                    color='textSecondary'
                    numberOfLines={1}
                >
                    {formatAssetBalance(
                        holding.balance,
                        holding.decimals,
                        holding.symbol,
                    )}
                </UIText>
            </UIView>
        </UICard>
    )
}
