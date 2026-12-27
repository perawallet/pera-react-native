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

import type { AlgorandTransactionView } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { PWButton } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useCallback } from 'react'
import { RawTransactionContent } from './RawTransactionContent'

type RawTransactionButtonProps = {
    transaction: AlgorandTransactionView
}

export const RawTransactionButton = ({
    transaction,
}: RawTransactionButtonProps) => {
    const { t } = useLanguage()
    const { request: requestBottomSheet } = useBottomSheet()

    const handleOpen = useCallback(() => {
        void requestBottomSheet({
            contents: <RawTransactionContent transaction={transaction} />,
            options: {
                size: 'modal',
                enablePanDownToClose: true,
                autoCreateContainer: false,
            },
        })
    }, [requestBottomSheet, transaction])

    if (!transaction.rawTransaction || !!transaction.id) {
        return null
    }

    return (
        <PWButton
            variant='secondary'
            title={t('transactions.common.view_raw_transaction')}
            iconRight='code'
            onPress={handleOpen}
            paddingStyle='dense'
            testID='raw_transaction_button'
        />
    )
}
