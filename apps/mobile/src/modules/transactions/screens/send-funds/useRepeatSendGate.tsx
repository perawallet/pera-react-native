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
    checkRepeatSend,
    type RepeatSendState,
    type SendIntent,
} from '@perawallet/wallet-core-transactions'
import { logger } from '@perawallet/wallet-core-shared'
import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useSendScope } from '@modules/transactions/hooks'

type UseRepeatSendGateResult = {
    /** False when the user backed out of the warning. */
    confirmRepeatSend: (intent: SendIntent) => Promise<boolean>
}

export const useRepeatSendGate = (): UseRepeatSendGateResult => {
    const scope = useSendScope()
    const { t } = useLanguage()
    const { request } = useBottomSheet()

    const confirmRepeatSend = useCallback(
        async (intent: SendIntent) => {
            let state: RepeatSendState
            try {
                state = await checkRepeatSend(scope, intent)
            } catch (error) {
                // A warning, never a gate the send can't pass.
                logger.warn('repeat send: check failed', { error })
                return true
            }

            if (state === 'clear') return true

            const isConfirmed = await request<boolean>({
                contents: (
                    <ConfirmActionContent
                        icon='warning'
                        iconVariant='warning'
                        title={t('send_funds.repeat_send.title')}
                        message={t(
                            state === 'landed'
                                ? 'send_funds.repeat_send.landed_body'
                                : 'send_funds.repeat_send.body',
                        )}
                        confirmLabel={t('send_funds.repeat_send.confirm')}
                        cancelLabel={t('common.cancel.label')}
                        testID='repeat_send_warning'
                        confirmTestID='repeat_send_confirm'
                        cancelTestID='repeat_send_cancel'
                    />
                ),
                options: { size: 'auto' },
            })
            return isConfirmed === true
        },
        [scope, request, t],
    )

    return { confirmRepeatSend }
}
