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

import type { SwapAsset, SwapHistoryItem, SwapStatus } from '../models'

// Expired and cancelled orders stay out: they usually end before the wallet
// pays, and the Swap screen's tracked-orders banner follows one that didn't.
export const VISIBLE_SWAP_STATUSES: readonly SwapStatus[] = [
    'pending',
    'in_progress',
    'completed',
    'failed',
    'refunded',
]

/** A swap the history list shows: a visible status, with both assets resolved. */
export const isListedSwap = (
    item: SwapHistoryItem,
): item is SwapHistoryItem & { assetIn: SwapAsset; assetOut: SwapAsset } =>
    VISIBLE_SWAP_STATUSES.includes(item.status) &&
    item.assetIn !== null &&
    item.assetOut !== null
