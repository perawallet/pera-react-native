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

// Test implementation of the platform driver. The production stub throws at
// runtime, expecting the bundler to alias it to a concrete impl; tests need a
// third sibling of real-ish in-memory services that don't require MMKV,
// Keychain or native crypto.
//
// The vitest config aliases the package here, but the driver `vi.mock` in
// `mocks/platform.ts` shadows this file until a spec unmocks the driver.
import {
    DevicePlatforms,
    type AnalyticsService,
    type AppIntegrityService,
    type AgeGateService,
    type BiometricsService,
    type CrashReportingService,
    type DatabaseService,
    type DeviceInfoService,
    type KeyValueStorageService,
    type MigrationService,
    type PlatformExtensionFn,
    type PlatformServices,
    type PushNotificationService,
    type RemoteConfigService,
    type WalletProvisioningService,
    type CloudFileStorageService,
    type WatchService,
    type WidgetsService,
} from '@perawallet/wallet-extension-platform'
import { readAbsent } from '@perawallet/wallet-core-shared'
import {
    MemoryAppLifecycleService,
    MemoryKeyValueStorage,
    MemoryMonotonicClockService,
    MemorySecureItemService,
} from '@perawallet/wallet-extension-platform/test-utils'
import { testDatabaseService } from './sqlite-database'

