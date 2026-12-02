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

import { Linking } from 'react-native'
import { Trans } from 'react-i18next'
import type { I18nKey } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import { UIText } from '@components/core'
import { brand } from '../../../../brand'

const openLink = (url: string) => () => {
    // oxlint-disable-next-line pera/no-unvalidated-open-url -- build-time brand config
    Linking.openURL(url).catch(error => {
        logger.warn('Unable to open link', { error })
    })
}

export type TermsTextProps = {
    // A sentence with the terms link as <0> and the privacy link as <1>.
    i18nKey: I18nKey
    align?: 'left' | 'center'
}

export const TermsText = ({ i18nKey, align = 'left' }: TermsTextProps) => (
    <UIText
        variant='caption'
        color='textSecondary'
        align={align}
    >
        <Trans
            i18nKey={i18nKey}
            components={[
                <UIText
                    key='terms'
                    variant='caption'
                    color='primary'
                    onPress={openLink(brand.links.terms)}
                />,
                <UIText
                    key='privacy'
                    variant='caption'
                    color='primary'
                    onPress={openLink(brand.links.privacy)}
                />,
            ]}
        />
    </UIText>
)
