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

import { UIButton, UIEmptyState, UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { useEnableBiometricsScreen } from './useEnableBiometricsScreen'

export const EnableBiometricsScreen = () => {
    const t = useT()
    const { isAvailable, isEnabling, enable, skip } =
        useEnableBiometricsScreen()

    // A bare background while availability resolves; unavailable moves on.
    if (!isAvailable) return <UIScreen>{null}</UIScreen>

    return (
        <UIScreen
            footer={
                <>
                    <UIButton
                        title={t('security.enable_biometrics.enable')}
                        onPress={() => void enable()}
                        isLoading={isEnabling}
                        testID='enable-biometrics'
                    />
                    <UIButton
                        variant='secondary'
                        title={t('security.enable_biometrics.skip')}
                        onPress={skip}
                        isDisabled={isEnabling}
                        testID='skip-biometrics'
                    />
                </>
            }
        >
            <UIEmptyState
                icon='fingerprint'
                title={t('security.enable_biometrics.title')}
                body={t('security.enable_biometrics.body')}
            />
        </UIScreen>
    )
}
