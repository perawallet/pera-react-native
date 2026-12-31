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

import { Decimal } from 'decimal.js'
import type { AssetInboxSendSummary } from '../chain-adapter'

export type AssetInboxCostSummary = Pick<
    AssetInboxSendSummary,
    'fundingAmount' | 'networkFee'
>

/**
 * Base units of the native asset: what the group actually pays (the funding
 * payment plus its fees), not any other fee the backend quotes.
 */
export const assetInboxSendCost = ({
    fundingAmount,
    networkFee,
}: AssetInboxCostSummary): Decimal =>
    new Decimal((fundingAmount + networkFee).toString())

export const canCoverAssetInboxSend = ({
    summary,
    nativeMax,
}: {
    summary: AssetInboxCostSummary
    /** Base units of the native asset. */
    nativeMax: Decimal
}): boolean => !nativeMax.lt(assetInboxSendCost(summary))
