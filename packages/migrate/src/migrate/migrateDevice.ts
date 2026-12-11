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
import {
    deviceIdForDeployment,
    deviceIdOriginFor,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import { useSettingsStore } from '@perawallet/wallet-core-settings'

import type { LegacyDeviceIdentifiers } from '@perawallet/wallet-extension-platform'

/** Returns how many Pera 6 values it wrote. */
export const migrateDeviceIdentifiers = (
    identifiers: LegacyDeviceIdentifiers,
): number => {
    const device = useDeviceStore.getState()
    let written = 0

    // Idempotent by necessity: a step-version bump replays it for users who
    // already migrated.
    //
    // Keying "leave the live id alone" on id INEQUALITY would be wrong, because
    // a different non-null id has two causes: the migrated id was written and
    // then replaced by registration's 404 recreate-fallback (retrying is
    // pointless), or registration minted an id before this step ever ran (the
    // migrated id was never tried). The second is routine — `pera_7_migration`
    // defaults off, so users outside a staged rollout register first — and
    // treating it like the first would permanently discard a live migrated id
    // along with its device-keyed server state.
    //
    // The origin flag distinguishes them: skip only when we know the migrated
    // id was already replaced. Otherwise write it and let the next PUT resolve
    // or 404 into recreate, which reports the loss via telemetry.
    const applyMigratedDeviceId = (
        deployment: WalletMode,
        migratedId: string,
    ): void => {
        const currentId = deviceIdForDeployment(device, deployment)
        const origin = deviceIdOriginFor(device, deployment)
        if (currentId != null && currentId !== migratedId) {
            if (origin === 'recreated') {
                return
            }
            if (origin === 'migrated') {
                device.setDeviceIdOrigin(deployment, 'recreated')
                return
            }
        }
        device.setDeviceID(deployment, migratedId)
        device.setDeviceIdOrigin(deployment, 'migrated')
        written++
    }

    const mainnetDeviceId =
        identifiers.mainnetDeviceId ?? identifiers.legacyFallbackDeviceId
    if (mainnetDeviceId) {
        applyMigratedDeviceId('live', mainnetDeviceId)
    }
    // legacyFallbackDeviceId deliberately does NOT fall back to testnet.
    // Device ids are primary keys of a per-network backend deployment
    // (mainnet and testnet APIs have separate databases), and Pera 6's own
    // DeviceIdMigrationUseCase promoted the single legacy id to exactly one
    // network's record. Reusing the mainnet-registered id as the testnet id
    // would PUT an id the testnet backend never minted: at best a guaranteed
    // 404 → recreate (a false "migrated id replaced" signal), at worst a
    // collision with an unrelated device's testnet record.
    if (identifiers.testnetDeviceId) {
        applyMigratedDeviceId('developer', identifiers.testnetDeviceId)
    }

    const settings = useSettingsStore.getState()
    if (identifiers.notificationUserId) {
        settings.setPreference(
            'legacy.device.notificationUserId',
            identifiers.notificationUserId,
        )
        written++
    }
    if (identifiers.lastSeenNotificationId !== null) {
        settings.setPreference(
            'legacy.device.lastSeenNotificationId',
            identifiers.lastSeenNotificationId,
        )
        written++
    }
    return written
}
