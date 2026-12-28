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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { PWIcon, PWText, PWView } from '@components/core'
import { AssetAmount } from '@components/AssetAmount'
import { AssetIcon } from '@components/AssetIcon'
import { PreferredAmount } from '@components/PreferredAmount'
import { useLanguage } from '@hooks/useLanguage'
import type { BalanceImpactItem } from '../../BalanceImpactSummary'
import { BalanceImpactSubtitle } from '../../BalanceImpactSummary/BalanceImpactSubtitle'
import { CollectibleRowText } from '../../BalanceImpactSummary/CollectibleRowText'
import { FullBalanceRowText } from '../../BalanceImpactSummary/FullBalanceRowText'
import { NOTHING, emptySideCopyOf, type EmptySide } from '../emptySide'
import { estimateOf } from './estimateOf'
import { useStyles } from './styles'

export type WalletChangeRowProps = {
    label: string
    /** Unset when nothing moves on this side. */
    item?: Optional<BalanceImpactItem>
    /** With no item: what the empty side says. */
    empty?: EmptySide
    /** Where `item` is priced when it carries no price of its own. */
    scope?: ChainScope
    testID?: string
}

export const WalletChangeRow = ({
    label,
    item,
    empty: emptySide = NOTHING,
    scope,
    testID,
}: WalletChangeRowProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const empty = emptySideCopyOf(emptySide)

    const isPlainAmount = !!item && !item.isCollectible && !item.isFullBalance

    return (
        <PWView
            style={styles.row}
            testID={testID}
        >
            {item ? (
                <AssetIcon
                    chainId={item.chainId}
                    asset={item.asset}
                    size='lg'
                    shape={item.isCollectible ? 'square' : 'circle'}
                />
            ) : (
                <PWView style={styles.emptyIcon}>
                    <PWIcon
                        name={empty.iconName}
                        size='sm'
                        variant='secondary'
                    />
                </PWView>
            )}
            <PWView style={styles.info}>
                <PWText style={styles.label}>{label}</PWText>
                {!item && (
                    <PWText
                        variant='h3'
                        weight={600}
                        style={styles.amount}
                    >
                        {t(empty.title.key, empty.title.params)}
                    </PWText>
                )}
                {!item && empty.captionKey && (
                    <PWText
                        variant='captionMedium'
                        weight={400}
                        style={styles.label}
                    >
                        {t(empty.captionKey)}
                    </PWText>
                )}
                {isPlainAmount && (
                    <AssetAmount
                        chainId={item.chainId}
                        asset={item.asset}
                        value={item.amount && estimateOf(item.amount)}
                        isLoading={item.isAmountLoading}
                        variant='h3'
                        weight={600}
                        style={styles.amount}
                        numberOfLines={1}
                    />
                )}
                {isPlainAmount && !item.amount && (
                    <BalanceImpactSubtitle>
                        {item.asset.unitName ?? item.assetId}
                    </BalanceImpactSubtitle>
                )}
                {item?.isCollectible && <CollectibleRowText item={item} />}
                {item && !item.isCollectible && item.isFullBalance && (
                    <FullBalanceRowText item={item} />
                )}
            </PWView>
            {isPlainAmount && item.isNewAsset && (
                <PWText
                    variant='captionMedium'
                    weight={400}
                    style={styles.fiat}
                >
                    {t('signing.balance_impact.new_asset')}
                </PWText>
            )}
            {isPlainAmount && !item.isNewAsset && !!item.amount && (
                <PreferredAmount
                    sourceAmount={item.amount}
                    sourceAssetId={item.assetId}
                    usdPrice={item.usdPrice}
                    scope={scope}
                    variant='bodyLarge'
                    style={styles.fiat}
                />
            )}
        </PWView>
    )
}
