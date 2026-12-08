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

import type { TaxIdInput } from '@perawallet/wallet-core-card'
import { KeyValueRow } from '@components/KeyValueRow'
import { PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { CardConfirmationSheet } from '../CardConfirmationSheet'
import { useCardTaxIdConfirmationSheet } from './useCardTaxIdConfirmationSheet'
import { useStyles } from './styles'

type CardTaxIdConfirmationSheetProps = {
    input: TaxIdInput
    /** The value as the user typed it, e.g. an SSN with its dashes. */
    displayValue: string
    /** Name of the TIN's issuing country; absent for an SSN. */
    countryName?: string
}

/** Last check before the tax ID is stored: Baanx keeps the first value for good. */
export const CardTaxIdConfirmationSheet = ({
    input,
    displayValue,
    countryName,
}: CardTaxIdConfirmationSheetProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { isSaving, onConfirm, onClose } =
        useCardTaxIdConfirmationSheet(input)
    const isSsn = 'ssn' in input

    return (
        <CardConfirmationSheet
            title={t('peraCard.tax_id.confirm_title')}
            body={t('peraCard.tax_id.confirm_body')}
            confirmLabel={t('peraCard.tax_id.confirm_button')}
            closeLabel={t('peraCard.tax_id.edit_button')}
            isPending={isSaving}
            onConfirm={onConfirm}
            onClose={onClose}
            testID='card_tax_id_confirmation_sheet'
            confirmTestID='card_tax_id_confirm_button'
            closeTestID='card_tax_id_edit_button'
        >
            <PWView style={styles.summary}>
                <KeyValueRow
                    title={
                        isSsn
                            ? t('peraCard.personal_details.ssn_label')
                            : t('peraCard.additional_details.tin_label')
                    }
                >
                    <PWText testID='card_tax_id_summary_value'>
                        {displayValue}
                    </PWText>
                </KeyValueRow>
                {countryName ? (
                    <KeyValueRow
                        title={t(
                            'peraCard.additional_details.tin_country_label',
                        )}
                    >
                        <PWText testID='card_tax_id_summary_country'>
                            {countryName}
                        </PWText>
                    </KeyValueRow>
                ) : null}
            </PWView>
        </CardConfirmationSheet>
    )
}
