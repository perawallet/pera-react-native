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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { StackScreenProps } from '@react-navigation/stack'

export type MultisigInvitationParam = {
    customId: string
    createdAt: string
    address: string
    version: number
    threshold: number
    participantAddresses: string[]
}

export type MessagesStackParamList = {
    MessagesHome: Optional<{ initialTab?: 'Inbox' | 'Notifications' }>
    /** One account's incoming assets on every chain it holds. */
    AssetTransferRequests: { accountId: string }
    AssetClaimDetail: { assetIndex: number; scope: ChainScope }
    /** A token waiting on a chain that receives tokens unasked. */
    TokenRequestDetail: {
        accountId: string
        scope: ChainScope
        assetId: string
    }
    ClaimProcessing: {
        mode: 'claim' | 'reject'
        assetIndex: number
        shouldClaimNative: boolean
        scope: ChainScope
    }
    /** Resolves several backend requests one after another, by index into the claim store. */
    BulkClaimProcessing: {
        mode: 'claim' | 'reject'
        assetIndexes: number[]
        scope: ChainScope
    }
    ClaimSuccess: {
        transactionId: string
        variant?: 'claim' | 'reject'
        scope: ChainScope
    }
    MultisigInvitationName: { invitation: MultisigInvitationParam }
}

export type MessagesStackScreenProps<T extends keyof MessagesStackParamList> =
    StackScreenProps<MessagesStackParamList, T>
