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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '../utils/types'

/**
 * Resolves the header text, or null when this deployment has no secret.
 * Rejects when it exists but cannot be read.
 */
export type DeviceSecretProvider = (
    deployment: WalletMode,
) => Promise<Nullable<string>>

let provider: Nullable<DeviceSecretProvider> = null

/**
 * The secret lives in packages that depend on this one, so each realm's
 * bootstrap registers its reader here. Without one, no request carries it.
 */
export const setDeviceSecretProvider = (next: DeviceSecretProvider): void => {
    provider = next
}

export const readDeviceSecret = async (
    deployment: WalletMode,
): Promise<Nullable<string>> => (await provider?.(deployment)) ?? null
