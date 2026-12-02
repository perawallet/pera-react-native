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

import {
    addressCodecs,
    i18nKey,
    type ChainScope,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    diffAddressCharacters,
    type KnownAddressSource,
} from '@perawallet/wallet-core-transactions'
import { UIBanner, UIText, UIView } from '@components/core'
import { useT } from '../../../../i18n'
import type { UseRecipientSafetyResult } from '../../hooks/useRecipientSafety'
import { AcknowledgeToggle } from '../AcknowledgeToggle'
import { HighlightedAddress } from '../HighlightedAddress'
import { useStyles } from './styles'

const KNOWN_LABEL_KEYS: Record<KnownAddressSource, I18nKey> = {
    'own-account': i18nKey('send.safety.known_own_account'),
    'watched-account': i18nKey('send.safety.known_watched_account'),
    contact: i18nKey('send.safety.known_contact'),
    history: i18nKey('send.safety.known_history'),
}

export type RecipientSafetyNoticeProps = {
    safety: UseRecipientSafetyResult
    recipient: string
    scope: ChainScope
}

export const RecipientSafetyNotice = ({
    safety,
    recipient,
    scope,
}: RecipientSafetyNoticeProps) => {
    const t = useT()
    const styles = useStyles()
    const { assessment, isPending, isAcknowledged, toggleAcknowledged } = safety

    if (isPending) {
        return (
            <UIText
                variant='caption'
                color='textSecondary'
            >
                {t('send.safety.checking')}
            </UIText>
        )
    }

    if (assessment?.kind === 'first-send') {
        return (
            <UIBanner
                tone='info'
                title={t('send.safety.first_send_title')}
                body={t('send.safety.first_send_body')}
            />
        )
    }

    if (assessment?.kind !== 'look-alike') return null

    const codec = addressCodecs.get(scope.chainId)
    const { knownAddress } = assessment
    const shown = codec.normalize(recipient)
    const known = codec.normalize(knownAddress.address)

    return (
        <UIView
            style={styles.body}
            testID='send-safety-look-alike'
        >
            <UIBanner
                tone='negative'
                title={t('send.safety.look_alike_title')}
                body={t('send.safety.look_alike_body')}
            />
            <HighlightedAddress
                label={t('send.safety.look_alike_recipient_label')}
                segments={diffAddressCharacters(shown, known)}
            />
            <HighlightedAddress
                label={t(KNOWN_LABEL_KEYS[knownAddress.source], {
                    name: knownAddress.name ?? codec.truncate(known),
                })}
                segments={diffAddressCharacters(known, shown)}
            />
            <AcknowledgeToggle
                label={t('send.safety.look_alike_acknowledge')}
                isChecked={isAcknowledged}
                onToggle={toggleAcknowledged}
                testID='send-safety-acknowledge'
            />
        </UIView>
    )
}
