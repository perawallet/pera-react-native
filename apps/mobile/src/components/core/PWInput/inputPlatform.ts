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

import type { ComponentType } from 'react'
import type { TextInputProps } from 'react-native'
import { BottomSheetTextInput } from '@gorhom/bottom-sheet'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

/** Extra style spread into the text input. Native has no focus ring to reset. */
export const inputFocusRingReset: Nullable<object> = null

/** Native keeps the reveal toggle focus-gated, like the app's other password fields. */
export const isVisibilityToggleAlwaysMounted = false

/** gorhom's input reports focus to its sheet, which is what lifts a content-sized sheet above the keyboard. */
export const sheetTextInputComponent: Optional<ComponentType<TextInputProps>> =
    BottomSheetTextInput
