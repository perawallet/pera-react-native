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

import { PWDivider, PWSheetLayout, PWText, PWView } from '@components/core'
import { ConfirmAction, CONFIRM_ACTION_LAYOUT } from '@components/ConfirmAction'
import { SheetHeader } from '@modules/bottom-sheet'
import { SwapPriceImpactAcknowledgement } from '../SwapPriceImpactAcknowledgement'
import { useLanguage } from '@hooks/useLanguage'
import { AccountDisplay } from '@components/AccountDisplay'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { SwapQuote } from '@perawallet/wallet-core-swaps'
import { useSwapConfirmation } from './useSwapConfirmation'
import { useSwapConfirmationActions } from './useSwapConfirmationActions'
import { SwapAssetSection } from './SwapAssetSection'
import { SwapDetailsSection } from './SwapDetailsSection'
import { useStyles } from './styles'

export type SwapConfirmationResult =
    | { kind: 'confirm'; isPaidOutLater: boolean; isUnconfirmed?: boolean }
    | { kind: 'cancelled' }
    // Shared-account swap proposed to the backend; the co-signer must approve
    // from their inbox before it submits. The form shows an informational
    // toast rather than the swap-completed one.
    | { kind: 'pending-cosign' }
    // The quote outlived its TTL — the swap never executed; the form
    // re-quotes and asks the user to confirm the fresh rate. `isApprovalSent`:
    // a token approval already landed. `hasHigherFee`: a fee went up, so the
    // re-quote wasn't taken.
    | { kind: 'stale-quote'; isApprovalSent?: boolean; hasHigherFee?: boolean }
    // title is only set for a resolved submission-phase failure; other
    // phases fall back to the caller's default title.
    | {
          kind: 'error'
          message: string
          title?: string
          isPartlySent?: boolean
      }

export type SwapConfirmationContentProps = {
    scope: ChainScope
    quote: SwapQuote
    canChooseProvider: boolean
}

export const SwapConfirmationContent = ({
    scope,
    quote,
    canChooseProvider,
}: SwapConfirmationContentProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    const { swapStatus, handleSlideConfirm, handleClose } =
        useSwapConfirmationActions({ quote, canChooseProvider })

    const {
        swapAccount,
        receiveScope,
        inAsset,
        outAsset,
        isProcessing,
        payDisplay,
        receiveDisplay,
        payFiatValue,
        receiveFiatValue,
        rateDisplay,
        minimumReceivedDisplay,
        peraFeeDisplay,
        providerFeeDisplay,
        networkFeeDisplay,
        insufficientFeeMessage,
        highNetworkFeeMessage,
        slippageDisplay,
        priceImpactWarning,
        isPriceImpactAcknowledged,
        isConfirmAllowed,
        togglePriceImpactAcknowledgement,
        priceImpactDisplay,
        priceImpactStyle,
        crossChainNote,
    } = useSwapConfirmation({ scope, quote, swapStatus })

    const feeWarnings = (
        <>
            {highNetworkFeeMessage && (
                <PWView
                    style={styles.warningBanner}
                    testID='swap-confirm-high-network-fee'
                >
                    <PWText style={styles.warningText}>
                        {highNetworkFeeMessage}
                    </PWText>
                </PWView>
            )}

            {insufficientFeeMessage && (
                <PWView
                    style={styles.warningBanner}
                    testID='swap-confirm-insufficient-fee'
                >
                    <PWText style={styles.warningText}>
                        {insufficientFeeMessage}
                    </PWText>
                </PWView>
            )}
        </>
    )

    return (
        <PWSheetLayout
            horizontalPadding='none'
            header={
                <>
                    <SheetHeader
                        onClose={handleClose}
                        testID='swap-confirm'
                        title={
                            <PWView style={styles.headerCenter}>
                                <PWText variant='h4'>
                                    {t('swap.quote.confirm_swap')}
                                </PWText>
                                {swapAccount && (
                                    <AccountDisplay
                                        account={swapAccount}
                                        chainId={scope.chainId}
                                        iconProps={{ size: 'sm' }}
                                        textProps={{ variant: 'caption' }}
                                        showChevron={false}
                                        style={styles.accountRow}
                                    />
                                )}
                            </PWView>
                        }
                    />
                    {/* The footer doesn't scroll, so beside the price impact
                    block these stay on screen up here instead. */}
                    {priceImpactWarning &&
                        (highNetworkFeeMessage || insufficientFeeMessage) && (
                            <PWView style={styles.headerWarnings}>
                                {feeWarnings}
                            </PWView>
                        )}
                </>
            }
            footer={
                <PWView style={styles.footer}>
                    {priceImpactWarning && (
                        <SwapPriceImpactAcknowledgement
                            warning={priceImpactWarning}
                            isAcknowledged={isPriceImpactAcknowledged}
                            onToggle={togglePriceImpactAcknowledgement}
                            isDisabled={
                                isProcessing || swapStatus === 'success'
                            }
                            testID='swap-confirm-warning'
                            checkboxTestID='swap-confirm-price-impact-acknowledge'
                        />
                    )}

                    {!priceImpactWarning && feeWarnings}
                    <ConfirmAction
                        title={t('swap.quote.slide_to_confirm')}
                        // The slide reports after its animation, so an untick
                        // in that window must still count.
                        onConfirm={() => {
                            if (isConfirmAllowed) void handleSlideConfirm()
                        }}
                        isLoading={isProcessing}
                        isConfirmed={swapStatus === 'success'}
                        isDisabled={!isConfirmAllowed}
                        style={CONFIRM_ACTION_LAYOUT}
                        testID='swap-confirm-slide'
                    />
                </PWView>
            }
        >
            <PWView style={styles.assetsGroup}>
                <SwapAssetSection
                    asset={inAsset}
                    swapAsset={quote.assetIn}
                    chainId={scope.chainId}
                    amountDisplay={payDisplay}
                    fiatValue={payFiatValue}
                />

                <PWView style={styles.toDivider}>
                    <PWDivider style={styles.toDividerLine} />
                    <PWText
                        variant='caption'
                        style={styles.toLabel}
                    >
                        {t('swap.form.to')}
                    </PWText>
                    <PWDivider style={styles.toDividerLine} />
                </PWView>

                <SwapAssetSection
                    asset={outAsset}
                    swapAsset={quote.assetOut}
                    chainId={quote.assetOut.ref.chainId}
                    amountDisplay={receiveDisplay}
                    fiatValue={receiveFiatValue}
                />
            </PWView>

            <PWDivider style={styles.detailsDivider} />

            <SwapDetailsSection
                quote={quote}
                sourceChainId={scope.chainId}
                receiveScope={receiveScope}
                rateDisplay={rateDisplay}
                minimumReceivedDisplay={minimumReceivedDisplay}
                peraFeeDisplay={peraFeeDisplay}
                providerFeeDisplay={providerFeeDisplay}
                networkFeeDisplay={networkFeeDisplay}
                slippageDisplay={slippageDisplay}
                priceImpactDisplay={priceImpactDisplay}
                priceImpactStyle={priceImpactStyle}
            />

            {crossChainNote && (
                <PWView
                    style={[styles.noteBanner, styles.bodyBanner]}
                    testID='swap-confirm-cross-chain-note'
                >
                    <PWText variant='caption'>{crossChainNote}</PWText>
                </PWView>
            )}
        </PWSheetLayout>
    )
}
