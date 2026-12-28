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

import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import {
    getCardSettlementAssetId,
    DEFAULT_CARD_CURRENCY,
    CardWalletKind,
    useCardWalletBalanceQuery,
    type UseCardWalletBalanceQueryResult,
} from '@perawallet/wallet-core-card'
import {
    chainAccountOf,
    invalidateAccountQueriesForAddresses,
    useAccountAssetBalanceQuery,
    useSelectedAccountId,
} from '@perawallet/wallet-core-accounts'
import { useNativeAsset } from '@perawallet/wallet-core-assets'
import { setEntryPoint } from '@perawallet/wallet-core-device'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useLanguage } from '@hooks/useLanguage'
import { useSwapScope, useSwapsStore } from '@perawallet/wallet-core-swaps'
import { useCanFundAccount } from '@modules/onramp'
import { useCardScope } from '../../hooks/useCardScope'
import {
    useCardEscrowBalance,
    useCardFundingAccount,
    useIsCardAutoFundingActive,
    useCardWithdraw,
    useRecentCardTransactions,
    type CardTransactionsLoadState,
    useSyncCardFundingTypeFromChain,
} from '../../hooks'
// Imported directly (not via the hooks barrel) to avoid an import cycle: it
// pulls in a sheet component that imports from that barrel.
import { useOpenFundingTypeSheet } from '../../hooks/useOpenFundingTypeSheet'
import {
    groupCardTransactionsByMonth,
    type CardTransactionSection,
} from '../../utils/cardTransactions'

export type PeraCardCredits = {
    /** Null while not read yet. */
    rewards: Nullable<Decimal>
    /** Null while not read yet. */
    refunds: Nullable<Decimal>
}

const ZERO_BALANCE = new Decimal(0)

// Baanx has no wallet until the first credit lands, so a loaded query with no
// wallet is zero.
const creditAmountOf = ({
    wallet,
    isLoading,
    isUnavailable,
}: UseCardWalletBalanceQueryResult): Nullable<Decimal> =>
    isLoading || isUnavailable ? null : (wallet?.balance ?? ZERO_BALANCE)

export type CardWithdrawState = 'idle' | 'waiting' | 'ready'

type UsePeraCardOverviewResult = {
    isAutoFunding: boolean
    /** Localised "Auto/Manual Funding enabled" status shown under the balance. */
    fundingTypeLabel: string
    onChangeFundingType: () => void
    currency: string
    /**
     * On-card balance, plus the linked account's balance when auto-funding.
     * Null when either could not be read.
     */
    balance: Nullable<Decimal>
    isBalanceLoading: boolean
    isBalanceOffline: boolean
    onRetryBalance: () => void
    credits: PeraCardCredits
    transactionSections: CardTransactionSection[]
    transactionsLoadState: CardTransactionsLoadState
    /** Open timelocked withdrawal, if any; the overview hosts its Complete and Cancel steps. */
    /** Idle opens the form; the other two lead to the open request. */
    withdrawState: CardWithdrawState
    onWithdraw: () => void
    onAddFunds: () => void
    /** Auto funding: top up the linked account itself, via the Fund tab. */
    onFundLinkedAccount: () => void
    /** Funding the linked account needs a swap or a purchase; with neither the button is removed. */
    canFundLinkedAccount: boolean
    onShowAllTransactions: () => void
    onPressTransaction: (transactionId: string) => void
    onCreditPress: (kind: CardWalletKind) => void
}