const buildServices = (): PlatformServices => {
    const keyValueStorage: KeyValueStorageService = new MemoryKeyValueStorage()
    const database: DatabaseService = testDatabaseService

    const ageGate: AgeGateService = {
        async requestAgeRange(_minimumAge) {
            return { status: 'unknown', source: 'platform' }
        },
        async getDeviceCapability() {
            return 'manual'
        },
    }

    const biometrics: BiometricsService = {
        async confirmDeviceOwner() {
            return 'confirmed' as const
        },
        async getSupportedBiometricType() {
            return 'fingerprint'
        },
        async checkBiometricsAvailable() {
            return true
        },
        async getAvailability() {
            return 'available' as const
        },
        async getSecurityLevel() {
            return 'strong'
        },
        async checkEnrollmentBinding() {
            return 'valid' as const
        },
        async checkLegacyEnrollmentBinding() {
            return 'absent' as const
        },
        async clearEnrollmentBinding() {},
        async armBiometricBinding() {
            // Hash of the 32-zero-byte token below, so a test that actually
            // verifies the two must cohere.
            return {
                blob: 'test-blob',
                tokenHash:
                    '66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
            }
        },
        async unwrapBiometricToken() {
            return { success: true, token: new Uint8Array(32) } as const
        },
        beginBiometricUnwrap() {
            return {
                authenticated: Promise.resolve({ success: true } as const),
                async finish() {
                    return { success: true, token: new Uint8Array(32) } as const
                },
                async cancel() {},
            }
        },
    }

    const analytics: AnalyticsService = {
        initializeAnalytics() {},
        logEvent() {},
        setCollectionEnabled() {},
    }

    const crashReporting: CrashReportingService = {
        initializeCrashReporting() {},
        recordNonFatalError() {},
        logBreadcrumb() {},
    }

    const remoteConfig: RemoteConfigService = {
        async initializeRemoteConfig() {},
        getStringValue: (_key, fallback) => fallback ?? '',
        getBooleanValue: (_key, fallback) => fallback ?? false,
        getNumberValue: (_key, fallback) => fallback ?? 0,
        addActivationListener: () => () => {},
    }

    const pushNotification: PushNotificationService = {
        isSupported: () => true,
        async initializeNotifications() {
            return { unsubscribe: () => {} }
        },
        async getPushToken() {
            return undefined
        },
        addTokenRefreshListener() {
            return () => {}
        },
        addNotificationOpenListener() {
            return () => {}
        },
    }

    const deviceInfo: DeviceInfoService = {
        getAppName: () => 'Pera Wallet (Test)',
        getAppId: () => 'com.test.perawallet',
        getAppPackage: () => 'com.test.perawallet',
        getAppBuild: () => '1',
        getAppVersion: () => '0.0.0-test',
        getDeviceInstallationID: async () => 'test-device-id',
        getDeviceModel: () => 'TestDevice',
        getDevicePlatform: () => DevicePlatforms.web,
        getDeviceOSVersion: () => '0',
        getDeviceLocale: () => 'en-US',
        getDeviceLocales: () => ['en-US'],
        getDeviceCountry: () => 'US',
        getDeviceModelId: () => 'test-model-id',
        getUserAgent: () => 'Pera/test',
        // Non-store env so the startup attestation handshake is skipped in tests.
        getAppEnvironment: () => 'development',
        isStoreBuild: () => false,
    }

    const appIntegrity: AppIntegrityService = {
        isSupported: async () => false,
        attest: async () => ({
            attestation: 'test-attestation',
            keyId: 'test-key-id',
        }),
    }

    // Dormant defaults: push provisioning reports unavailable, so flow tests
    // exercise today's manual-instructions fallback.
    const walletProvisioning: WalletProvisioningService = {
        checkWalletAvailability: async () => false,
        getCardStatusBySuffix: async () => 'not found',
        addCardToAppleWallet: async () => {
            throw new Error('Wallet provisioning is unavailable in tests')
        },
        addCardToGoogleWallet: async () => {
            throw new Error('Wallet provisioning is unavailable in tests')
        },
    }

    // Dormant default: no drive is reachable, so a flow test sees the same
    // source list as a build without the OAuth clients until it says otherwise.
    const cloudFileStorage: CloudFileStorageService = {
        getAvailableStores: () => [],
        save: async () => 'cancelled',
        read: async () => ({ status: 'cancelled' }),
    }

    const watch: WatchService = {
        isSupported: () => true,
        pushState: async () => {},
        clearState: async () => {},
        syncQrCodes: async () => {},
        onAction: () => () => {},
        respond: async () => {},
    }

    const widgets: WidgetsService = {
        writeSnapshot: async () => {},
        clearSnapshot: async () => {},
        syncImages: async () => [],
        consumePendingScan: async () => false,
        onScanRequested: () => () => {},
    }

    const migration: MigrationService = {
        hasLegacyData: async () => false,
        getLegacyData: async () => {
            throw new Error(
                'migration.getLegacyData not implemented in test driver',
            )
        },
        isMigrationComplete: async () => true,
        markMigrationComplete: async () => {},
        clearMigrationComplete: async () => {},
        getMigrationPlans: async () => [],
        resetLegacyData: async () => {},
        wipeLegacyData: async () => {},
        wipeOrphanedLegacySecrets: async () => false,
        getOrphanedLegacySecrets: async () => readAbsent(),
        getCompletedStepVersions: async () => null,
        setCompletedStepVersions: async () => {},
    }

    return {
        analytics,
        ageGate,
        biometrics,
        crashReporting,
        pushNotification,
        remoteConfig,
        keyValueStorage,
        database,
        deviceInfo,
        appIntegrity,
        appLifecycle: new MemoryAppLifecycleService(),
        migration,
        walletProvisioning,
        cloudFileStorage,
        watch,
        widgets,
        monotonicClock: new MemoryMonotonicClockService(),
        secureItem: new MemorySecureItemService(),
    }
}

let cached: PlatformServices | null = null

const getServices = (): PlatformServices => {
    if (!cached) cached = buildServices()
    return cached
}

export const WithPlatformExtension: PlatformExtensionFn = _provider => {
    const services = getServices()
    return {
        ...services,
        initialize: async () => ({
            notifications: Promise.resolve({ unsubscribe: () => {} }),
        }),
    }
}

export const getPlatformServices = (): PlatformServices => getServices()

// Test helper: reset the cached services. Call from `afterEach` if a test
// mutates KV storage and you want a clean slate.
export const resetTestPlatform = (): void => {
    cached = null
}

export type {
    PlatformExtension,
    PlatformExtensionFn,
    PlatformServices,
} from '@perawallet/wallet-extension-platform'
