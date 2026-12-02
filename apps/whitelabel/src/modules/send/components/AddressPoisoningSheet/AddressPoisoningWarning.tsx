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

import { UIButton, UIText, UIView } from '@components/core'
import { useT } from '../../../../i18n'
import type { PoisoningReview } from '../../hooks/useRecipientPoisoningGate'
import { AcknowledgeToggle } from '../AcknowledgeToggle'
import { HighlightedAddress } from '../HighlightedAddress'
import { useStyles } from './styles'
import { useAddressPoisoningWarning } from './useAddressPoisoningWarning'

export type AddressPoisoningWarningProps = {
    review: PoisoningReview
    onDecide: (isContinue: boolean) => void
}

export const AddressPoisoningWarning = ({
    review,
    onDecide,
}: AddressPoisoningWarningProps) => {
    const t = useT()
    const styles = useStyles()
    const { risk, address } = review
    const {
        isAcknowledged,
        toggleAcknowledged,
        recipientSegments,
        similarToSegments,
    } = useAddressPoisoningWarning({ recipient: address, risk })

    return (
        <UIView style={styles.body}>
            <UIText color='textSecondary'>
                {risk.kind === 'lookalike'
                    ? t('send.poisoning.lookalike_body')
                    : t('send.poisoning.dust_body')}
            </UIText>
            <HighlightedAddress
                label={t('send.poisoning.recipient_label')}
                segments={recipientSegments}
                testID='send-poisoning-recipient'
            />
            {similarToSegments ? (
                <HighlightedAddress
                    label={t('send.poisoning.similar_to_label')}
                    segments={similarToSegments}
                    testID='send-poisoning-similar-to'
                />
            ) : null}
            <AcknowledgeToggle
                label={t('send.poisoning.acknowledge')}
                isChecked={isAcknowledged}
                onToggle={toggleAcknowledged}
                testID='send-poisoning-acknowledge'
            />
            <UIButton
                title={t('send.poisoning.confirm')}
                onPress={() => onDecide(true)}
                isDisabled={!isAcknowledged}
                testID='send-poisoning-continue'
            />
            <UIButton
                title={t('common.cancel')}
                variant='ghost'
                onPress={() => onDecide(false)}
                testID='send-poisoning-cancel'
            />
        </UIView>
    )
}
