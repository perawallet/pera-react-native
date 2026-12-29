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

import { useCallback, useMemo, useState } from 'react'
import { Decimal } from 'decimal.js'
import {
    useAccountBalancesQuery,
    type WalletAccount,
    chainAccountOf,
} from '@perawallet/wallet-core-accounts'
import {
    useAssetsQuery,
    type DisplayableAsset,
} from '@perawallet/wallet-core-assets'
import {
    logger,
    type Maybe,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    getCardSettlementAssetId,
    isCardOutcomeUnknown,
} from '@perawallet/wallet-core-card'
import { watchConsent } from '@perawallet/wallet-core-device'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import { i18nKey, type ChainId } from '@perawallet/wallet-core-chain-contract'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useNumberPadAmount } from '@components/NumberPad'
import { useToast } from '@hooks/useToast'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { useBottomSheet } from '@modules/bottom-sheet'
import type { SwapQuoteErrorProps } from '@modules/swap'
import { cardFunnel } from '../../utils/cardFunnel'
import { useCardScope } from '../../hooks/useCardScope'
import { CardSelectAssetContent } from '../../components/CardSelectAssetContent'
import {
    useCardErrorToast,
    useCardFundingAccount,
    useCardManualDeposit,
} from '../../hooks'
import type { PeraCardFlowParamList } from '../../routes/types'
import {
    EMPTY_VALUE,
    toExactAmountText,
    toUsdcBalanceText,
    USDC_DISPLAY_PRECISION,
} from '../../utils/usdc'
import { useCardAddFundsSwap } from './useCardAddFundsSwap'

type UseCardAddFundsScreenResult = {
    /** The chain the card settles on; the source asset's chain. */
    chainId: ChainId
    /** The account linked to the card; deposits are drawn from it. */
    fundingAccount: Nullable<WalletAccount>
    /** Currently selected source asset (USDC by default). */
    sourceAsset: Maybe<DisplayableAsset>
    /** Whether the source is USDC (deposit mode) vs another asset (swap mode). */
    isUsdc: boolean
    /** Source asset balance in the funding account, formatted. */
    balanceDisplay: string
    /** Raw typed amount string, or null/undefined when empty. */
    // lanekeep-ignore-next-line pera/amount-types reason: the keypad's raw text, which can be a partial entry like `0.`; the Decimal is derived from it
    amount: Maybe<string>
    /** USDC the deposit/swap yields, e.g. "0.00 USDC". */
    secondaryDisplay: string
    /** Swap rate ("1 ALGO ≈ 0.30 USDC"), only in swap mode. */
    rate: Nullable<string>
    /** Why the typed amount has no quote, only in swap mode. */
    quoteError: Nullable<SwapQuoteErrorProps>
    handleKey: (key?: string) => void
    onSelectAsset: () => Promise<void>
    isDepositDisabled: boolean
    isDepositing: boolean
    handleDeposit: () => void
}

