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

import type { SwapGroupFunds } from '../models'

/**
 * What a swap order amounts to when the group at `failedIndex` was refused
 * after the ones before it were sent. A group that doesn't say what it moves
 * counts as moving funds, and never as only the Pera fee.
 */
export const swapGroupFailureOf = (
    groups: Partial<SwapGroupFunds>[],
    failedIndex: number,
): 'only-fee-unsent' | 'partly-sent' | 'nothing-moved' => {
    const funded = groups
        .slice(0, failedIndex)
        .filter(group => group.movesFunds !== false)
    if (funded.length === 0) return 'nothing-moved'
    return funded.some(group => group.paysOnlyPeraFee === false) &&
        groups.slice(failedIndex).every(group => group.paysOnlyPeraFee)
        ? 'only-fee-unsent'
        : 'partly-sent'
}
