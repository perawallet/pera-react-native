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

import type { Optional } from '@perawallet/wallet-core-shared'
import type {
    PlatformExtensionFn,
    PlatformServices,
} from '@perawallet/wallet-extension-platform'
import { getPlatformServices as getTestServices } from '../../test-utils/platform-driver-test'
import { RNDatabaseService } from '../../../../../extensions/platform-react-native/src/services/database'
import { RNKeyValueStorageService } from '../../../../../extensions/platform-react-native/src/services/key-value-storage'
import { RNMigrationService } from '../../../../../extensions/platform-react-native/src/services/migration'
import { readBootRequest } from '../bootContract'

// The only platform services that write MMKV or SQLite run for real; the rest
// are the test services, so nothing else can reach a device API.
const build = (): PlatformServices => {
    const test = getTestServices()
    const keyValueStorage = new RNKeyValueStorageService()
    const { platform } = readBootRequest()
    return {
        ...test,
        keyValueStorage,
        database: new RNDatabaseService(),
        migration: new RNMigrationService(keyValueStorage),
        deviceInfo: {
            ...test.deviceInfo,
            getDevicePlatform: () =>
                platform as ReturnType<
                    PlatformServices['deviceInfo']['getDevicePlatform']
                >,
        },
    }
}

let cached: Optional<PlatformServices>

export const getPlatformServices = (): PlatformServices => (cached ??= build())

export const WithPlatformExtension: PlatformExtensionFn = _provider => ({
    ...getPlatformServices(),
    initialize: async () => ({
        notifications: Promise.resolve({ unsubscribe: () => {} }),
    }),
})

export type {
    PlatformExtension,
    PlatformExtensionFn,
    PlatformServices,
} from '@perawallet/wallet-extension-platform'
