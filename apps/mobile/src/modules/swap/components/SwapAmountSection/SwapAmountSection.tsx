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

import { Decimal } from 'decimal.js'
import { PWInput, PWSkeleton, PWText, PWView } from '@components/core'
import { AmountField } from '@components/AmountField'
import { AssetSelector } from '@components/AssetSelector'
import { AssetAmount } from '@components/AssetAmount'
import { PreferredAmount } from '@components/PreferredAmount'
import { ChainLabel } from '@modules/chain-ui/icon'
import { Trans } from 'react-i18next'
import { useLanguage } from '@hooks/useLanguage'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { useStyles } from './styles'
import { useSwapAmountSection } from './useSwapAmountSection'
import { useTheme } from '@rneui/themed'
import { isNativeAssetId } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { SwapQuote } from '@perawallet/wallet-core-swaps'

type SwapAmountSectionBaseProps = {
    /** Where `assetId` lives. */
    scope: ChainScope
    /** Names the asset's chain beside it, for a swap across two chains. */
    isChainShown?: boolean
}

type SwapAmountSectionPayProps = SwapAmountSectionBaseProps & {
    variant: 'pay'
    assetId: string
    balance: Nullable<Decimal>
    amount: Nullable<Decimal>
    onAmountChange: (amount: Nullable<Decimal>) => void
    onAmountFocus?: () => void
    onAssetPress: () => void
    isLocalCurrencyInput?: boolean
    localCurrencySymbol?: string
    fiatToAsset?: (fiat: Nullable<Decimal>) => Nullable<Decimal>
    assetToFiat?: (asset: Nullable<Decimal>) => Nullable<Decimal>
}

type SwapAmountSectionReceiveProps = SwapAmountSectionBaseProps & {
    variant: 'receive'
    assetId: string
    balance: Nullable<Decimal>
    amount: Nullable<Decimal>
    isLoading?: boolean
    onAssetPress: () => void
    quote?: Maybe<SwapQuote>
}

export type SwapAmountSectionProps =
    | SwapAmountSectionPayProps
    | SwapAmountSectionReceiveProps

export const SwapAmountSection = (props: SwapAmountSectionProps) => {
    const {
        scope,
        variant,
        assetId,
        balance,
        amount,
        onAssetPress,
        isChainShown = false,
    } = props
    const payProps = variant === 'pay' ? props : undefined
    const receiveProps = variant === 'receive' ? props : undefined

    const { t } = useLanguage()
    const { theme } = useTheme()
    const styles = useStyles()

    const isNativeAsset = isNativeAssetId(scope.chainId, assetId)
    const isLoading = receiveProps?.isLoading ?? false
    const onAmountChange = payProps?.onAmountChange
    const onAmountFocus = payProps?.onAmountFocus
    const isLocalCurrencyInput = payProps?.isLocalCurrencyInput ?? false
    const localCurrencySymbol = payProps?.localCurrencySymbol
    const fiatToAsset = payProps?.fiatToAsset
    const assetToFiat = payProps?.assetToFiat
    const quote = receiveProps?.quote
    const {
        asset,
        fiatUsdPrice,
        isBalanceShown,
        isPay,
        isFiatInput,
        displayValue,
        hasPositiveAmount,
        handleTextChange,
        handleFocus,
        handleBlur,
    } = useSwapAmountSection({
        scope,
        variant,
        assetId,
        amount,
        onAmountChange,
        onAmountFocus,
        isLocalCurrencyInput,
        fiatToAsset,
        assetToFiat,
        quote,
    })

    const renderAmount = () => {
        if (isPay) {
            return (
                <PWInput
                    variant='h2'
                    value={displayValue}
                    onChangeText={handleTextChange}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    keyboardType='decimal-pad'
                    placeholder='0.00'
                    placeholderTextColor={theme.colors.textGrayLighter}
                    containerStyle={styles.amountInputContainer}
                    inputContainerStyle={styles.amountInputInnerContainer}
                    inputStyle={styles.amountInput}
                    leftIcon={
                        isFiatInput && localCurrencySymbol ? (
                            <PWText
                                variant='h2'
                                style={styles.currencyPrefix}
                            >
                                {localCurrencySymbol}
                            </PWText>
                        ) : undefined
                    }
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    testID='swap-pay-input'
                />
            )
        }
        if (isLoading) {
            return (
                <PWSkeleton
                    // lanekeep-ignore-next-line pera/no-numeric-sizes reason: amount skeleton width
                    width={120}
                    // lanekeep-ignore-next-line pera/no-numeric-sizes reason: amount skeleton height
                    height={28}
                />
            )
        }
        return (
            <PWText
                style={
                    hasPositiveAmount
                        ? styles.amountText
                        : styles.amountTextMuted
                }
                numberOfLines={1}
                adjustsFontSizeToFit
                testID='swap-receive-amount'
            >
                {displayValue || '0.00'}
            </PWText>
        )
    }

    return (
        <AmountField
            variant={isPay ? 'plain' : 'card'}
            label={isPay ? t('swap.form.you_pay') : t('swap.form.you_receive')}
            amountSize='h2'
            headerTrailing={
                isBalanceShown ? (
                    <PWView
                        style={styles.balanceWrapper}
                        testID={
                            isPay ? 'swap-pay-balance' : 'swap-receive-balance'
                        }
                    >
                        <PWText
                            variant='body'
                            style={styles.balance}
                            truncate
                        >
                            <Trans
                                i18nKey='swap.form.balance_label'
                                components={[
                                    <AssetAmount
                                        chainId={scope.chainId}
                                        key='balance'
                                        value={balance ?? new Decimal(0)}
                                        asset={asset}
                                        symbolPosition={
                                            isNativeAsset ? 'start' : 'end'
                                        }
                                        variant='body'
                                        style={styles.balance}
                                        isInline
                                    />,
                                ]}
                            />
                        </PWText>
                    </PWView>
                ) : undefined
            }
            amount={renderAmount()}
            selector={
                <PWView style={styles.selector}>
                    <AssetSelector
                        asset={asset}
                        chainId={scope.chainId}
                        label={asset?.unitName ?? t('swap.form.select_asset')}
                        variant={variant}
                        onPress={onAssetPress}
                        testID={
                            isPay
                                ? 'swap-pay-asset-selector'
                                : 'swap-receive-asset-selector'
                        }
                    />
                    {isChainShown && <ChainLabel chainId={scope.chainId} />}
                </PWView>
            }
            fiat={
                isFiatInput ? (
                    <AssetAmount
                        chainId={scope.chainId}
                        value={amount ?? new Decimal(0)}
                        asset={asset}
                        symbolPosition={isNativeAsset ? 'start' : 'end'}
                        style={styles.fiatValue}
                    />
                ) : (
                    <PreferredAmount
                        sourceAmount={amount ?? new Decimal(0)}
                        sourceAssetId={assetId}
                        usdPrice={fiatUsdPrice}
                        scope={scope}
                        showSymbol
                        shouldHideWhenUnknown
                        isLoading={isLoading}
                        testID={
                            isPay
                                ? 'swap-pay-fiat-value'
                                : 'swap-receive-fiat-value'
                        }
                        style={styles.fiatValue}
                    />
                )
            }
        />
    )
}