export const useCardAddFundsScreen = (): UseCardAddFundsScreenResult => {
    const scope = useCardScope()
    const { t } = useTranslation()
    const { successToast } = useToast()
    const navigation =
        useNavigation<NativeStackNavigationProp<PeraCardFlowParamList>>()
    const { request: requestBottomSheet } = useBottomSheet()

    // Deposits come from the account linked to the card, whatever the wallet
    // currently has selected.
    const fundingAccount = useCardFundingAccount()

    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])
    const [pickedAssetId, setPickedAssetId] = useState<Nullable<string>>(null)
    const sourceAssetId = pickedAssetId ?? usdcAssetId
    // Both sides could independently be null; only call it USDC when there is
    // a known USDC id to compare against.
    const isUsdc = usdcAssetId !== null && sourceAssetId === usdcAssetId

    const assetIds = useMemo(
        () => [usdcAssetId, sourceAssetId].filter(id => id !== null),
        [usdcAssetId, sourceAssetId],
    )
    const { data: assets } = useAssetsQuery(scope, assetIds)
    const usdcAsset = useMemo(
        () => (usdcAssetId === null ? undefined : assets.get(usdcAssetId)),
        [assets, usdcAssetId],
    )
    const sourceAsset = useMemo(
        () => (sourceAssetId === null ? undefined : assets.get(sourceAssetId)),
        [assets, sourceAssetId],
    )
    const sourceDecimals = sourceAsset?.decimals ?? 6
    const usdcDecimals = usdcAsset?.decimals ?? 6
    const usdcUnit = usdcAsset?.unitName ?? 'USDC'

    const { accountBalances } = useAccountBalancesQuery(
        fundingAccount ? [fundingAccount] : [],
        scope,
    )
    const sourceBalance = useMemo(() => {
        const fundingAddress = fundingAccount
            ? chainAccountOf(fundingAccount, scope.chainId)?.address
            : undefined
        if (!fundingAddress) return new Decimal(0)
        const balance = accountBalances
            ?.get(fundingAddress)
            ?.assetBalances?.find(
                asset => asset.assetId === sourceAssetId,
            )?.amount
        return balance ?? new Decimal(0)
    }, [accountBalances, fundingAccount, sourceAssetId, scope.chainId])

    const {
        amount: value,
        amountDecimal,
        handleKey,
        setAmount,
    } = useNumberPadAmount({ decimals: sourceDecimals })

    const swap = useCardAddFundsSwap({
        account: fundingAccount,
        sourceAssetId: sourceAssetId ?? '',
        sourceDecimals,
        usdcAssetId: usdcAssetId ?? '',
        usdcDecimals,
        amount: amountDecimal,
        // No known USDC id on this network — nothing to swap into.
        enabled: !isUsdc && usdcAssetId !== null,
    })

    const onSelectAsset = useCallback(async (): Promise<void> => {
        const assetId = await requestBottomSheet<string>({
            contents: <CardSelectAssetContent />,
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
        if (!assetId) return
        setPickedAssetId(assetId)
        setAmount(null)
    }, [requestBottomSheet, setAmount])

    const balanceDisplay = useMemo(
        () =>
            isUsdc
                ? toUsdcBalanceText(sourceBalance)
                : toExactAmountText(sourceBalance),
        [sourceBalance, isUsdc],
    )

    const usdcOutValue =
        isUsdc || amountDecimal.isZero() ? amountDecimal : swap.usdcOut
    const secondaryDisplay = `${usdcOutValue?.toFixed(USDC_DISPLAY_PRECISION) ?? EMPTY_VALUE} ${usdcUnit}`

    const isValidAmount =
        amountDecimal.gt(0) && amountDecimal.lte(sourceBalance)
    const isDepositDisabled =
        !fundingAccount ||
        !isValidAmount ||
        (!isUsdc && (!swap.quote || swap.isQuoteFetching))

    const { deposit, isDepositing } = useCardManualDeposit()
    const showDepositError = useCardErrorToast({
        titleKey: i18nKey('peraCard.add_funds.deposit_error_title'),
        bodyKey: i18nKey('peraCard.add_funds.deposit_error_body'),
        shouldUseBackendMessage: false,
    })

    const { run: runOnce } = useSingleFlight()

    const handleDeposit = useCallback(() => {
        // USDC → transfer straight to the card's escrow account.
        if (isUsdc) {
            if (!fundingAccount) return

            void runOnce(() => {
                const hasConsentHeld = watchConsent()
                cardFunnel.depositStarted('direct', amountDecimal)
                return deposit({
                    account: fundingAccount,
                    amount: amountDecimal,
                })
                    .then(() => {
                        if (hasConsentHeld())
                            cardFunnel.depositCompleted('direct')
                        successToast(
                            t('peraCard.add_funds.deposit_success_title'),
                            t('peraCard.add_funds.deposit_success_body'),
                        )
                        navigation.goBack()
                    })
                    .catch(async error => {
                        if (hasConsentHeld())
                            cardFunnel.depositFailed('direct', error)
                        // Backing out of the signing review is a normal action, not
                        // a failure worth logging or toasting.
                        if (error instanceof UserRejectedSigningError) return
                        logger.error('Card manual deposit failed', { error })
                        await showDepositError(error)
                        // Left open, the same amount would count as a retry of this one.
                        if (isCardOutcomeUnknown(error)) navigation.goBack()
                    })
            })
            return
        }

        // Non-USDC → confirm the swap on a dedicated screen before signing.
        // No known asset id to fund from (e.g. no USDC on this network and
        // nothing else picked) — nothing to confirm.
        if (sourceAssetId === null) return
        cardFunnel.depositStarted('swap', swap.usdcOut)

        navigation.navigate('CardConfirmSwap', {
            sourceAssetId,
            amount: value ?? '0',
        })
    }, [
        isUsdc,
        runOnce,
        deposit,
        fundingAccount,
        amountDecimal,
        swap.usdcOut,
        showDepositError,
        successToast,
        t,
        navigation,
        sourceAssetId,
        value,
    ])

    return {
        chainId: scope.chainId,
        fundingAccount,
        sourceAsset,
        isUsdc,
        balanceDisplay,
        amount: value,
        secondaryDisplay,
        rate: isUsdc ? null : swap.rate,
        quoteError: isUsdc ? null : swap.quoteError,
        handleKey,
        onSelectAsset,
        isDepositDisabled,
        isDepositing: isUsdc ? isDepositing : false,
        handleDeposit,
    }
}
