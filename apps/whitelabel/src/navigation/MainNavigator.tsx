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
import { TransactionDetailScreen } from '@modules/activity/routes'
import { AssetDetailScreen } from '@modules/assets/routes'
import { BackupNavigator, ShowPhraseScreen } from '@modules/backup/routes'
import { HomeScreen } from '@modules/home/routes'
import { ReceiveScreen } from '@modules/receive/routes'
import { SendNavigator } from '@modules/send/routes'
import {
    SettingsAboutScreen,
    SettingsCurrencyScreen,
    SettingsLanguageScreen,
    SettingsRemoveWalletScreen,
    SettingsScreen,
    SettingsSecurityScreen,
} from '@modules/settings/routes'
import { TermsSheet } from '@modules/onboarding'
import { PinVerifySheet } from '@modules/security'
import type { MainStackParamList } from './types'

const Stack = createNativeStackNavigator<MainStackParamList>()

export const MainNavigator = () => (
    <>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
            <Stack.Screen
                name='Home'
                component={HomeScreen}
            />
            <Stack.Screen
                name='AssetDetail'
                component={AssetDetailScreen}
            />
            <Stack.Screen
                name='TransactionDetail'
                component={TransactionDetailScreen}
            />
            <Stack.Screen
                name='Receive'
                component={ReceiveScreen}
            />
            <Stack.Screen
                name='Backup'
                component={BackupNavigator}
            />
            <Stack.Screen
                name='Settings'
                component={SettingsScreen}
            />
            <Stack.Screen
                name='SettingsCurrency'
                component={SettingsCurrencyScreen}
            />
            <Stack.Screen
                name='SettingsLanguage'
                component={SettingsLanguageScreen}
            />
            <Stack.Screen
                name='SettingsSecurity'
                component={SettingsSecurityScreen}
            />
            {/* Settings mode asks for the PIN itself, so no gate here. */}
            <Stack.Screen name='SettingsRecoveryPhrase'>
                {() => <ShowPhraseScreen mode='settings' />}
            </Stack.Screen>
            <Stack.Screen
                name='SettingsRemoveWallet'
                component={SettingsRemoveWalletScreen}
            />
            <Stack.Screen
                name='SettingsAbout'
                component={SettingsAboutScreen}
            />
            {/* A plain push, not `presentation: 'modal'`: see RootComponent.
                No swipe out of the flow: from Result it would leave behind a
                send that may still land. The flow's back buttons remain. */}
            <Stack.Screen
                name='Send'
                component={SendNavigator}
                options={{
                    animation: 'slide_from_bottom',
                    gestureEnabled: false,
                }}
            />
        </Stack.Navigator>
        <TermsSheet />
        <PinVerifySheet />
    </>
)
