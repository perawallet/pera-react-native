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

// A leaf with no adapter imports: the descriptor reads it.
import type { HdPathTemplate } from '@perawallet/wallet-core-chain-contract'
import { EVM_SIGNING_SCHEME } from './signing-schemes'

/**
 * The path MetaMask and Ledger Live derive. Every EVM chain shares it, whatever
 * the coin type of its native asset.
 */
export const EVM_HD_PATH: HdPathTemplate = {
    scheme: EVM_SIGNING_SCHEME,
    purpose: 44,
    coinType: 60,
    segments: [
        {
            index: 'account',
            isHardened: true,
            walk: { gapLimit: 5, indexLimit: 50 },
        },
        { value: 0, isHardened: false },
        {
            index: 'keyIndex',
            isHardened: false,
            walk: { gapLimit: 5, indexLimit: 20 },
        },
    ],
}
