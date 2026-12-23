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

import { useCallback } from 'react'
import {
    CardTaxIdInvalidError,
    useSetUserTaxIdMutation,
    type TaxIdInput,
} from '@perawallet/wallet-core-card'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { cardFunnel } from '../../utils/cardFunnel'
import { useCardErrorToast } from '../../hooks'
import { useCardScope } from '../../hooks/useCardScope'

/** `invalid`: Baanx refused the format, so the screen marks the field. */
export type CardTaxIdSheetResult = 'saved' | 'invalid'

type UseCardTaxIdConfirmationSheetResult = {
    isSaving: boolean
    onConfirm: () => void
    onClose: () => void
}

/**
 * Owns the one-shot tax ID save so the pending state lives on the sheet's
 * button. Any other failure surfaces a toast and keeps the sheet open.
 */
export const useCardTaxIdConfirmationSheet = (
    input: TaxIdInput,
): UseCardTaxIdConfirmationSheetResult => {
    const scope = useCardScope()
    const { resolve, dismiss } = useBottomSheetResult<CardTaxIdSheetResult>()
    const setTaxId = useSetUserTaxIdMutation(scope)
    const showError = useCardErrorToast({
        titleKey: i18nKey('peraCard.tax_id.error_title'),
        bodyKey: i18nKey('peraCard.tax_id.error_body'),
        shouldUseBackendMessage: false,
    })
    const { isPending, mutateAsync } = setTaxId

    const confirm = useCallback(async () => {
        if (isPending) return
        try {
            await mutateAsync(input)
            cardFunnel.step('tax_id')
            resolve('saved')
        } catch (error) {
            const isInvalid = error instanceof CardTaxIdInvalidError
            cardFunnel.failed(
                'tax_id',
                error,
                undefined,
                isInvalid ? 'invalid' : undefined,
            )
            if (isInvalid) {
                resolve('invalid')
                return
            }
            await showError(error)
        }
    }, [isPending, mutateAsync, input, resolve, showError])

    const onConfirm = useCallback(() => {
        void confirm()
    }, [confirm])

    return { isSaving: isPending, onConfirm, onClose: dismiss }
}
