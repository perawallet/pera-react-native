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
import { FilterSelection, type FilterOption } from '@components/FilterSelection'
import { useLanguage } from '@hooks/useLanguage'
import {
    CUSTOM_SLIPPAGE_KEY,
    MAX_SLIPPAGE,
    MAX_SLIPPAGE_DECIMALS,
    MIN_SLIPPAGE,
    SLIPPAGE_PRESETS,
    type SlippageInputError,
    type SlippageOption,
    type SlippagePreset,
} from './constants'
import { useStyles } from './styles'

type SlippageToleranceSectionProps = {
    text: string
    onTextChange: (text: string) => void
    selectedPreset: Nullable<SlippagePreset>
    onOptionSelect: (option: SlippageOption) => void
    error: Nullable<SlippageInputError>
}

export const SlippageToleranceSection = ({
    text,
    onTextChange,
    selectedPreset,
    onOptionSelect,
    error,
}: SlippageToleranceSectionProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    const options: FilterOption<SlippageOption>[] = [
        {
            value: CUSTOM_SLIPPAGE_KEY,
            label: t('swap.configuration.custom'),
            testID: 'swap-config-slippage-chip-custom',
        },
        ...SLIPPAGE_PRESETS.map(preset => ({
            value: preset,
            label: `${preset}%`,
            testID: `swap-config-slippage-chip-${preset}`,
        })),
    ]

    const errorMessage =
        error === 'too_many_decimals'
            ? t('swap.configuration.slippage_decimals_error', {
                  max: MAX_SLIPPAGE_DECIMALS,
              })
            : t('swap.configuration.slippage_error', {
                  min: MIN_SLIPPAGE,
                  max: MAX_SLIPPAGE,
              })

    const handleSelect = (option: Nullable<SlippageOption>) => {
        if (option !== null) onOptionSelect(option)
    }

    return (
        <PWView>
            <PWView style={styles.section}>
                <PWInput
                    label={t('swap.configuration.slippage_tolerance')}
                    variant='body'
                    value={text}
                    onChangeText={onTextChange}
                    keyboardType='decimal-pad'
                    placeholder={t('swap.configuration.slippage_custom_hint')}
                    containerStyle={styles.inputContainer}
                    inputContainerStyle={styles.inputInnerContainer}
                    inputStyle={styles.input}
                    renderErrorMessage={false}
                    testID='swap-config-slippage-input'
                />
                {error !== null && (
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
                            {errorMessage}
                        </PWText>
                    </PWView>
                )}
            </PWView>
            <FilterSelection<Nullable<SlippageOption>>
                options={options}
                selectedValue={selectedPreset}
                onSelect={handleSelect}
                contentContainerStyle={styles.optionRow}
            />
        </PWView>
    )
}
