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

import { matchRead, type ReadResult } from '@perawallet/wallet-core-shared'

/** A label for logs and the developer viewer; never holds the bytes. */
export const describeLegacySecretRead = (
    read: ReadResult<Uint8Array>,
): string =>
    matchRead(read, {
        read: value =>
            value.length === 0 ? 'read (empty)' : `read (${value.length} B)`,
        absent: () => 'absent',
        failed: reason => `failed: ${reason}`,
    })

export const describeLegacyCountRead = (read: ReadResult<number>): string =>
    matchRead(read, {
        read: count => `read (${count})`,
        absent: () => 'absent',
        failed: reason => `failed: ${reason}`,
    })
