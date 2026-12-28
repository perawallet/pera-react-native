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

import type { SigningScheme } from '../models/domain'

export const TEST_SIGNING_SCHEMES = {
    ed25519: {
        curve: 'ed25519',
        algorithm: 'eddsa',
        derivation: 'bip32-ed25519',
    },
    secp256k1: {
        curve: 'secp256k1',
        algorithm: 'ecdsa',
        derivation: 'bip32',
    },
    postQuantum: {
        curve: null,
        algorithm: 'falcon-1024',
        derivation: null,
    },
} as const satisfies Record<string, SigningScheme>
