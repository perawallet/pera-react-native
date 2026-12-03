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
import { PWIcon, PWInput, PWText, PWView } from '@components/core'
import { FilterSelection } from '@components/FilterSelection'
import { useLanguage } from '@hooks/useLanguage'
import {
    BALANCE_PRESETS,
    MAX_BALANCE_PERCENT,
    MIN_BALANCE_PERCENT,
    type BalancePreset,
} from './constants'
import { useStyles } from './styles'

type BalancePercentageSectionProps = {
    text: string
    onTextChange: (text: string) => void
    selectedPreset: Nullable<BalancePreset>
    onPresetSelect: (preset: BalancePreset) => void
    isError: boolean
}

export const BalancePercentageSection = ({
    text,
    onTextChange,
    selectedPreset,
    onPresetSelect,
    isError,
}: BalancePercentageSectionProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    const options = BALANCE_PRESETS.map(preset => ({
        value: preset,
        label: preset === 100 ? t('swap.configuration.max') : `${preset}%`,
        testID: `swap-config-balance-chip-${preset}`,
    }))

    const handleSelect = (preset: Nullable<BalancePreset>) => {
        if (preset !== null) onPresetSelect(preset)
    }

    return (
        <PWView>
            <PWView style={styles.section}>
                <PWInput
                    label={t('swap.configuration.balance_percentage')}
                    variant='body'
                    value={text}
                    onChangeText={onTextChange}
                    keyboardType='number-pad'
                    placeholder={t('swap.configuration.balance_custom_hint')}
                    containerStyle={styles.inputContainer}
                    inputContainerStyle={styles.inputInnerContainer}
                    inputStyle={styles.input}
                    renderErrorMessage={false}
                    testID='swap-config-balance-input'
                />
                {isError && (
                    <PWView style={styles.errorRow}>
                        <PWIcon
                            name='warning'
                            variant='error'
                            size='sm'
                        />
                        <PWText
                            variant='caption'
                            style={styles.errorText}
                        >
                            {t('swap.configuration.balance_error', {
                                min: MIN_BALANCE_PERCENT,
                                max: MAX_BALANCE_PERCENT,
                            })}
                        </PWText>
                    </PWView>
                )}
            </PWView>
            <FilterSelection<Nullable<BalancePreset>>
                options={options}
                selectedValue={selectedPreset}
                onSelect={handleSelect}
                contentContainerStyle={styles.optionRow}
            />
        </PWView>
    )
}
