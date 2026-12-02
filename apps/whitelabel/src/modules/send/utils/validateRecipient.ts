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

import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'

export type RecipientError = 'invalid' | 'self'

export const validateRecipient = (
    chainId: ChainId,
    input: string,
    ownAddress: string,
): { address: string } | { error: RecipientError } => {
    const address = input.trim()
    if (!addressCodecs.has(chainId)) return { error: 'invalid' }
    const codec = addressCodecs.get(chainId)
    if (!codec.isValid(address)) return { error: 'invalid' }
    // areEqual, not ===: checksum case (EIP-55) and base32 case would slip past.
    if (codec.isValid(ownAddress) && codec.areEqual(address, ownAddress)) {
        return { error: 'self' }
    }
    return { address: codec.normalize(address) }
}
