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

import {
    UIBanner,
    UIButton,
    UIListRow,
    UIScreen,
    UIView,
} from '@components/core'
import { formatExactActivityAmount } from '@modules/activity'
import { useT } from '../../../../i18n'
import { RecipientSafetyNotice } from '../../components/RecipientSafetyNotice'
import { useReviewScreen } from './useReviewScreen'
import { useStyles } from './styles'

export const ReviewScreen = () => {
    const t = useT()
    const styles = useStyles()
    const {
        asset,
        recipient,
        amount,
        fee,
        nativeSymbol,
        nativeDecimals,
        isNativeSend,
        total,
        warnings,
        recipientSafety,
        scope,
        hasFeeShortfall,
        isFeeError,
        retryFee,
        isReady,
        confirm,
        isSubmitting,
        goBack,
    } = useReviewScreen()
    const symbol = asset?.symbol ?? ''
    const decimals = asset?.decimals ?? 0

    return (
        <UIScreen
            title={t('send.review.title')}
            onBack={goBack}
            backLabel={t('common.back')}
            isScrollable
            footer={
                <UIButton
                    title={t('send.review.confirm')}
                    onPress={confirm}
                    isDisabled={!isReady}
                    isLoading={isSubmitting}
                    testID='send-review-confirm'
                />
            }
        >
            <UIView style={styles.notices}>
                {warnings.map(warning => (
                    <UIBanner
                        key={warning.title.key}
                        tone='negative'
                        title={t(warning.title.key, warning.title.params ?? {})}
                        body={warning.body
                            .map(paragraph =>
                                t(paragraph.key, paragraph.params ?? {}),
                            )
                            .join('\n')}
                    />
                ))}
                {recipient ? (
                    <RecipientSafetyNotice
                        safety={recipientSafety}
                        recipient={recipient}
                        scope={scope}
                    />
                ) : null}
                {hasFeeShortfall ? (
                    <UIBanner
                        tone='negative'
                        title={t('send.review.fee_shortfall_title', {
                            symbol: nativeSymbol,
                        })}
                        body={t('send.review.fee_shortfall_body', {
                            symbol: nativeSymbol,
                        })}
                    />
                ) : null}
                {isFeeError ? (
                    <UIBanner
                        tone='negative'
                        title={t('send.review.fee_error_title')}
                        actionLabel={t('common.try_again')}
                        onAction={retryFee}
                    />
                ) : null}
            </UIView>
            <UIListRow
                title={t('send.review.amount')}
                value={
                    amount
                        ? formatExactActivityAmount(amount, decimals, symbol)
                        : undefined
                }
                testID='send-review-amount'
            />
            <UIListRow
                title={t('send.review.to')}
                subtitle={recipient ?? undefined}
                testID='send-review-recipient'
            />
            <UIListRow
                title={t('send.review.fee')}
                value={
                    fee
                        ? formatExactActivityAmount(
                              fee,
                              nativeDecimals,
                              nativeSymbol,
                          )
                        : t('send.review.fee_pending')
                }
                testID='send-review-fee'
            />
            {isNativeSend ? (
                <UIListRow
                    title={t('send.review.total')}
                    value={formatExactActivityAmount(total, decimals, symbol)}
                    testID='send-review-total'
                />
            ) : null}
        </UIScreen>
    )
}
