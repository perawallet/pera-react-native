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

import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    UIAmountInput,
    UIButton,
    UIScreen,
    UIText,
    UIView,
} from '@components/core'
import { formatExactActivityAmount } from '@modules/activity'
import { useT } from '../../../../i18n'
import type { AmountError } from '../../utils/validateAmount'
import { useAmountScreen } from './useAmountScreen'
import { useStyles } from './styles'

const AMOUNT_ERROR_COPY: Record<AmountError, I18nKey> = {
    empty: i18nKey('send.amount.errors.empty'),
    zero: i18nKey('send.amount.errors.zero'),
    exceedsSpendable: i18nKey('send.amount.errors.exceeds_spendable'),
    tooManyDecimals: i18nKey('send.amount.errors.too_many_decimals'),
}

export const AmountScreen = () => {
    const t = useT()
    const styles = useStyles()
    const {
        asset,
        amount,
        setAmount,
        maxAmount,
        isMaxDisabled,
        setMax,
        error,
        canContinue,
        next,
        goBack,
    } = useAmountScreen()
    const symbol = asset?.symbol ?? ''
    const decimals = asset?.decimals ?? 0

    return (
        <UIScreen
            title={t('send.amount.title')}
            onBack={goBack}
            backLabel={t('common.back')}
            isScrollable
            footer={
                <UIButton
                    title={t('send.amount.continue')}
                    onPress={next}
                    isDisabled={!canContinue}
                    testID='send-amount-continue'
                />
            }
        >
            <UIAmountInput
                value={amount}
                onChange={setAmount}
                decimals={decimals}
                symbol={symbol}
                label={t('send.amount.label')}
                error={
                    error
                        ? t(AMOUNT_ERROR_COPY[error], { symbol, decimals })
                        : undefined
                }
                testID='send-amount-input'
            />
            <UIView style={styles.maxRow}>
                <UIView style={styles.available}>
                    {maxAmount ? (
                        <UIText
                            variant='caption'
                            color='textSecondary'
                        >
                            {t('send.amount.available', {
                                amount: formatExactActivityAmount(
                                    maxAmount,
                                    decimals,
                                    symbol,
                                ),
                            })}
                        </UIText>
                    ) : null}
                </UIView>
                <UIButton
                    title={t('send.amount.max')}
                    variant='ghost'
                    onPress={setMax}
                    isDisabled={isMaxDisabled}
                    testID='send-amount-max'
                />
            </UIView>
        </UIScreen>
    )
}
