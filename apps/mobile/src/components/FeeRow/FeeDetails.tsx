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

import type { ReactNode } from 'react'
import type {
    ChainScope,
    FeePreset,
} from '@perawallet/wallet-core-chain-contract'
import { useChainHasL1DataFee } from '@perawallet/wallet-core-chain-shared'
import { PWText, PWView } from '@components/core'
import { InfoButton } from '@components/InfoButton'
import { useLanguage } from '@hooks/useLanguage'
import { FeeAmount } from './FeeAmount'
import { describeFeeRate } from './feeRate'
import { useStyles } from './styles'

type FeeDetailsProps = {
    scope: ChainScope
    preset: FeePreset
    /** Names the preset on the max fee, for a sender who picked it. */
    isPresetNamed: boolean
    /** Rendered beside the max fee label, or alone on a preset without one. */
    accessory?: ReactNode
}

/** The lines under a fee that only some presets have; a missing one is left out. */
export const FeeDetails = ({
    scope,
    preset,
    isPresetNamed,
    accessory,
}: FeeDetailsProps) => {
    const styles = useStyles()
    const { t, currentLanguage } = useLanguage()
    const hasL1DataFee = useChainHasL1DataFee(scope.chainId)
    const { label, parts, rate, maxAmount } = preset

    return (
        <>
            {parts?.map((part, index) => (
                <PWView
                    key={`${part.label.key}_${index}`}
                    testID={`fee_part_${index}`}
                    style={styles.detailRow}
                >
                    <PWText
                        variant='caption'
                        style={[styles.detailLabel, styles.secondaryText]}
                    >
                        {t(part.label.key, part.label.params)}
                    </PWText>
                    <FeeAmount
                        scope={scope}
                        amount={part.amount}
                    />
                </PWView>
            ))}
            {rate && (
                <PWView
                    testID='fee_rate'
                    style={styles.detailRow}
                >
                    <PWText
                        variant='caption'
                        style={styles.secondaryText}
                    >
                        {t('send_funds.fee.rate')}
                    </PWText>
                    <PWText
                        variant='caption'
                        style={styles.secondaryText}
                    >
                        {describeFeeRate(rate, currentLanguage)}
                    </PWText>
                </PWView>
            )}
            {maxAmount ? (
                <PWView style={styles.detailRow}>
                    <PWView style={styles.detailLabel}>
                        <PWText
                            variant='caption'
                            style={styles.secondaryText}
                        >
                            {isPresetNamed
                                ? t('send_funds.fee.max_fee_for_preset', {
                                      preset: t(label.key, label.params),
                                  })
                                : t('send_funds.fee.max_fee')}
                        </PWText>
                        <InfoButton
                            testID='fee_max_info'
                            title={t('send_funds.fee.max_fee')}
                        >
                            {t(
                                hasL1DataFee
                                    ? 'send_funds.fee.max_fee_info_l1'
                                    : 'send_funds.fee.max_fee_info',
                            )}
                        </InfoButton>
                        {accessory}
                    </PWView>
                    <FeeAmount
                        scope={scope}
                        amount={maxAmount}
                        testID='fee_preset_max'
                    />
                </PWView>
            ) : (
                accessory && (
                    <PWView style={styles.detailLabel}>{accessory}</PWView>
                )
            )}
        </>
    )
}
