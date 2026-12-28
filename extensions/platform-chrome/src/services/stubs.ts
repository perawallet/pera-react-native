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

import type {
    AgeGateDeviceCapability,
    AgeGateResult,
    AgeGateService,
    AppIntegrityAttestation,
    AppIntegrityService,
    BiometricArmResult,
    BiometricAvailability,
    BiometricEnrollmentBinding,
    BiometricSecurityLevel,
    BiometricType,
    BiometricsService,
    BiometricUnwrapResult,
    BiometricUnwrapSession,
    DeviceOwnerCheckResult,
    CloudFileReadResult,
    CloudFileSaveResult,
    CloudFileStorageService,
    CloudFileStore,
    LegacyMigrationData,
    LegacyMigrationSourcePlatform,
    LegacySecretInventory,
    LegacySecretRef,
    LegacyWipeScope,
    MigrationPlanSummary,
    MigrationService,
    MigrationStepVersions,
    SecureItemService,
    WalletProvisioningCardStatus,
    WalletProvisioningService,
    WalletProvisioningTokenizationStatus,
    WatchService,
    WidgetsService,
} from '@perawallet/wallet-extension-platform'
import {
    readAbsent,
    type DeleteAuthorization,
    type Nullable,
    type ReadResult,
} from '@perawallet/wallet-core-shared'

/**
 * Chrome has no OS-level biometric API, so this stub always reports
 * biometrics as unavailable. Separately, vault-chrome's WebAuthn passkey
 * vault-unlock (`vault/passkey.ts`) does real PRF work, but it implements a
 * different mechanism, not this interface.
 */
export class ChromeBiometricsService implements BiometricsService {
    async confirmDeviceOwner(): Promise<DeviceOwnerCheckResult> {
        return 'failed'
    }
    async getSupportedBiometricType(): Promise<BiometricType> {
        return null
    }
    async checkBiometricsAvailable(): Promise<boolean> {
        return false
    }
    async getAvailability(): Promise<BiometricAvailability> {
        return 'unknown'
    }
    async getSecurityLevel(): Promise<BiometricSecurityLevel> {
        return 'none'
    }
    async checkEnrollmentBinding(): Promise<BiometricEnrollmentBinding> {
        return 'unavailable'
    }
    async checkLegacyEnrollmentBinding(): Promise<BiometricEnrollmentBinding> {
        return 'unavailable'
    }
    async clearEnrollmentBinding(): Promise<void> {}
    async armBiometricBinding(): Promise<Nullable<BiometricArmResult>> {
        return null
    }
    async unwrapBiometricToken(): Promise<BiometricUnwrapResult> {
        return { success: false, reason: 'unavailable' }
    }
    beginBiometricUnwrap(): BiometricUnwrapSession {
        const unavailable = { success: false, reason: 'unavailable' } as const
        return {
            authenticated: Promise.resolve(unavailable),
            finish: async () => unavailable,
            cancel: async () => undefined,
        }
    }
}

export class ChromeAgeGateService implements AgeGateService {
    async requestAgeRange(_minimumAge: number): Promise<AgeGateResult> {
        return { status: 'unknown', source: 'self-declared' }
    }
    async getDeviceCapability(): Promise<AgeGateDeviceCapability> {
        return 'manual'
    }
}

export class ChromeAppIntegrityService implements AppIntegrityService {
    async isSupported(): Promise<boolean> {
        return false
    }
    async attest(_challenge: string): Promise<AppIntegrityAttestation> {
        throw new Error('App integrity attestation is unavailable on web')
    }
}

export class ChromeMigrationService implements MigrationService {
    async hasLegacyData(): Promise<boolean> {
        return false
    }
    async getLegacyData(): Promise<LegacyMigrationData> {
        throw new Error('No legacy data exists on web')
    }
    async isMigrationComplete(): Promise<boolean> {
        return true
    }
    async markMigrationComplete(
        _sourcePlatform: LegacyMigrationSourcePlatform,
    ): Promise<void> {}
    async clearMigrationComplete(): Promise<void> {}
    async getMigrationPlans(): Promise<MigrationPlanSummary[]> {
        return []
    }
    async resetLegacyData(): Promise<void> {}
    async wipeLegacyData(
        _authorization: DeleteAuthorization,
        _scope: LegacyWipeScope,
    ): Promise<void> {}
    async wipeOrphanedLegacySecrets(
        _authorization: DeleteAuthorization,
        _secrets: LegacySecretRef[],
    ): Promise<boolean> {
        return false
    }
    async getOrphanedLegacySecrets(): Promise<
        ReadResult<LegacySecretInventory>
    > {
        return readAbsent()
    }
    async getCompletedStepVersions(): Promise<Nullable<MigrationStepVersions>> {
        return null
    }
    async setCompletedStepVersions(
        _versions: MigrationStepVersions,
    ): Promise<void> {}
}

/**
 * OS-wallet push provisioning doesn't exist in a browser extension, so the
 * probes report permanently unavailable and the add flows reject.
 */
export class ChromeWalletProvisioningService implements WalletProvisioningService {
    async checkWalletAvailability(): Promise<boolean> {
        return false
    }
    async getCardStatusBySuffix(): Promise<WalletProvisioningCardStatus> {
        return 'not found'
    }
    async addCardToAppleWallet(): Promise<WalletProvisioningTokenizationStatus> {
        throw new Error('Wallet provisioning is unavailable on web')
    }
    async addCardToGoogleWallet(): Promise<WalletProvisioningTokenizationStatus> {
        throw new Error('Wallet provisioning is unavailable on web')
    }
}

/**
 * Neither cloud SDK ships in a browser extension, so no store is ever offered
 * and the transfers reject. The only place the extension can put a file is the
 * user's own download folder, which the app layer owns.
 */
export class ChromeCloudFileStorageService implements CloudFileStorageService {
    getAvailableStores(): CloudFileStore[] {
        return []
    }
    async save(): Promise<CloudFileSaveResult> {
        throw new Error('Cloud file storage is unavailable on web')
    }
    async read(): Promise<CloudFileReadResult> {
        throw new Error('Cloud file storage is unavailable on web')
    }
}

/** The device-bound vault is mobile-only; refusing keeps a web caller from treating "nothing stored" as fact. */
export class ChromeSecureItemService implements SecureItemService {
    async read(): Promise<Nullable<Uint8Array>> {
        throw new Error('Secure items are not supported on this platform')
    }
    async write(): Promise<void> {
        throw new Error('Secure items are not supported on this platform')
    }
    async remove(): Promise<void> {
        throw new Error('Secure items are not supported on this platform')
    }
}

// Browsers have no paired watch.
export class ChromeWatchService implements WatchService {
    isSupported(): boolean {
        return false
    }
    async pushState(): Promise<void> {}
    async clearState(): Promise<void> {}
    async syncQrCodes(): Promise<void> {}
    onAction(): () => void {
        return () => {}
    }
    async respond(): Promise<void> {}
}

// Browsers have no home-screen widgets.
export class ChromeWidgetsService implements WidgetsService {
    async writeSnapshot(_json: string): Promise<void> {}
    async clearSnapshot(): Promise<void> {}
    async syncImages(): Promise<string[]> {
        return []
    }
    async consumePendingScan(): Promise<boolean> {
        return false
    }
    onScanRequested(): () => void {
        return () => {}
    }
}
