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

import type { Optional } from '@perawallet/wallet-core-shared'
import type { EntryPoint } from './catalog'

export type EntryFlow = 'swap' | 'fund' | 'card' | 'gift_card' | 'staking'

// In memory rather than a route param: tabs stay mounted and keep their old
// params, so a later tab press would be credited to the last button.
let pending: Optional<{ flow: EntryFlow; entryPoint: EntryPoint }>

/** Call right before navigating to the flow. */
export const setEntryPoint = (
    flow: EntryFlow,
    entryPoint: EntryPoint,
): void => {
    pending = { flow, entryPoint }
}

export const clearEntryPoint = (): void => {
    pending = undefined
}

/** Reads what opened the flow, once. */
export const takeEntryPoint = (flow: EntryFlow): Optional<EntryPoint> => {
    if (pending?.flow !== flow) return undefined
    const { entryPoint } = pending
    pending = undefined
    return entryPoint
}
