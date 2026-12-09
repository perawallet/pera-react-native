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

import { useEffect } from 'react'
import { useNavigation } from '@react-navigation/native'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { SCREEN_ANIMATION_CONFIG } from '@constants/ui'
import { NavigationHeader } from '@components/NavigationHeader'
import type { NativeStackHeaderProps } from '@react-navigation/native-stack'
import { createAppStackNavigator } from '@routes/createAppStackNavigator'
import { AddAccountScreen } from '@modules/onboarding/screens/AddAccountScreen'
import { AddAccountOptionsScreen } from '@modules/onboarding/screens/AddAccountOptionsScreen'
import { WatchInfoScreen } from '@modules/onboarding/screens/WatchInfoScreen'
import { WatchAccountScreen } from '@modules/onboarding/screens/WatchAccountScreen'
import { SelectHDWalletScreen } from '@modules/onboarding/screens/SelectHDWalletScreen'
import { PqEnterpriseConnectScreen } from '@modules/pq-enterprise/routes'
import { screenListeners } from '@routes/listeners'
import { useCapabilityCheck } from '@hooks/useCapability'
import { fullScreenLayout } from '@layouts/index'

import { useAccountFlowReturnStore } from '../hooks/useAccountFlowReturnStore'
import type { AddAccountStackParamList } from './types'
import {
    renderImportFlowScreens,
    withAccountErrorBoundary,
    type ImportFlowStack,
} from './shared-screens'

const AddAccountScreenWithErrorBoundary =
    withAccountErrorBoundary(AddAccountScreen)
const AddAccountOptionsScreenWithErrorBoundary = withAccountErrorBoundary(
    AddAccountOptionsScreen,
)
const SelectHDWalletScreenWithErrorBoundary =
    withAccountErrorBoundary(SelectHDWalletScreen)
const WatchInfoScreenWithErrorBoundary =
    withAccountErrorBoundary(WatchInfoScreen)
const WatchAccountScreenWithErrorBoundary =
    withAccountErrorBoundary(WatchAccountScreen)
const PqEnterpriseConnectScreenWithErrorBoundary = withAccountErrorBoundary(
    PqEnterpriseConnectScreen,
)

const AddAccountStack = createAppStackNavigator<AddAccountStackParamList>()

export const AddAccountStackNavigator = () => {
    const isAllowed = useCapabilityCheck()
    const navigation = useNavigation()

    // beforeRemove, not an unmount cleanup: it fires only when the visit ends,
    // never on a remount that would drop the target mid-flow.
    useEffect(
        () =>
            navigation.addListener('beforeRemove', () =>
                useAccountFlowReturnStore.getState().clearReturnTo(),
            ),
        [navigation],
    )
    return (
        <AddAccountStack.Navigator
            initialRouteName='AddAccountHome'
            screenOptions={{
                headerShown: true,
                header: (props: NativeStackHeaderProps) => (
                    <NavigationHeader {...props} />
                ),
                ...SCREEN_ANIMATION_CONFIG,
            }}
            screenListeners={screenListeners}
        >
            <AddAccountStack.Screen
                name='AddAccountHome'
                options={{ headerShown: false }}
                layout={fullScreenLayout}
                component={AddAccountScreenWithErrorBoundary}
            />
            <AddAccountStack.Screen
                name='AddAccountOptions'
                options={{ title: '' }}
                component={AddAccountOptionsScreenWithErrorBoundary}
            />
            <AddAccountStack.Screen
                name='SelectHDWallet'
                options={{ title: '' }}
                component={SelectHDWalletScreenWithErrorBoundary}
            />
            {isAllowed({ anyChain: 'watchAccounts' }) && (
                <AddAccountStack.Screen
                    name='WatchInfo'
                    options={{ title: '' }}
                    component={WatchInfoScreenWithErrorBoundary}
                />
            )}
            {isAllowed({ anyChain: 'watchAccounts' }) && (
                <AddAccountStack.Screen
                    name='WatchAccount'
                    options={{ title: '' }}
                    component={WatchAccountScreenWithErrorBoundary}
                />
            )}
            <AddAccountStack.Screen
                name='PqEnterpriseConnect'
                options={{ title: '' }}
                component={PqEnterpriseConnectScreenWithErrorBoundary}
            />
            {renderImportFlowScreens(
                AddAccountStack as unknown as ImportFlowStack,
                isAllowed,
                ALGORAND_CHAIN_ID,
            )}
        </AddAccountStack.Navigator>
    )
}
