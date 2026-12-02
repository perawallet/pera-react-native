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

import type { Decimal } from 'decimal.js'
import { useTheme } from '@rneui/themed'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { getInitials, type Nullable } from '@perawallet/wallet-core-shared'
import {
    UIAvatar,
    UIButton,
    UISkeleton,
    UIText,
    UIView,
} from '@components/core'
import { formatAssetBalance, formatFiatTotal } from '@modules/portfolio'
import { nativeAssetIconOf } from '@utils/nativeAssetIcon'
import { useT } from '../../../../i18n'
import { useStyles } from './styles'

export type AssetDetailHeaderProps = {
    assetId: string
    chainId: ChainId
    asset: Nullable<PeraAsset>
    /** Display units. */
    balance: Decimal
    fiatValue: Nullable<Decimal>
    currency: string
    isLoading: boolean
    onSend: () => void
    onReceive: () => void
}

export const AssetDetailHeader = ({
    assetId,
    chainId,
    asset,
    balance,
    fiatValue,
    currency,
    isLoading,
    onSend,
    onReceive,
}: AssetDetailHeaderProps) => {
    const t = useT()
    const styles = useStyles()
    const { theme } = useTheme()
    const symbol = asset?.unitName ?? ''
    const name = asset?.name || symbol || assetId

    return (
        <UIView style={styles.container}>
            <UIAvatar
                icon={nativeAssetIconOf({ chainId, assetId })}
                uri={asset?.peraMetadata?.logo ?? undefined}
                svgXml={asset?.peraMetadata?.logoSvg ?? undefined}
                fallbackText={getInitials(symbol || name)}
                size='lg'
            />
            {isLoading ? (
                <>
                    <UISkeleton
                        width='30%'
                        height={theme.spacing.lg}
                    />
                    <UISkeleton
                        width='60%'
                        height={theme.controlHeight.md}
                    />
                    <UISkeleton
                        width='25%'
                        height={theme.spacing.lg}
                    />
                </>
            ) : (
                <>
                    <UIText color='textSecondary'>{name}</UIText>
                    <UIText
                        variant='display'
                        testID='asset-balance'
                    >
                        {formatAssetBalance(
                            balance,
                            asset?.decimals ?? 0,
                            symbol,
                        )}
                    </UIText>
                    <UIText color='textSecondary'>
                        {formatFiatTotal(fiatValue, currency)}
                    </UIText>
                </>
            )}
            <UIView style={styles.actions}>
                <UIView style={styles.action}>
                    <UIButton
                        title={t('portfolio.send')}
                        icon='arrow-up-right'
                        onPress={onSend}
                        testID='asset-send'
                    />
                </UIView>
                <UIView style={styles.action}>
                    <UIButton
                        variant='secondary'
                        title={t('portfolio.receive')}
                        icon='arrow-down-left'
                        onPress={onReceive}
                        testID='asset-receive'
                    />
                </UIView>
            </UIView>
            <UIView style={styles.sectionTitle}>
                <UIText variant='heading'>{t('activity.title')}</UIText>
            </UIView>
        </UIView>
    )
}
