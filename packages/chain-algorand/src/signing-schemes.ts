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

// A leaf with no adapter imports: the descriptor subpath reads it.
import type { SigningScheme } from '@perawallet/wallet-core-chain-contract'

export const ALGORAND_ED25519_SCHEME = {
    curve: 'ed25519',
    algorithm: 'eddsa',
    derivation: 'bip32-ed25519',
} as const satisfies SigningScheme

export const ALGORAND_POST_QUANTUM_SCHEME = {
    curve: null,
    algorithm: 'falcon-1024',
    derivation: null,
} as const satisfies SigningScheme
