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

import type {
    ChainScope,
    FeePreset,
} from '@perawallet/wallet-core-chain-contract'
import {
    PWIcon,
    PWRadioButton,
    PWText,
    PWTouchableOpacity,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { FeeAmount } from './FeeAmount'
import { FeeDetails } from './FeeDetails'
import { describeFeeRate } from './feeRate'
import { describeFeeWait } from './feeWait'
import { FEE_ROW_TEST_ID, type FeeRowProps } from './types'
import { useFeePresetPicker } from './useFeePresetPicker'
import { useStyles } from './styles'

type FeePresetPickerProps = {
    scope: ChainScope
    presets: readonly FeePreset[]
    selectedPreset: FeePreset
    onPresetChange: FeeRowProps['onPresetChange']
    accessory?: FeeRowProps['accessory']
}

// Full width rather than a KeyValueRow: the value column there is too narrow
// for a tier, its wait and two amounts on a small screen.
export const FeePresetPicker = ({
    scope,
    presets,
    selectedPreset,
    onPresetChange,
    accessory,
}: FeePresetPickerProps) => {
    const styles = useStyles()
    const { t, currentLanguage } = useLanguage()
    const { isExpanded, toggleExpanded, selectPreset } =
        useFeePresetPicker(onPresetChange)

    return (
        <PWView
            testID={FEE_ROW_TEST_ID}
            style={styles.section}
        >
            <PWTouchableOpacity
                testID='fee_preset_toggle'
                accessibilityRole='button'
                // react-native-web 0.21 drops accessibilityState; aria-* reaches both.
                aria-expanded={isExpanded}
                accessibilityHint={t('send_funds.fee.show_options')}
                style={styles.maxFeeRow}
                onPress={toggleExpanded}
            >
                <PWView style={styles.maxFeeLabel}>
                    <PWText
                        variant='bodyCompact'
                        style={styles.secondaryText}
                    >
                        {t('send_funds.confirmation.fee')}
                    </PWText>
                    <PWText
                        variant='caption'
                        style={styles.secondaryText}
                        testID='fee_preset_selected_label'
                    >
                        {t(
                            selectedPreset.label.key,
                            selectedPreset.label.params,
                        )}
                    </PWText>
                    <PWView
                        style={isExpanded ? styles.chevronExpanded : undefined}
                    >
                        <PWIcon
                            name='chevron-down'
                            size='sm'
                            variant='secondary'
                        />
                    </PWView>
                </PWView>
                <FeeAmount
                    scope={scope}
                    amount={selectedPreset.amount}
                    testID='fee_preset_selected_amount'
                />
            </PWTouchableOpacity>
            {isExpanded &&
                presets.map(preset => {
                    const { id, label, estimatedWaitSeconds, rate } = preset
                    const wait =
                        estimatedWaitSeconds === undefined
                            ? undefined
                            : describeFeeWait(estimatedWaitSeconds)
                    return (
                        <PWRadioButton
                            key={id}
                            testID={`fee_preset_${id}`}
                            isSelected={id === selectedPreset.id}
                            onPress={() => selectPreset(id)}
                        >
                            <PWView style={styles.presetRow}>
                                <PWView style={styles.presetLabel}>
                                    <PWText>
                                        {t(label.key, label.params)}
                                    </PWText>
                                    {wait && (
                                        <PWText
                                            variant='caption'
                                            style={styles.secondaryText}
                                            testID={`fee_preset_${id}_wait`}
                                        >
                                            {t(wait.key, wait.params)}
                                        </PWText>
                                    )}
                                    {rate && (
                                        <PWText
                                            variant='caption'
                                            style={styles.secondaryText}
                                            testID={`fee_preset_${id}_rate`}
                                        >
                                            {describeFeeRate(
                                                rate,
                                                currentLanguage,
                                            )}
                                        </PWText>
                                    )}
                                </PWView>
                                <FeeAmount
                                    scope={scope}
                                    amount={preset.amount}
                                    testID={`fee_preset_${id}_amount`}
                                />
                            </PWView>
                        </PWRadioButton>
                    )
                })}
            <FeeDetails
                scope={scope}
                preset={selectedPreset}
                isPresetNamed
                accessory={accessory}
            />
        </PWView>
    )
}
