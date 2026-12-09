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

import { createNativeStackNavigator } from '@react-navigation/native-stack'
import {
    BackupIntroScreen,
    OnboardingDoneScreen,
    ShowPhraseScreen,
    VerifyPhraseScreen,
} from '@modules/backup/routes'
import { WelcomeScreen } from '@modules/onboarding/routes'
import {
    EnableBiometricsScreen,
    SetPasscodeScreen,
} from '@modules/security/routes'
import type { OnboardingStackParamList } from './types'

const Stack = createNativeStackNavigator<OnboardingStackParamList>()

type OnboardingNavigatorProps = {
    initialRouteName: keyof OnboardingStackParamList
}

export const OnboardingNavigator = ({
    initialRouteName,
}: OnboardingNavigatorProps) => (
    <Stack.Navigator
        initialRouteName={initialRouteName}
        screenOptions={{ headerShown: false }}
    >
        <Stack.Screen
            name='Welcome'
            component={WelcomeScreen}
        />
        <Stack.Screen
            name='SetPasscode'
            component={SetPasscodeScreen}
        />
        <Stack.Screen
            name='EnableBiometrics'
            component={EnableBiometricsScreen}
        />
        <Stack.Screen
            name='BackupIntro'
            component={BackupIntroScreen}
        />
        <Stack.Screen name='ShowPhrase'>
            {() => <ShowPhraseScreen mode='onboarding' />}
        </Stack.Screen>
        <Stack.Screen name='VerifyPhrase'>
            {() => <VerifyPhraseScreen flow='onboarding' />}
        </Stack.Screen>
        <Stack.Screen
            name='OnboardingDone'
            component={OnboardingDoneScreen}
            options={{ gestureEnabled: false }}
        />
    </Stack.Navigator>
)
