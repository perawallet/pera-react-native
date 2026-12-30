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

import type { StyleProp, ViewStyle } from 'react-native'
import { PWCheckbox, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { PriceImpactWarning } from '@perawallet/wallet-core-swaps'
import { useStyles } from './styles'

export type SwapPriceImpactAcknowledgementProps = {
    warning: PriceImpactWarning
    isAcknowledged: boolean
    onToggle: () => void
    isDisabled?: boolean
    testID: string
    checkboxTestID: string
    style?: StyleProp<ViewStyle>
}

export const SwapPriceImpactAcknowledgement = ({
    warning,
    isAcknowledged,
    onToggle,
    isDisabled,
    testID,
    checkboxTestID,
    style,
}: SwapPriceImpactAcknowledgementProps) => {
    const styles = useStyles()
    const { t } = useLanguage()

    const messageOf = (): string => {
        switch (warning.kind) {
            case 'very-high': {
                return t('swap.quote.high_price_impact_warning', {
                    impact: warning.percent.toDecimalPlaces(2).toString(),
                })
            }
            case 'usd-loss': {
                return t('swap.quote.usd_loss_warning', {
                    loss: warning.percent.toDecimalPlaces(2).toString(),
                })
            }
            case 'unknown': {
                return t('swap.quote.unknown_price_impact_warning')
            }
        }
    }

    return (
        <PWView
            style={[styles.container, style]}
            testID={testID}
        >
            <PWText style={styles.message}>{messageOf()}</PWText>
            <PWCheckbox
                label={t('swap.quote.price_impact_acknowledge')}
                isChecked={isAcknowledged}
                onPress={onToggle}
                isDisabled={isDisabled}
                testID={checkboxTestID}
            />
        </PWView>
    )
}
