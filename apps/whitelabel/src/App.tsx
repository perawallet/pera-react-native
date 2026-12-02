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

import { StyleSheet } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { UIScreen, UIText } from '@components/core'
import { brand } from './brand'
import { ThemeRoot } from './theme/ThemeRoot'

export const App = () => (
    <GestureHandlerRootView style={StyleSheet.absoluteFill}>
        <SafeAreaProvider>
            <ThemeRoot>
                <BottomSheetModalProvider>
                    <UIScreen title={brand.displayName}>
                        <UIText variant='body'>{brand.displayName}</UIText>
                    </UIScreen>
                </BottomSheetModalProvider>
            </ThemeRoot>
        </SafeAreaProvider>
    </GestureHandlerRootView>
)
