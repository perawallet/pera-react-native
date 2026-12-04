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

import type { NativeStackHeaderProps } from '@react-navigation/native-stack'
import { SCREEN_ANIMATION_CONFIG } from '@constants/ui'
import { NavigationHeader } from '@components/NavigationHeader'
import { createAppStackNavigator } from '@routes/createAppStackNavigator'
import { screenListeners } from '@routes/listeners'
import { PqEnterpriseApprovalsScreen } from '../screens/PqEnterpriseApprovalsScreen'
import { PqEnterpriseInviteScreen } from '../screens/PqEnterpriseInviteScreen'
import type { PqEnterpriseStackParamList } from './types'

export type { PqEnterpriseStackParamList } from './types'
export { PqEnterpriseConnectScreen } from '../screens/PqEnterpriseConnectScreen'

const PqEnterpriseStack = createAppStackNavigator<PqEnterpriseStackParamList>()

export const PqEnterpriseStackNavigator = () => (
    <PqEnterpriseStack.Navigator
        initialRouteName='PqEnterpriseApprovals'
        screenOptions={{
            headerShown: true,
            header: (props: NativeStackHeaderProps) => (
                <NavigationHeader {...props} />
            ),
            ...SCREEN_ANIMATION_CONFIG,
        }}
        screenListeners={screenListeners}
    >
        <PqEnterpriseStack.Screen
            name='PqEnterpriseApprovals'
            options={{ title: '' }}
            component={PqEnterpriseApprovalsScreen}
        />
        <PqEnterpriseStack.Screen
            name='PqEnterpriseInvite'
            options={{ title: '' }}
            component={PqEnterpriseInviteScreen}
        />
    </PqEnterpriseStack.Navigator>
)
