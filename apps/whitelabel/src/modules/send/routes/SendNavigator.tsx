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
import type { SendStackParamList } from '@navigation/types'
import { AmountScreen } from '../screens/AmountScreen'
import { RecipientScreen } from '../screens/RecipientScreen'
import { ResultScreen } from '../screens/ResultScreen'
import { ReviewScreen } from '../screens/ReviewScreen'
import { SelectAssetScreen } from '../screens/SelectAssetScreen'

const Stack = createNativeStackNavigator<SendStackParamList>()

export const SendNavigator = () => (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen
            name='SelectAsset'
            component={SelectAssetScreen}
        />
        <Stack.Screen
            name='Recipient'
            component={RecipientScreen}
        />
        <Stack.Screen
            name='Amount'
            component={AmountScreen}
        />
        <Stack.Screen
            name='Review'
            component={ReviewScreen}
        />
        {/* A native swipe can't be cancelled from JS, and Result must not
            hand the user back to Review behind a send that may have landed. */}
        <Stack.Screen
            name='Result'
            component={ResultScreen}
            options={{ gestureEnabled: false }}
        />
    </Stack.Navigator>
)
