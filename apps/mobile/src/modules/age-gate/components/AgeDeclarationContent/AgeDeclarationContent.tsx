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

import { useTranslation } from 'react-i18next'

import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useBottomSheetResult } from '@modules/bottom-sheet'

export const AgeDeclarationContent = () => {
    const { t } = useTranslation()
    const { resolve } = useBottomSheetResult<boolean>()
    return (
        <ConfirmActionContent
            icon='locked'
            title={t('age_gate.declare.title')}
            message={t('age_gate.declare.body')}
            confirmLabel={t('age_gate.declare.yes')}
            cancelLabel={t('age_gate.declare.no')}
            confirmValue={true}
            // "No" is a reply, unlike a sheet closed from outside.
            onCancel={() => resolve(false)}
            testID='age-gate-declaration'
            confirmTestID='age-gate-declaration-confirm'
            cancelTestID='age-gate-declaration-cancel'
        />
    )
}
