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

import type { StackHeaderProps } from '@react-navigation/stack'

import { PWIcon } from '@components/core'
import { NavigationHeader } from '@components/NavigationHeader'
import {
    createSheetStackNavigator,
    sheetScreenOptions,
} from '@routes/createSheetStackNavigator'
import { useReceiveFunds } from '@modules/transactions/hooks'
import { useLanguage } from '@hooks/useLanguage'
import { AccountSelectionScreen } from '../../screens/receive-funds/AccountSelectionScreen'
import { ChainSelectionScreen } from '../../screens/receive-funds/ChainSelectionScreen'
import { QRViewScreen } from '../../screens/receive-funds/QRViewScreen'
import { useStyles } from './styles'
import type { ReceiveFundsStackParamList } from './types'
import { useReceiveFundsRoutes } from './useReceiveFundsRoutes'

const Stack = createSheetStackNavigator<ReceiveFundsStackParamList>()

export const ReceiveFundsRoutes = () => {
    const { t } = useLanguage()
    const { canSelectAccount, onFinished } = useReceiveFunds()
    const { initialRouteName } = useReceiveFundsRoutes()
    const styles = useStyles()

    return (
        <Stack.Navigator
            initialRouteName={initialRouteName}
            detachInactiveScreens={false}
            screenOptions={{
                headerShown: true,
                header: (props: StackHeaderProps) => (
                    <NavigationHeader
                        {...props}
                        safeArea={false}
                    />
                ),
                ...sheetScreenOptions([styles.screenContent, styles.tabItem]),
            }}
        >
            <Stack.Screen
                name='AccountSelection'
                component={AccountSelectionScreen}
                options={{
                    title: 'receive_funds.account_selection.title',
                    headerLeft: () => (
                        <PWIcon
                            name='cross'
                            onPress={onFinished}
                            accessibilityLabel={t('common.close.label')}
                            testID='receive_close_button'
                        />
                    ),
                }}
            />

            <Stack.Screen
                name='ChainSelection'
                component={ChainSelectionScreen}
                options={{
                    title: 'chain_selection.title',
                    ...(canSelectAccount
                        ? {}
                        : {
                              headerLeft: () => (
                                  <PWIcon
                                      name='cross'
                                      onPress={onFinished}
                                      accessibilityLabel={t(
                                          'common.close.label',
                                      )}
                                      testID='receive_close_button'
                                  />
                              ),
                          }),
                }}
            />

            <Stack.Screen
                name='QRView'
                component={QRViewScreen}
            />
        </Stack.Navigator>
    )
}
