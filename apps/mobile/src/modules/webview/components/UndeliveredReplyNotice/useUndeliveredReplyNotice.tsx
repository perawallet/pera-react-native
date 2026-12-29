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

import { useEffect } from 'react'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useBottomSheet, useBottomSheetStore } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import {
    useUndeliveredReplyStore,
    type UndeliveredReplyKind,
} from '../../hooks/useUndeliveredReplyStore'

const COPY: Record<UndeliveredReplyKind, { title: I18nKey; body: I18nKey }> = {
    signature: {
        title: i18nKey('common.webview.undelivered.signature_title'),
        body: i18nKey('common.webview.undelivered.signature_body'),
    },
    transactionSent: {
        title: i18nKey('common.webview.undelivered.transaction_sent_title'),
        body: i18nKey('common.webview.undelivered.transaction_sent_body'),
    },
    transactionUnknown: {
        title: i18nKey('common.webview.undelivered.signature_title'),
        body: i18nKey('common.webview.undelivered.transaction_unknown_body'),
    },
    paymentSent: {
        title: i18nKey('common.webview.undelivered.payment_sent_title'),
        body: i18nKey('common.webview.undelivered.payment_sent_body'),
    },
    paymentFailed: {
        title: i18nKey('common.webview.undelivered.gift_card_gone_title'),
        body: i18nKey('common.webview.undelivered.payment_failed_body'),
    },
    paymentUnknown: {
        title: i18nKey('common.webview.undelivered.gift_card_gone_title'),
        body: i18nKey('common.webview.undelivered.payment_unknown_body'),
    },
}

export const useUndeliveredReplyNotice = (): void => {
    const { t } = useLanguage()
    const { request, dismiss } = useBottomSheet()
    const notice = useUndeliveredReplyStore(state => state.notices[0])
    const removeNotice = useUndeliveredReplyStore(state => state.removeNotice)
    const sheetId = `undelivered-reply-${notice?.id}`

    const canOpen = useBottomSheetStore(
        state =>
            state.hostCount > 0 &&
            // Dismissing a sheet underneath another tears the top one down, so
            // the review and any closing sheet must be gone first.
            !state.requests.some(
                sheet =>
                    !sheet.isVisible ||
                    sheet.id === sheetId ||
                    sheet.id === notice?.reviewSheetId,
            ),
    )

    // Open is what the sheet stack says, not the request's promise, so a sheet
    // torn down by anything but its button comes back.
    useEffect(() => {
        if (!notice || !canOpen) return
        const { title, body } = COPY[notice.kind]
        void request({
            id: sheetId,
            contents: (
                <ConfirmActionContent
                    icon='warning'
                    title={t(title)}
                    message={t(body)}
                    confirmLabel={t('common.done')}
                    onConfirm={() => {
                        removeNotice(notice.id)
                        dismiss(sheetId)
                    }}
                    testID='undelivered-reply-notice'
                    confirmTestID='undelivered-reply-done'
                />
            ),
            options: {
                size: 'auto',
                enablePanDownToClose: false,
                enableCloseOnBackdropPress: false,
            },
        })
    }, [canOpen, notice, sheetId, request, dismiss, removeNotice, t])
}
