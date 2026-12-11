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

import { PWButton, PWScrollView, PWText, PWView } from '@components/core'
import { OnrampEvent } from '@analytics'
import { useTrackOnrampEvent } from '@modules/onramp/hooks/useTrackOnrampEvent'
import { useLanguage } from '@hooks/useLanguage'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { RampPair, RampToken } from '@perawallet/wallet-core-onramp'
import { OnrampAmountFields } from './OnrampAmountFields'
import { OnrampFormDetailRows } from './OnrampFormDetailRows'
import { useOnrampForm } from './useOnrampForm'
import { useStyles } from './styles'

export type OnrampFormProps = {
    sourceToken: Nullable<RampToken>
    destinationToken: Nullable<RampToken>
    selectedPair: Nullable<RampPair>
    /** Switch the screen to the History tab (after an XO order is placed). */
    onNavigateToHistory?: () => void
    /** True when the Fund tab is visible; gates the quote refresh. */
    isActive?: boolean
}

export const OnrampForm = ({
    sourceToken,
    destinationToken,
    selectedPair,
    onNavigateToHistory,
    isActive = true,
}: OnrampFormProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        sourceAmountText,
        setSourceAmountText,
        destinationAmount,
        sourceUsdPrice,
        destinationUsdPrice,
        hasOffers,
        selectedQuote,
        isQuoting,
        errorMessage,
        hasPair,
        isBestOffer,
        isMeld,
        senderAddress,
        isConfirming,
        canConfirm,
        handleOpenSourceSelection,
        handleOpenDestinationSelection,
        handleOpenProvider,
        handleOpenPaymentMethod,
        handleOpenSenderAddress,
        handleConfirm,
        handleMinPress,
        handleMaxPress,
    } = useOnrampForm(selectedPair, onNavigateToHistory, isActive)

    const trackOnrampEvent = useTrackOnrampEvent()

    const handleOpenSource = () => {
        trackOnrampEvent(OnrampEvent.TopCurrencyTap)
        void handleOpenSourceSelection()
    }

    const handleOpenDestination = () => {
        trackOnrampEvent(OnrampEvent.BottomCurrencyTap)
        void handleOpenDestinationSelection()
    }

    return (
        <PWScrollView contentContainerStyle={styles.formContainer}>
            <OnrampAmountFields
                sourceToken={sourceToken}
                destinationToken={destinationToken}
                sourceAmountText={sourceAmountText}
                destinationAmount={destinationAmount}
                sourceUsdPrice={sourceUsdPrice}
                destinationUsdPrice={destinationUsdPrice}
                hasPair={hasPair}
                isReceiveLoading={isQuoting}
                onSourceAmountTextChange={setSourceAmountText}
                onMinPress={() => void handleMinPress()}
                // A fiat source's maximum is only the provider's cap, often a no-limit placeholder the
                // quote then refuses, and the app can't see a card's balance: there is nothing to fill.
                onMaxPress={isMeld ? undefined : () => void handleMaxPress()}
                onOpenSource={handleOpenSource}
                onOpenDestination={handleOpenDestination}
            />

            {/* The provider and payment method rows fold away while the amount
                has no offers and slide open when offers land, so Proceed moves
                with them instead of jumping. A re-quote keeps the earlier offers
                on screen and skeletons the rows meanwhile. */}
            <OnrampFormDetailRows
                selectedPair={selectedPair}
                selectedQuote={selectedQuote}
                isMeld={isMeld}
                hasOffers={hasOffers}
                isQuoteLoading={isQuoting}
                isBestOffer={isBestOffer}
                senderAddress={senderAddress}
                sourceToken={sourceToken}
                onOpenPaymentMethod={() => void handleOpenPaymentMethod()}
                onOpenProvider={() => void handleOpenProvider()}
                onOpenSenderAddress={() => void handleOpenSenderAddress()}
            />

            {!!errorMessage && (
                <PWView style={styles.errorContainer}>
                    <PWText
                        variant='body'
                        style={styles.errorText}
                    >
                        {errorMessage}
                    </PWText>
                </PWView>
            )}

            <PWButton
                variant='primary'
                title={t('onramp.form.proceed')}
                onPress={() => void handleConfirm()}
                isDisabled={!canConfirm}
                isLoading={isConfirming}
                style={styles.buyButton}
                testID='onramp-buy-button'
            />
        </PWScrollView>
    )
}
