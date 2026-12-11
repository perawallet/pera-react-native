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
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

// RNW doesn't reset the browser's default :focus-visible ring; longhand is
// required since RNW rejects the `outline` shorthand.
export const inputFocusRingReset: Nullable<object> = {
    outlineStyle: 'none',
} as unknown as object

// mousedown on the icon blurs the input first, which would unmount a
// focus-conditional toggle before its press lands.
export const isVisibilityToggleAlwaysMounted = true

// gorhom's input throws outside a real gorhom sheet, and web never mounts one.
export const sheetTextInputComponent: Optional<ComponentType<TextInputProps>> =
    undefined
