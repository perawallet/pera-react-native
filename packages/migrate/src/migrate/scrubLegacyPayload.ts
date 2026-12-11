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

import { zeroBytes } from '@perawallet/wallet-core-kms'
import { isRead, type ReadResult } from '@perawallet/wallet-core-shared'
import type { LegacyMigrationData } from '@perawallet/wallet-extension-platform'

const zeroRead = (read: ReadResult<Uint8Array>): void => {
    if (isRead(read)) zeroBytes(read.value)
}

export const scrubLegacyPayloadSecrets = (data: LegacyMigrationData): void => {
    zeroRead(data.auth.pin)
    for (const account of data.accounts) zeroRead(account.secretKey)
    for (const wallet of data.hdSeeds) {
        zeroRead(wallet.entropy)
        for (const key of wallet.keys) zeroRead(key.privateKey)
    }
}
