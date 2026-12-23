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

import type { ParamListBase, RouteProp } from '@react-navigation/native'
import { SCREEN_NAMES, track } from '@perawallet/wallet-core-device'
import type { Nullable } from '@perawallet/wallet-core-shared'

let previousScreen: Nullable<string> = null
export const resetPreviousScreenForTesting = () => {
    previousScreen = null
}

/** The screen on show when analytics is allowed had its view dropped. */
export const reportCurrentScreen = (): void => {
    if (previousScreen === null) return
    track('screen_view', {
        screen_name: previousScreen,
        previous_screen: null,
    })
}

export const screenListeners = ({
    route,
}: {
    route: RouteProp<ParamListBase>
}) => ({
    focus: () => {
        const screen = route.name
        // Navigators that only hold other screens are not in the list.
        if (screen === previousScreen || !SCREEN_NAMES.includes(screen)) return
        track('screen_view', {
            screen_name: screen,
            previous_screen: previousScreen,
        })
        previousScreen = screen
    },
})
