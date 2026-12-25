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

// A nested `@react-navigation/stack` navigator needs a `flex: 1` chain to resolve
// a real pixel height, and inside PWBottomSheet.web's Modal one link (CardStack's
// `MaybeScreenContainer`, whose only child is absolutely positioned) collapses to
// `height: 0`. CardContent's `overflow: hidden` then clips everything and the sheet
// paints blank. native-stack's web screens are plain Views with no
// measure-then-clip step.
import type { StyleProp, ViewStyle } from 'react-native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import type { createStackNavigator } from '@react-navigation/stack'

// Call sites are typed against the JS stack. native-stack ignores its
// `detachInactiveScreens`, and `sheetScreenOptions` maps the one clashing option.
export const createSheetStackNavigator =
    createNativeStackNavigator as unknown as typeof createStackNavigator

export const sheetScreenOptions = (contentStyle: StyleProp<ViewStyle>) => ({
    contentStyle,
})
