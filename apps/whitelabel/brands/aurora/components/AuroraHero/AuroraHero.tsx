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

import { useTheme } from '@rneui/themed'
import { UICard, UISkeleton, UIText, UIView } from '@components/core'
import { formatFiatTotal, type UsePortfolioResult } from '@modules/portfolio'
import { useT } from '@base/i18n'
import { HeroAction } from './HeroAction'
import { useStyles } from './styles'

export type AuroraHeroProps = {
    portfolio: UsePortfolioResult
    onSend: () => void
    onReceive: () => void
}

export const AuroraHero = ({
    portfolio,
    onSend,
    onReceive,
}: AuroraHeroProps) => {
    const t = useT()
    const styles = useStyles()
    const { theme } = useTheme()

    return (
        <UICard tone='primary'>
            <UIView style={styles.total}>
                <UIText
                    variant='label'
                    color='onPrimary'
                    align='center'
                >
                    {t('portfolio.title')}
                </UIText>
                {portfolio.isLoading ? (
                    <UISkeleton
                        width='60%'
                        height={theme.controlHeight.lg}
                    />
                ) : (
                    <UIText
                        variant='display'
                        color='onPrimary'
                        align='center'
                        testID='portfolio-total'
                    >
                        {formatFiatTotal(
                            portfolio.totalFiat,
                            portfolio.currency,
                        )}
                    </UIText>
                )}
                {portfolio.isTotalPartial ? (
                    <UIText
                        variant='caption'
                        color='onPrimary'
                        align='center'
                    >
                        {t('portfolio.partial_total')}
                    </UIText>
                ) : null}
                {portfolio.hasFiatTotal ? null : (
                    <UIText
                        variant='caption'
                        color='onPrimary'
                        align='center'
                    >
                        {t('portfolio.no_fiat_total')}
                    </UIText>
                )}
            </UIView>
            <UIView style={styles.actions}>
                <HeroAction
                    icon='arrow-up-right'
                    label={t('portfolio.send')}
                    onPress={onSend}
                    testID='portfolio-send'
                />
                <HeroAction
                    icon='arrow-down-left'
                    label={t('portfolio.receive')}
                    onPress={onReceive}
                    testID='portfolio-receive'
                />
            </UIView>
        </UICard>
    )
}
