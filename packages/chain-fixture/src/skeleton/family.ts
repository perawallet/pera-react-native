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

import type {
    DefineChainFamily,
    NoFamilyData,
} from '@perawallet/wallet-core-chain-contract'

// Each slot takes the data only this family reads; docs/CHAINS.md lists them.
type SkeletonFamily = DefineChainFamily<{
    networkRef: NoFamilyData
    accountNative: NoFamilyData
    holdingNative: NoFamilyData
    assetData: NoFamilyData
    submissionData: NoFamilyData
    accountState: NoFamilyData
    transactionData: NoFamilyData
    paymentData: NoFamilyData
    actionData: never
}>

declare module '@perawallet/wallet-core-chain-contract' {
    interface ChainFamilyMembers {
        skeleton: SkeletonFamily
    }
}
