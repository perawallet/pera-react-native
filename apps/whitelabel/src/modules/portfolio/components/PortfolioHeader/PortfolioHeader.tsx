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
import type { Nullable } from '@perawallet/wallet-core-shared'
import { UIButton, UIIcon, UISkeleton, UIText, UIView } from '@components/core'
import { useT } from '../../../../i18n'
import { formatFiatTotal } from '../../utils/formatFiatTotal'
import { useStyles } from './styles'

export type PortfolioHeaderProps = {
    totalFiat: Nullable<Decimal>
    isTotalPartial: boolean
    hasFiatTotal: boolean
    currency: string
    isLoading: boolean
    onSend: () => void
    onReceive: () => void
}

export const PortfolioHeader = ({
    totalFiat,
    isTotalPartial,
    hasFiatTotal,
    currency,
    isLoading,
    onSend,
    onReceive,
}: PortfolioHeaderProps) => {
    const t = useT()
    const styles = useStyles()
    const { theme } = useTheme()

    return (
        <UIView style={styles.container}>
            <UIText color='textSecondary'>{t('portfolio.title')}</UIText>
            {isLoading ? (
                <UISkeleton
                    width='50%'
                    height={theme.controlHeight.md}
                />
            ) : (
                <UIText
                    variant='display'
                    testID='portfolio-total'
                >
                    {formatFiatTotal(totalFiat, currency)}
                </UIText>
            )}
            {isTotalPartial ? (
                <UIView style={styles.notice}>
                    <UIIcon
                        name='info'
                        size='sm'
                        color='textSecondary'
                    />
                    <UIText
                        variant='caption'
                        color='textSecondary'
                    >
                        {t('portfolio.partial_total')}
                    </UIText>
                </UIView>
            ) : null}
            {hasFiatTotal ? null : (
                <UIText
                    variant='caption'
                    color='textSecondary'
                >
                    {t('portfolio.no_fiat_total')}
                </UIText>
            )}
            <UIView style={styles.actions}>
                <UIView style={styles.action}>
                    <UIButton
                        title={t('portfolio.send')}
                        icon='arrow-up-right'
                        onPress={onSend}
                        testID='portfolio-send'
                    />
                </UIView>
                <UIView style={styles.action}>
                    <UIButton
                        variant='secondary'
                        title={t('portfolio.receive')}
                        icon='arrow-down-left'
                        onPress={onReceive}
                        testID='portfolio-receive'
                    />
                </UIView>
            </UIView>
        </UIView>
    )
}
