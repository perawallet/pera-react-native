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

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { UIButton, UISheet } from '@components/core'
import { useT } from '../../../../i18n'
import { useTermsAcceptance } from '../../hooks/useTermsAcceptance'
import { TermsText } from '../TermsText'

const noop = () => {}

// Not dismissable: Main stays blocked until the current terms are accepted.
export const TermsSheet = () => {
    const t = useT()
    const { needsAcceptance, accept } = useTermsAcceptance()

    return (
        <UISheet
            isOpen={needsAcceptance}
            isDismissable={false}
            onClose={noop}
            title={t('onboarding.terms_sheet.title')}
        >
            <TermsText i18nKey={i18nKey('onboarding.terms_sheet.body')} />
            <UIButton
                title={t('onboarding.terms_sheet.accept')}
                onPress={accept}
            />
        </UISheet>
    )
}
