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

import { PWView } from '@components/core'
import { CurrencyAmount } from '@components/CurrencyAmount'
import { TrendIndicator } from '@components/TrendIndicator'
import type { AssetUnitPrice } from '../../utils/assetUnitPrice'
import { useStyles } from './styles'

export type AssetPriceLineProps = {
    price: AssetUnitPrice
}

export const AssetPriceLine = ({ price }: AssetPriceLineProps) => {
    const styles = useStyles()

    return (
        <PWView
            style={styles.container}
            testID='asset_price_line'
        >
            <CurrencyAmount
                currency={price.displayCurrency}
                assetId={price.currencyAssetId}
                chainId={price.currencyChainId}
                isFiat={price.currencyAssetId === null}
                value={price.value}
                precision='unitPrice'
                showSymbol
                variant='body'
                style={styles.price}
                numberOfLines={1}
            />
            {price.change24hPercent === null ? null : (
                <PWView style={styles.trend}>
                    <TrendIndicator
                        percentage={price.change24hPercent}
                        variant='body'
                        hasIconBackground
                        shouldHideIconWhenZero
                    />
                </PWView>
            )}
        </PWView>
    )
}
