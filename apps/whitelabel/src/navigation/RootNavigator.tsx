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

import { useMemo } from 'react'
import { NavigationContainer } from '@react-navigation/native'
import { useTheme } from '@rneui/themed'
import { UIEmptyState, UIScreen } from '@components/core'
import { useT } from '../i18n'
import { navigationThemeFor } from '../theme/navigationTheme'
import { MainNavigator } from './MainNavigator'
import { OnboardingNavigator } from './OnboardingNavigator'
import { useRootRoute } from './useRootRoute'

export const RootNavigator = () => {
    const { theme } = useTheme()
    const navigationTheme = useMemo(() => navigationThemeFor(theme), [theme])
    const root = useRootRoute()
    const t = useT()

    // A bare brand background while the PIN check resolves.
    if (root.route === 'checking') return <UIScreen>{null}</UIScreen>
    if (root.route === 'checkFailed') {
        return (
            <UIScreen>
                <UIEmptyState
                    icon='alert-triangle'
                    title={t('bootstrap.error.title')}
                    body={t('bootstrap.error.body')}
                    actionLabel={t('bootstrap.error.retry')}
                    onAction={root.retry}
                />
            </UIScreen>
        )
    }

    return (
        <NavigationContainer theme={navigationTheme}>
            {root.route === 'main' ? (
                <MainNavigator />
            ) : (
                <OnboardingNavigator
                    initialRouteName={root.onboardingInitial}
                />
            )}
        </NavigationContainer>
    )
}
