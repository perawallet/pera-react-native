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
import { UIBanner, UIButton, UIScreen, UIText } from '@components/core'
import { BrandLogo } from '../../../../brand'
import { useT } from '../../../../i18n'
import { TermsText } from '../../components/TermsText'
import { useWelcomeScreen } from './useWelcomeScreen'

export const WelcomeScreen = () => {
    const t = useT()
    const { handleCreatePress, isCreating, hasError } = useWelcomeScreen()

    return (
        <UIScreen
            footer={
                <>
                    <UIButton
                        title={t('onboarding.welcome.create')}
                        onPress={() => void handleCreatePress()}
                        isLoading={isCreating}
                        testID='welcome-create'
                    />
                    <TermsText
                        i18nKey={i18nKey('onboarding.welcome.terms')}
                        align='center'
                    />
                </>
            }
        >
            <BrandLogo size='lg' />
            <UIText variant='title'>{t('onboarding.welcome.title')}</UIText>
            <UIText color='textSecondary'>
                {t('onboarding.welcome.subtitle')}
            </UIText>
            {hasError ? (
                <UIBanner
                    tone='negative'
                    title={t('onboarding.welcome.create_error')}
                />
            ) : null}
        </UIScreen>
    )
}
