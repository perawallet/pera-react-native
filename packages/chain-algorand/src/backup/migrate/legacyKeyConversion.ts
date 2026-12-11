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
    algo25SecretKeyToIndices,
    entropyToIndices,
} from '@perawallet/wallet-core-kms'
import type { LegacyHDWallet } from '@perawallet/wallet-extension-platform'
import { isRead } from '@perawallet/wallet-core-shared'
import {
    LegacyKeyUnreadError,
    unreadLegacyKeyReason,
} from '@perawallet/wallet-core-migrate'

export { algo25SecretKeyToIndices }

export const hdWalletEntropyToIndices = (
    parent: LegacyHDWallet,
): Uint16Array => {
    if (isRead(parent.entropy) && parent.entropy.value.length > 0) {
        const entropy = Uint8Array.from(parent.entropy.value)
        try {
            return entropyToIndices(entropy)
        } finally {
            entropy.fill(0)
        }
    }
    throw new LegacyKeyUnreadError(unreadLegacyKeyReason(parent.entropy))
}
