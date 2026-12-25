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

import type { Decimal } from 'decimal.js'
import type { UnsignedTransaction } from '@perawallet/wallet-core-chain-contract'

export type WatchRefusalReason =
    | 'group'
    | 'close'
    | 'rekey'
    | 'opt-in-out'
    | 'clawback'
    | 'zero-amount'
    | 'high-fee'
    | 'note'
    | 'unsupported-type'
    | 'unreadable'

/** A transfer's `assetId` for the chain's native asset, whatever the chain calls it. */
export const NATIVE_ASSET_ID = '0'

export type WatchTransfer = {
    kind: 'payment' | 'asset-transfer'
    sender: string
    receiver: string
    /** The address whose key signs: the sender, or the authority that signs for it. */
    signer: string
    /** The signer is a multisig, so its participants sign rather than one key. */
    isMultisig: boolean
    /** {@link NATIVE_ASSET_ID} for the native asset. */
    assetId: string
    /** Base units of `assetId`. */
    amount: Decimal
    /** Base units of the native asset. */
    fee: Decimal
    /** Changes whenever any signed field changes. */
    fingerprint: string
}

export type WatchApprovalResult =
    | { isApprovable: true; transfer: WatchTransfer }
    | { isApprovable: false; reason: WatchRefusalReason }

/** A chain without this slot has nothing the watch may approve. */
export type WatchChainUi = {
    approvalOf: (txs: readonly UnsignedTransaction[]) => WatchApprovalResult
}
