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

import type { Nullable } from '@perawallet/wallet-core-shared'
import { PWRadioButton, PWText, PWView } from '@components/core'
import { SheetHeader, useBottomSheetResult } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import type { SecondaryCryptoOption } from '@hooks/useSecondaryCrypto'
import { useStyles } from './styles'

type SecondaryCryptoSheetProps = {
    options: SecondaryCryptoOption[]
    selectedSymbol: Nullable<string>
}

export const SecondaryCryptoSheet = ({
    options,
    selectedSymbol,
}: SecondaryCryptoSheetProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const { resolve } = useBottomSheetResult<string>()

    return (
        <PWView
            style={styles.container}
            testID='secondary_crypto_sheet'
        >
            <SheetHeader
                title={t('settings.currency.secondary_crypto.picker')}
            />
            {options.map(option => (
                <PWRadioButton
                    key={option.symbol}
                    onPress={() => resolve(option.symbol)}
                    isSelected={selectedSymbol === option.symbol}
                    testID={`secondary_crypto_option_${option.symbol.toLowerCase()}`}
                >
                    <PWText variant='bodyLarge'>
                        <PWText
                            variant='bodyLarge'
                            weight={700}
                        >
                            {option.symbol}
                        </PWText>
                        {` (${option.name})`}
                    </PWText>
                </PWRadioButton>
            ))}
        </PWView>
    )
}