export const usePeraCardOverview = (): UsePeraCardOverviewResult => {
    const scope = useCardScope()
    // Reaches both the Home tab's card screens and the root-stack money flows,
    // so it needs the app-wide navigation type rather than one param list.
    const navigation = useAppNavigation()
    const nativeAsset = useNativeAsset(scope)
    const { t } = useLanguage()
    useSyncCardFundingTypeFromChain()
    const isAutoFunding = useIsCardAutoFundingActive()
    const fundingTypeLabel = isAutoFunding
        ? t('peraCard.account.funding_type_enabled_auto')
        : t('peraCard.account.funding_type_enabled_manual')
    const onChangeFundingType = useOpenFundingTypeSheet()
    const { transactions, loadState: transactionsLoadState } =
        useRecentCardTransactions()

    const transactionSections = useMemo(
        () => groupCardTransactionsByMonth(transactions),
        [transactions],
    )

    const queryClient = useQueryClient()
    const {
        balance: cardBalance,
        isLoading: isCardBalanceLoading,
        isOffline: isBalanceOffline,
        refetch: refetchCardBalance,
    } = useCardEscrowBalance()
    // Auto funding never moves USDC onto the card: it is drawn from the linked
    // account at spend time, so that account's own holding is the spendable
    // figure. Reading it from the chain also keeps it right on platforms Baanx
    // does not serve wallet balances to.
    const fundingAccount = useCardFundingAccount()
    const canSwap = useSwapScope(fundingAccount) !== null
    const canBuy = useCanFundAccount(fundingAccount, scope.chainId)
    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])
    const { data: linkedUsdc, isPending: isLinkedBalancePending } =
        useAccountAssetBalanceQuery(
            isAutoFunding ? (fundingAccount ?? undefined) : undefined,
            usdcAssetId ?? undefined,
            scope,
        )
    const canReadLinkedBalance =
        isAutoFunding && fundingAccount != null && usdcAssetId !== null
    // Only whether the linked account holds ALGO matters: it decides whether
    // Add Funds can swap into USDC or has to buy it.
    const { data: linkedAlgo } = useAccountAssetBalanceQuery(
        isAutoFunding ? (fundingAccount ?? undefined) : undefined,
        nativeAsset.assetId,
        scope,
    )
    const hasLinkedAlgo =
        canReadLinkedBalance && (linkedAlgo?.amount.gt(0) ?? false)
    const canSwapToUsdc = hasLinkedAlgo && canSwap
    const canFundLinkedAccount = canSwapToUsdc || canBuy

    // Both live in their own Baanx wallets, null until something is credited.
    const rewardQuery = useCardWalletBalanceQuery(scope, CardWalletKind.Reward)
    const creditQuery = useCardWalletBalanceQuery(scope, CardWalletKind.Credit)
    const credits: PeraCardCredits = {
        rewards: creditAmountOf(rewardQuery),
        refunds: creditAmountOf(creditQuery),
    }

    // A synced account always holds a native row, so neither holding means the
    // account was never read, not that it is empty.
    const isLinkedBalanceUnknown =
        canReadLinkedBalance && linkedUsdc === null && linkedAlgo === null
    const linkedBalance = canReadLinkedBalance
        ? (linkedUsdc?.amount ?? ZERO_BALANCE)
        : ZERO_BALANCE

    const balance = isLinkedBalanceUnknown
        ? null
        : (cardBalance?.plus(linkedBalance) ?? null)

    const linkedAddress = fundingAccount
        ? chainAccountOf(fundingAccount, scope.chainId)?.address
        : undefined
    const onRetryBalance = useCallback(() => {
        if (cardBalance === null) refetchCardBalance()
        if (isLinkedBalanceUnknown && linkedAddress) {
            invalidateAccountQueriesForAddresses(queryClient, [linkedAddress])
        }
    }, [
        cardBalance,
        refetchCardBalance,
        isLinkedBalanceUnknown,
        linkedAddress,
        queryClient,
    ])

    const { setSelectedAccountId } = useSelectedAccountId()
    const setSwapAccountId = useSwapsStore(state => state.setAccountId)
    const {
        pending: pendingWithdrawal,
        isReady: isWithdrawReady,
        isPendingUnavailable: isWithdrawUnknown,
    } = useCardWithdraw()
    const withdrawStateOf = (): CardWithdrawState => {
        if (pendingWithdrawal === null) return 'idle'
        return isWithdrawReady ? 'ready' : 'waiting'
    }
    const withdrawState = withdrawStateOf()

    const onAddFunds = useCallback(() => {
        navigation.navigate('CardAddFunds')
    }, [navigation])

    const onWithdraw = useCallback(() => {
        // One request at a time: while one is, or may be, open the button leads
        // to it.
        navigation.navigate(
            pendingWithdrawal === null && !isWithdrawUnknown
                ? 'CardWithdraw'
                : 'CardWithdrawStatus',
        )
    }, [navigation, pendingWithdrawal, isWithdrawUnknown])

    const onFundLinkedAccount = useCallback(() => {
        if (fundingAccount === null || !canFundLinkedAccount) return
        // Fund works on the selected account and Swap on its own, so point both
        // at the linked one, Home first, or the USDC lands wherever the user
        // last was.
        setSelectedAccountId(fundingAccount.id)
        if (canSwapToUsdc) {
            setSwapAccountId(fundingAccount.id)
            setEntryPoint('swap', 'card')
            navigation.navigate('TabBar', {
                screen: 'Swap',
                params: {
                    assetIn: {
                        chainId: scope.chainId,
                        assetId: nativeAsset.assetId,
                    },
                    assetOut: usdcAssetId
                        ? { chainId: scope.chainId, assetId: usdcAssetId }
                        : undefined,
                },
            })
            return
        }
        setEntryPoint('fund', 'card')
        navigation.navigate('TabBar', {
            screen: 'Fund',
            params: {
                chainId: scope.chainId,
                destinationAssetId: usdcAssetId ?? undefined,
            },
        })
    }, [
        fundingAccount,
        canFundLinkedAccount,
        canSwapToUsdc,
        nativeAsset.assetId,
        scope.chainId,
        usdcAssetId,
        setSelectedAccountId,
        setSwapAccountId,
        navigation,
    ])

    const onShowAllTransactions = useCallback(() => {
        navigation.navigate('CardTransactions')
    }, [navigation])

    const onPressTransaction = useCallback(
        (transactionId: string) => {
            navigation.navigate('CardTransactionDetail', { id: transactionId })
        },
        [navigation],
    )

    const onCreditPress = useCallback(
        (kind: CardWalletKind) => {
            navigation.navigate('CardWalletBalance', { kind })
        },
        [navigation],
    )

    return {
        isAutoFunding,
        fundingTypeLabel,
        onChangeFundingType,
        currency: DEFAULT_CARD_CURRENCY,
        balance,
        isBalanceLoading:
            isCardBalanceLoading ||
            (canReadLinkedBalance && isLinkedBalancePending),
        isBalanceOffline,
        onRetryBalance,
        credits,
        transactionSections,
        transactionsLoadState,
        withdrawState,
        onWithdraw,
        onAddFunds,
        onFundLinkedAccount,
        canFundLinkedAccount,
        onShowAllTransactions,
        onPressTransaction,
        onCreditPress,
    }
}
