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

import { useCallback, useState } from 'react'
import { Decimal } from 'decimal.js'
import { useRoute, type RouteProp } from '@react-navigation/native'
import {
    usePqeWalletsQuery,
    useRequestPqeTransferMutation,
    type PqeBalance,
    type PqeWalletWithBalances,
} from '@perawallet/wallet-core-pq-enterprise'
import {
    displayUnitsToBaseUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useErrorToast } from '@hooks/useErrorToast'
import { useRequirePinVerification } from '@modules/security'
import type { PqEnterpriseStackParamList } from '../../routes/types'

export type UsePqEnterpriseSendScreenResult = {
    wallet?: PqeWalletWithBalances
    balance?: PqeBalance
    destination: string
    setDestination: (value: string) => void
    amountText: string
    setAmountText: (value: string) => void
    canSend: boolean
    isSending: boolean
    handleSend: () => Promise<void>
}

/** A display-unit amount, or null when the text is not a positive number. */
export const parseDisplayAmount = (text: string): Nullable<Decimal> => {
    try {
        const value = new Decimal(text.replace(',', '.'))
        return value.isFinite() && value.gt(0) ? value : null
    } catch {
        return null
    }
}

export const usePqEnterpriseSendScreen =
    (): UsePqEnterpriseSendScreenResult => {
        const { params } =
            useRoute<
                RouteProp<PqEnterpriseStackParamList, 'PqEnterpriseSend'>
            >()
        const navigation = useAppNavigation()
        const { showError } = useErrorToast()
        const { requirePinVerification } = useRequirePinVerification()
        const { wallets } = usePqeWalletsQuery()
        const { mutateAsync, isPending } = useRequestPqeTransferMutation()
        const [destination, setDestination] = useState('')
        const [amountText, setAmountText] = useState('')

        const wallet = wallets.find(item => item.id === params.walletId)
        // ponytail: sends the wallet's first balance (its network coin); an asset picker comes with ASA holdings.
        const balance = wallet?.balances[0]
        const displayAmount = parseDisplayAmount(amountText)
        const baseAmount =
            balance && displayAmount
                ? displayUnitsToBaseUnits(displayAmount, balance.decimals)
                : null
        const canSend =
            destination.trim().length > 0 &&
            baseAmount !== null &&
            baseAmount.isInteger() &&
            balance !== undefined &&
            baseAmount.lte(balance.amount)

        const handleSend = useCallback(async () => {
            if (!wallet || !balance || !baseAmount) return
            if (!(await requirePinVerification())) return
            try {
                await mutateAsync({
                    walletId: wallet.id,
                    destination: destination.trim(),
                    asset: balance.asset,
                    amount: baseAmount,
                })
                navigation.goBack()
            } catch (error) {
                showError(error)
            }
        }, [
            wallet,
            balance,
            baseAmount,
            requirePinVerification,
            mutateAsync,
            destination,
            navigation,
            showError,
        ])

        return {
            wallet,
            balance,
            destination,
            setDestination,
            amountText,
            setAmountText,
            canSend,
            isSending: isPending,
            handleSend,
        }
    }
