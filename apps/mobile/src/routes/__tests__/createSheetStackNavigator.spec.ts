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

import { describe, expect, it } from 'vitest'
import { createStackNavigator } from '@react-navigation/stack'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import * as native from '../createSheetStackNavigator'
import * as web from '../createSheetStackNavigator.web'

const contentStyle = [{ flex: 1 }, { padding: 8 }]

describe('createSheetStackNavigator', () => {
    it('uses the JS stack on iOS and Android and keeps the screen beneath attached', () => {
        expect(native.createSheetStackNavigator).toBe(createStackNavigator)
        expect(native.sheetScreenOptions(contentStyle)).toEqual({
            cardStyle: contentStyle,
            detachPreviousScreen: false,
        })
    })

    it('uses native-stack and its own style option on web', () => {
        expect(web.createSheetStackNavigator).toBe(createNativeStackNavigator)
        expect(web.sheetScreenOptions(contentStyle)).toEqual({ contentStyle })
    })
})
