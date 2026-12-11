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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { PWButton, PWScrollView, PWText, PWView } from '@components/core'
import { AccountHeaderDisplay } from '@components/AccountHeaderDisplay'
import { useLanguage } from '@hooks/useLanguage'
import { SwapAmountSection } from '../SwapAmountSection'
import { SwapPairHistoryWidget } from '../SwapPairHistoryWidget'
import { SwapProviderRow } from '../SwapProviderRow'
import { SwapFormControls } from './SwapFormControls'
import { SwapQuoteError } from './SwapQuoteError'
import { useSwapForm, type SwapFormInitialPayAmount } from './useSwapForm'
import { useSwapLocalCurrency } from '../../hooks'
import { useStyles } from './styles'

export type SwapFormProps = {
    scope: ChainScope
    initialPayAmount?: SwapFormInitialPayAmount
}

export const SwapForm = ({ scope, initialPayAmount }: SwapFormProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        swapAccount,
        payAssetId,
        receiveAssetId,
        receiveScope,
        flipUnavailableReason,
        isChainShown,
        enableNetworkNote,
        payAmount,
        receiveAmount,
        payBalance,
        receiveBalance,
        isQuoteFetching,
        quoteFailure,
        selectedQuote,
        providerSelectionMode,
        canChooseProvider,
        canSwap,
        hasInsufficientBalance,
        isLocalCurrencyInput,
        handleRetryQuote,
        canUseMinimum,
        isMinimumAboveSpendable,
        handleUseMinimum,
        handlePayAmountChange,
        handlePayAmountFocus,
        handleSwapDirection,
        handleMaxPress,
        handleOpenPayAssetSelection,
        handleOpenReceiveAssetSelection,
        handleOpenConfig,
        handleOpenProvider,
        handleOpenConfirm,
    } = useSwapForm(scope, initialPayAmount)

    const { localCurrencySymbol, fiatToAsset, assetToFiat } =
        useSwapLocalCurrency(scope, payAssetId)

    return (
        <PWScrollView contentContainerStyle={styles.formContainer}>
            {swapAccount && (
                <AccountHeaderDisplay
                    account={swapAccount}
                    // Display-only: the account changes through the pay asset picker or a recent pair chip, never here.
                    showChevron={false}
                    style={styles.account}
                    testID='swap_account_pill'
                />
            )}

            <PWView style={styles.amountSections}>
                <SwapAmountSection
                    scope={scope}
                    isChainShown={isChainShown}
                    variant='pay'
                    assetId={payAssetId}
                    balance={payBalance}
                    amount={payAmount}
                    onAmountChange={handlePayAmountChange}
                    onAmountFocus={handlePayAmountFocus}
                    onAssetPress={handleOpenPayAssetSelection}
                    isLocalCurrencyInput={isLocalCurrencyInput}
                    localCurrencySymbol={localCurrencySymbol}
                    fiatToAsset={fiatToAsset}
                    assetToFiat={assetToFiat}
                />

                <SwapFormControls
                    onSwapPress={handleSwapDirection}
                    onMaxPress={handleMaxPress}
                    onConfigurePress={handleOpenConfig}
                    flipUnavailableReason={flipUnavailableReason}
                />

                <SwapAmountSection
                    scope={receiveScope}
                    isChainShown={isChainShown}
                    variant='receive'
                    assetId={receiveAssetId}
                    balance={receiveBalance}
                    amount={receiveAmount}
                    isLoading={isQuoteFetching && !receiveAmount}
                    onAssetPress={handleOpenReceiveAssetSelection}
                    quote={selectedQuote}
                />
            </PWView>

            {enableNetworkNote && (
                <PWView
                    style={styles.enableNetworkNote}
                    testID='swap_enable_network_note'
                >
                    <PWText variant='caption'>{enableNetworkNote}</PWText>
                </PWView>
            )}

            {selectedQuote && (
                <SwapProviderRow
                    quote={selectedQuote}
                    selectionMode={providerSelectionMode}
                    onPress={canChooseProvider ? handleOpenProvider : undefined}
                />
            )}

            {hasInsufficientBalance && (
                <PWView
                    style={styles.errorContainer}
                    testID='swap_insufficient_balance'
                >
                    <PWText
                        variant='body'
                        style={styles.errorText}
                    >
                        {t('swap.form.insufficient_balance')}
                    </PWText>
                </PWView>
            )}

            {quoteFailure && (
                <SwapQuoteError
                    failure={quoteFailure}
                    scope={scope}
                    payAssetId={payAssetId}
                    receiveScope={receiveScope}
                    receiveAssetId={receiveAssetId}
                    isMinimumAboveSpendable={isMinimumAboveSpendable}
                    onRetry={handleRetryQuote}
                    onUseMinimum={canUseMinimum ? handleUseMinimum : undefined}
                />
            )}

            {selectedQuote && (
                <PWButton
                    variant='primary'
                    title={t('swap.form.swap')}
                    onPress={handleOpenConfirm}
                    isDisabled={!canSwap}
                    style={styles.swapButton}
                    testID='swap-button'
                />
            )}

            <SwapPairHistoryWidget scope={scope} />
        </PWScrollView>
    )
}
