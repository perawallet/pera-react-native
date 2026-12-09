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

import { PIN_LENGTH } from '@perawallet/wallet-core-security'
import { UIPinPad, UIText } from '@components/core'
import { useT } from '../../../../i18n'

export type PinEntryProps = {
    title: string
    filledCount: number
    onDigit: (digit: string) => void
    onDelete: () => void
    errorText?: string
    isDisabled?: boolean
}

export const PinEntry = ({
    title,
    filledCount,
    onDigit,
    onDelete,
    errorText,
    isDisabled,
}: PinEntryProps) => {
    const t = useT()

    return (
        <>
            <UIText
                variant='title'
                align='center'
            >
                {title}
            </UIText>
            <UIText
                color='negative'
                align='center'
            >
                {errorText ?? ' '}
            </UIText>
            <UIPinPad
                length={PIN_LENGTH}
                filledCount={filledCount}
                onDigit={onDigit}
                onDelete={onDelete}
                isDisabled={isDisabled}
                deleteLabel={t('common.delete')}
                progressLabel={(filled, length) =>
                    t('common.pin_progress', { filled, length })
                }
            />
        </>
    )
}
