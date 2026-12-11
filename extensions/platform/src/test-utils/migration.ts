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

import { readAbsent } from '@perawallet/wallet-core-shared'
import {
    LEGACY_MIGRATION_SCHEMA_VERSION,
    type LegacyMigrationData,
    type LegacyMigrationSourcePlatform,
    type MigrationSentinelValue,
    type MigrationService,
    type MigrationStepVersions,
} from '../migration'

export const createEmptyLegacyMigrationData = (
    sourcePlatform: LegacyMigrationSourcePlatform = 'android',
): LegacyMigrationData => ({
    schemaVersion: LEGACY_MIGRATION_SCHEMA_VERSION,
    sourcePlatform,
    preferences: {
        theme: null,
        currency: null,
        biometricEnabled: null,
        rekeySupport: null,
        privacyMode: null,
        arc59ExpressSendWarningEnabled: null,
        applicationOpenCount: null,
        lockAttemptCount: null,
        lockPenaltyRemainingMs: null,
        appAtBackgroundMs: null,
        notificationRefreshTimestampMs: null,
        assetFilterZeroBalance: null,
        assetFilterDisplayNFT: null,
        assetFilterDisplayOptedInNFT: null,
        collectibleFilterNotOwned: null,
        nftFilterDisplayWatchAccountNFTs: null,
        nftListingViewType: null,
        accountSortPreference: null,
        assetSortPreference: null,
        collectibleSortPreference: null,
        swapLastUsedAddress: null,
        swapUseLocalCurrency: null,
        swapSlippageTolerance: null,
        swapTermsAccepted: null,
        rawFlags: {},
    },
    auth: { pin: readAbsent() },
    reads: null,
    accounts: [],
    undecodableAccounts: [],
    hdSeeds: [],
    contacts: [],
    notificationFilters: [],
    walletConnectV1: [],
    walletConnectV2: [],
    passkeys: [],
    deviceIdentifiers: {
        notificationUserId: null,
        mainnetDeviceId: null,
        testnetDeviceId: null,
        lastSeenNotificationId: null,
        legacyFallbackDeviceId: null,
    },
    dismissedBanners: {
        bannerIds: [],
    },
    tooltipPreferences: {
        qrTooltipSeen: null,
        copyAddressTooltipSeen: null,
        copyAddressPromoSeen: null,
        transactionTutorialSeen: null,
        privacyModeTooltipSeen: null,
        jointAccountDisclaimerSeen: null,
        walletConnectWarningSeen: null,
        swapIntroSeen: null,
        giftCardsIntroSeen: null,
        ledgerPairingWarningSeen: null,
        transactionInfoDismissed: null,
        filterTutorialSeen: null,
        backupIntroSeen: null,
    },
})

export class StubMigrationService implements MigrationService {
    private data: LegacyMigrationData
    private hasData: boolean
    private hasOrphanedSecrets: boolean
    private sentinel: MigrationSentinelValue | null = null
    private stepVersions: MigrationStepVersions | null = null

    constructor(
        options: {
            data?: LegacyMigrationData
            hasData?: boolean
            hasOrphanedSecrets?: boolean
        } = {},
    ) {
        this.data = options.data ?? createEmptyLegacyMigrationData()
        this.hasData = options.hasData ?? false
        this.hasOrphanedSecrets = options.hasOrphanedSecrets ?? false
    }

    async hasLegacyData(): Promise<boolean> {
        return this.hasData
    }

    async getLegacyData(): Promise<LegacyMigrationData> {
        return this.data
    }

    async isMigrationComplete(): Promise<boolean> {
        return this.sentinel !== null
    }

    async markMigrationComplete(
        sourcePlatform: LegacyMigrationSourcePlatform,
    ): Promise<void> {
        this.sentinel = { completedAt: Date.now(), sourcePlatform }
    }

    async clearMigrationComplete(): Promise<void> {
        this.sentinel = null
        this.stepVersions = null
    }

    async getMigrationPlans() {
        return []
    }

    async resetLegacyData() {
        this.hasData = false
        this.sentinel = null
        this.stepVersions = null
    }

    async wipeLegacyData() {
        this.hasData = false
    }

    async wipeOrphanedLegacySecrets(): Promise<boolean> {
        if (this.hasData || !this.hasOrphanedSecrets) return false
        this.hasOrphanedSecrets = false
        return true
    }

    async getCompletedStepVersions(): Promise<MigrationStepVersions | null> {
        return this.stepVersions
    }

    async setCompletedStepVersions(
        versions: MigrationStepVersions,
    ): Promise<void> {
        this.stepVersions = versions
    }

    get migrationSentinel(): MigrationSentinelValue | null {
        return this.sentinel
    }

    get migrationStepVersions(): MigrationStepVersions | null {
        return this.stepVersions
    }
}

export const createStubMigrationService = (
    options?: ConstructorParameters<typeof StubMigrationService>[0],
): StubMigrationService => new StubMigrationService(options)
