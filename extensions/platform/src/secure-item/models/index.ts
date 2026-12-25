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

import type { Nullable } from '@perawallet/wallet-core-shared'

/**
 * Small secrets bound to this device: stored only while the device is
 * unlocked, never backed up or migrated, and readable without user
 * authentication.
 */
export interface SecureItemService {
    /** `null` when nothing is stored under `service`. Rejects when the item exists but cannot be read (device locked). */
    read(service: string): Promise<Nullable<Uint8Array>>
    write(service: string, bytes: Uint8Array): Promise<void>
    /** Resolves when nothing is stored. */
    remove(service: string): Promise<void>
}
