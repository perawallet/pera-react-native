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

import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import {
    decodeFromBase64,
    decodeLongString,
    logger,
    toError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    type KeyValueStorageService,
    LEGACY_MIGRATION_SCHEMA_VERSION,
    type LegacyAccount,
    type LegacyHDKey,
    type LegacyHDWallet,
    type LegacyMigrationData,
    type LegacyMigrationSourcePlatform,
    type LegacyPasskey,
    type LegacyUndecodableAccount,
    type LegacyWalletConnectV1Session,
    type LegacyWalletConnectV2Session,
    MIGRATION_SENTINEL_KEY,
    MIGRATION_STEPS_KEY,
    type MigrationDevTools,
    type MigrationPlanSummary,
    type MigrationSentinelValue,
    type MigrationService,
    type MigrationStepVersions,
    type SimulateLegacyDatabaseArgs,
} from '@perawallet/wallet-extension-platform'

export class RNMigrationService implements MigrationService {
    constructor(private readonly keyValueStorage: KeyValueStorageService) {}

    async hasLegacyData(): Promise<boolean> {
        logger.info('[Migration] hasLegacyData() called')
        const module = getNativeModule()
        if (!module) {
            logger.warn(
                '[Migration] hasLegacyData() → false (native LegacyMigration module is not registered)',
            )
            return false
        }
        try {
            const present = await module.hasLegacyData()
            logger.info(
                '[Migration] hasLegacyData() resolved from the native module',
                { present },
            )
            return present
        } catch (err) {
            logger.error('[Migration] hasLegacyData() native call threw', {
                error: err,
            })
            throw err
        }
    }

    async getLegacyData(): Promise<LegacyMigrationData> {
        logger.info('[Migration] getLegacyData() called')
        const module = getNativeModule()
        if (!module) {
            logger.warn(
                '[Migration] getLegacyData() → empty payload (native LegacyMigration module is not registered)',
            )
            return emptyLegacyMigrationData()
        }
        let raw: RawLegacyMigrationData
        try {
            raw = (await module.getLegacyData()) as RawLegacyMigrationData
        } catch (err) {
            logger.error('[Migration] getLegacyData() native call threw', {
                error: err,
            })
            throw err
        }
        logger.info(
            '[Migration] getLegacyData() native payload received; decoding',
        )
        const decoded = decodeLegacyMigrationData(raw)
        logger.info(
            '[Migration] getLegacyData() decoded',
            summarizeLegacyData(decoded),
        )
        return decoded
    }

    async isMigrationComplete(): Promise<boolean> {
        const sentinel = this.readSentinel()
        const result = sentinel !== null
        logger.info('[Migration] isMigrationComplete() resolved', {
            isComplete: result,
            ...(sentinel
                ? {
                      completedAt: new Date(sentinel.completedAt).toISOString(),
                      sourcePlatform: sentinel.sourcePlatform,
                  }
                : {}),
        })
        return result
    }

    async markMigrationComplete(
        sourcePlatform: LegacyMigrationSourcePlatform,
    ): Promise<void> {
        const value: MigrationSentinelValue = {
            completedAt: Date.now(),
            sourcePlatform,
        }
        logger.info('[Migration] markMigrationComplete() writing sentinel', {
            sourcePlatform,
            completedAt: new Date(value.completedAt).toISOString(),
        })
        this.keyValueStorage.setItem(
            MIGRATION_SENTINEL_KEY,
            JSON.stringify(value),
        )
    }

    async clearMigrationComplete(): Promise<void> {
        logger.info('[Migration] clearMigrationComplete() removing sentinel')
        this.keyValueStorage.removeItem(MIGRATION_SENTINEL_KEY)
        this.keyValueStorage.removeItem(MIGRATION_STEPS_KEY)
    }

    async getMigrationPlans(): Promise<MigrationPlanSummary[]> {
        const module = getNativeModule()
        if (!module || typeof module.getMigrationPlans !== 'function') {
            return []
        }
        const raw = await module.getMigrationPlans()
        return raw as MigrationPlanSummary[]
    }

    readonly devTools: MigrationDevTools = {
        simulateLegacyDatabase: async (
            args: SimulateLegacyDatabaseArgs,
        ): Promise<void> => {
            const module = getNativeModule()
            if (
                !module ||
                typeof module.simulateLegacyDatabase !== 'function'
            ) {
                return
            }
            await module.simulateLegacyDatabase(args)
            this.keyValueStorage.removeItem(MIGRATION_SENTINEL_KEY)
        },
        simulatePreSixxAccounts: async (): Promise<void> => {
            const module = getNativeModule()
            if (
                !module ||
                typeof module.simulatePreSixxAccounts !== 'function'
            ) {
                return
            }
            await module.simulatePreSixxAccounts()
            this.keyValueStorage.removeItem(MIGRATION_SENTINEL_KEY)
        },
        simulateOrphanedLegacySecrets: async (): Promise<void> => {
            const module = getNativeModule()
            if (
                !module ||
                typeof module.simulateOrphanedLegacySecrets !== 'function'
            ) {
                return
            }
            await module.simulateOrphanedLegacySecrets()
        },
    }

    async resetLegacyData(): Promise<void> {
        const module = getNativeModule()
        if (!module || typeof module.resetLegacyData !== 'function') {
            return
        }
        await module.resetLegacyData()
        this.keyValueStorage.removeItem(MIGRATION_SENTINEL_KEY)
        this.keyValueStorage.removeItem(MIGRATION_STEPS_KEY)
    }

    async wipeLegacyData(): Promise<void> {
        const module = getNativeModule()
        if (!module || typeof module.wipeMigratedLegacyData !== 'function') {
            throw new Error(
                'Native LegacyMigration module cannot wipe migrated data',
            )
        }
        await module.wipeMigratedLegacyData()
    }

    async wipeOrphanedLegacySecrets(): Promise<boolean> {
        const module = getNativeModule()
        // Android removes an app's Keystore keys on uninstall, so only iOS
        // implements this.
        if (!module || typeof module.wipeOrphanedLegacySecrets !== 'function') {
            return false
        }
        return module.wipeOrphanedLegacySecrets()
    }

    async getCompletedStepVersions(): Promise<Nullable<MigrationStepVersions>> {
        const raw = this.keyValueStorage.getItem(MIGRATION_STEPS_KEY)
        if (!raw) return null
        try {
            const parsed = JSON.parse(raw) as unknown
            if (
                typeof parsed !== 'object' ||
                parsed === null ||
                Array.isArray(parsed)
            ) {
                logger.warn(
                    '[Migration] getCompletedStepVersions() ignored malformed record',
                    { raw },
                )
                return null
            }
            return parsed as MigrationStepVersions
        } catch {
            logger.warn(
                '[Migration] getCompletedStepVersions() ignored non-JSON record',
                { raw },
            )
            return null
        }
    }

    async setCompletedStepVersions(
        versions: MigrationStepVersions,
    ): Promise<void> {
        this.keyValueStorage.setItem(
            MIGRATION_STEPS_KEY,
            JSON.stringify(versions),
        )
    }

    private readSentinel(): Nullable<MigrationSentinelValue> {
        const raw = this.keyValueStorage.getItem(MIGRATION_SENTINEL_KEY)
        if (!raw) return null
        try {
            const parsed = JSON.parse(raw) as MigrationSentinelValue
            if (
                parsed.sourcePlatform !== 'android' &&
                parsed.sourcePlatform !== 'ios'
            ) {
                logger.warn(
                    '[Migration] readSentinel() ignored malformed sentinel value',
                    { raw },
                )
                return null
            }
            return parsed
        } catch {
            logger.warn(
                '[Migration] readSentinel() ignored non-JSON sentinel value',
                { raw },
            )
            return null
        }
    }
}

// Log summary — must never include secrets (keys, PIN, entropy, contact images).
const summarizeLegacyData = (
    data: LegacyMigrationData,
): Record<string, unknown> => ({
    schemaVersion: data.schemaVersion,
    sourcePlatform: data.sourcePlatform,
    accounts: data.accounts.length,
    accountsWithSecretKey: data.accounts.filter(a => a.secretKey !== null)
        .length,
    accountsWithHDWallet: data.accounts.filter(a => a.hdSeedId !== null).length,
    accountsWithLedger: data.accounts.filter(a => a.ledger !== null).length,
    accountsWithJoint: data.accounts.filter(a => a.joint !== null).length,
    hdWallets: data.hdSeeds.length,
    contacts: data.contacts.length,
    notificationFilters: data.notificationFilters.length,
    walletConnectV1: data.walletConnectV1.length,
    walletConnectV2: data.walletConnectV2.length,
    passkeys: data.passkeys.length,
    hasPin: data.auth.pin !== null,
    hasWalletConnectHistoryBlob: data.walletConnectHistoryBlob != null,
})

interface NativeLegacyMigrationModule {
    hasLegacyData(): Promise<boolean>

    getLegacyData(): Promise<unknown>

    getMigrationPlans?(): Promise<unknown>

    simulateLegacyDatabase?(args: SimulateLegacyDatabaseArgs): Promise<void>

    simulatePreSixxAccounts?(): Promise<void>

    resetLegacyData?(): Promise<void>

    wipeMigratedLegacyData?(): Promise<void>

    wipeOrphanedLegacySecrets?(): Promise<boolean>

    simulateOrphanedLegacySecrets?(): Promise<void>
}

const getNativeModule = (): Nullable<NativeLegacyMigrationModule> =>
    requireOptionalNativeModule<NativeLegacyMigrationModule>('LegacyMigration')

const decodeBase64 = (value: unknown): Nullable<Uint8Array> => {
    if (value == null) return null
    if (typeof value !== 'string') return null
    return decodeFromBase64(value)
}

const errorMessage = (err: unknown): string => toError(err).message

const decodePerEntry = <Raw, Decoded>(
    entries: Raw[],
    decode: (entry: Raw) => Decoded,
    onError: (entry: Raw, err: unknown) => void,
): Decoded[] => {
    const decoded: Decoded[] = []
    for (const entry of entries) {
        try {
            decoded.push(decode(entry))
        } catch (err) {
            onError(entry, err)
        }
    }
    return decoded
}

const decodeAuthPin = (pin: Base64): Nullable<Uint8Array> => {
    try {
        return decodeBase64(pin)
    } catch (err) {
        logger.warn(
            '[Migration] decodeBase64 failed for auth.pin; treating as no PIN',
            { error: errorMessage(err) },
        )
        return null
    }
}

type Base64 = Nullable<string>
type LongString = Nullable<string>

interface RawLegacyMigrationData {
    schemaVersion: number
    sourcePlatform: LegacyMigrationSourcePlatform
    preferences: RawLegacyPreferences
    auth: { pin: Base64 }
    accounts: RawLegacyAccount[]
    hdWallets: RawLegacyHDWallet[]
    contacts: LegacyMigrationData['contacts']
    notificationFilters: string[]
    walletConnectV1: RawLegacyWalletConnectV1Session[]
    walletConnectV2: RawLegacyWalletConnectV2Session[]
    walletConnectHistoryBlob?: Nullable<string>
    passkeys: RawLegacyPasskey[]
    deviceIdentifiers: RawLegacyDeviceIdentifiers
    tooltipPreferences?: Partial<LegacyMigrationData['tooltipPreferences']>
    dismissedBanners?: LegacyMigrationData['dismissedBanners']
}

type RawLegacyPreferences = Omit<
    LegacyMigrationData['preferences'],
    | 'lockPenaltyRemainingMs'
    | 'appAtBackgroundMs'
    | 'notificationRefreshTimestampMs'
> & {
    lockPenaltyRemainingMs: LongString
    appAtBackgroundMs: LongString
    notificationRefreshTimestampMs: LongString
}

interface RawLegacyAccount extends Omit<
    LegacyAccount,
    'secretKey' | 'authAddress' | 'hdSeedId'
> {
    secretKey: Base64
    authAddress?: Nullable<string>
    hdWalletId: Nullable<string>
}

interface RawLegacyHDWallet extends Omit<LegacyHDWallet, 'entropy' | 'keys'> {
    entropy: Base64
    keys: RawLegacyHDKey[]
}

interface RawLegacyHDKey extends Omit<LegacyHDKey, 'privateKey'> {
    privateKey: Base64
}

interface RawLegacyWalletConnectV1Session extends Omit<
    LegacyWalletConnectV1Session,
    | 'dateTimestampMs'
    | 'clientId'
    | 'peerId'
    | 'handshakeId'
    | 'currentKey'
    | 'approvedAccounts'
    | 'chainId'
> {
    // iOS emits null when the legacy session has no stored date.
    dateTimestampMs: LongString | number | null
    clientId?: Nullable<string>
    peerId?: Nullable<string>
    handshakeId?: LongString | number | null
    currentKey?: Nullable<string>
    approvedAccounts?: Nullable<string[]>
    chainId?: Nullable<number>
}

interface RawLegacyWalletConnectV2Session extends Omit<
    LegacyWalletConnectV2Session,
    'dateTimestampMs'
> {
    dateTimestampMs: LongString | number
}

interface RawLegacyPasskey extends Omit<LegacyPasskey, 'lastUsedAtMs'> {
    lastUsedAtMs: LongString | number | null
}

interface RawLegacyDeviceIdentifiers extends Omit<
    LegacyMigrationData['deviceIdentifiers'],
    'lastSeenNotificationId' | 'legacyFallbackDeviceId'
> {
    lastSeenNotificationId: LongString
    legacyFallbackDeviceId?: Nullable<string>
}

const decodeLegacyMigrationData = (
    raw: RawLegacyMigrationData,
): LegacyMigrationData => {
    if (raw.schemaVersion !== LEGACY_MIGRATION_SCHEMA_VERSION) {
        throw new Error(
            `Unsupported legacy migration schema version: ${raw.schemaVersion} (expected ${LEGACY_MIGRATION_SCHEMA_VERSION})`,
        )
    }
    const { accounts, undecodableAccounts } = decodeAccounts(raw.accounts)
    return {
        schemaVersion: raw.schemaVersion,
        sourcePlatform: raw.sourcePlatform,
        preferences: {
            ...raw.preferences,
            lockPenaltyRemainingMs: decodeLongString(
                raw.preferences.lockPenaltyRemainingMs,
                'lockPenaltyRemainingMs',
            ),
            appAtBackgroundMs: decodeLongString(
                raw.preferences.appAtBackgroundMs,
                'appAtBackgroundMs',
            ),
            notificationRefreshTimestampMs: decodeLongString(
                raw.preferences.notificationRefreshTimestampMs,
                'notificationRefreshTimestampMs',
            ),
        },
        auth: { pin: decodeAuthPin(raw.auth.pin) },
        accounts,
        undecodableAccounts,
        hdSeeds: decodeHDWallets(raw.hdWallets),
        contacts: raw.contacts,
        notificationFilters: raw.notificationFilters,
        walletConnectV1: raw.walletConnectV1.map(decodeWalletConnectV1Session),
        walletConnectV2: raw.walletConnectV2.map(decodeWalletConnectV2Session),
        walletConnectHistoryBlob: raw.walletConnectHistoryBlob,
        passkeys: raw.passkeys.map(decodePasskey),
        deviceIdentifiers: {
            ...raw.deviceIdentifiers,
            lastSeenNotificationId: decodeLongString(
                raw.deviceIdentifiers.lastSeenNotificationId,
                'lastSeenNotificationId',
            ),
            legacyFallbackDeviceId:
                raw.deviceIdentifiers.legacyFallbackDeviceId ?? null,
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
            ...raw.tooltipPreferences,
        },
        dismissedBanners: {
            bannerIds: raw.dismissedBanners?.bannerIds ?? [],
        },
    }
}

const decodeAccount = ({
    hdWalletId,
    ...raw
}: RawLegacyAccount): LegacyAccount => ({
    ...raw,
    hdSeedId: hdWalletId,
    secretKey: decodeBase64(raw.secretKey),
    authAddress: raw.authAddress ?? null,
})

const decodeAccounts = (
    raw: RawLegacyAccount[],
): {
    accounts: LegacyAccount[]
    undecodableAccounts: LegacyUndecodableAccount[]
} => {
    const undecodableAccounts: LegacyUndecodableAccount[] = []
    const accounts = decodePerEntry(raw, decodeAccount, (entry, err) => {
        const error = errorMessage(err)
        logger.warn(
            '[Migration] decodeAccount failed; recording account as undecodable',
            { address: entry.address, error },
        )
        undecodableAccounts.push({
            address: entry.address,
            name: entry.name,
            error,
        })
    })
    return { accounts, undecodableAccounts }
}

const decodeHDWallet = (raw: RawLegacyHDWallet): LegacyHDWallet => ({
    ...raw,
    entropy: decodeBase64(raw.entropy),
    keys: raw.keys.map(decodeHDKey),
})

const decodeHDWallets = (raw: RawLegacyHDWallet[]): LegacyHDWallet[] =>
    decodePerEntry(raw, decodeHDWallet, (entry, err) => {
        logger.warn(
            '[Migration] decodeHDWallet failed; dropping wallet (its accounts will fail migration)',
            { walletId: entry.walletId, error: errorMessage(err) },
        )
    })

const decodeHDKey = (raw: RawLegacyHDKey): LegacyHDKey => ({
    ...raw,
    privateKey: decodeBase64(raw.privateKey),
})

const decodeWalletConnectV1Session = (
    raw: RawLegacyWalletConnectV1Session,
): LegacyWalletConnectV1Session => ({
    ...raw,
    dateTimestampMs:
        decodeLongString(raw.dateTimestampMs, 'dateTimestampMs') ?? 0,
    clientId: raw.clientId ?? null,
    peerId: raw.peerId ?? null,
    handshakeId: decodeLongString(raw.handshakeId, 'handshakeId'),
    currentKey: raw.currentKey ?? null,
    approvedAccounts: raw.approvedAccounts ?? null,
    chainId: raw.chainId ?? null,
})

const decodeWalletConnectV2Session = (
    raw: RawLegacyWalletConnectV2Session,
): LegacyWalletConnectV2Session => ({
    ...raw,
    dateTimestampMs:
        decodeLongString(raw.dateTimestampMs, 'dateTimestampMs') ?? 0,
})

const decodePasskey = (raw: RawLegacyPasskey): LegacyPasskey => ({
    ...raw,
    lastUsedAtMs: decodeLongString(raw.lastUsedAtMs, 'lastUsedAtMs'),
})

const emptyLegacyMigrationData = (): LegacyMigrationData => ({
    schemaVersion: LEGACY_MIGRATION_SCHEMA_VERSION,
    sourcePlatform: Platform.OS === 'ios' ? 'ios' : 'android',
    preferences: {
        theme: null,
        currency: null,
        termsAcceptedVersion: null,
        biometricEnabled: null,
        rekeySupport: null,
        privacyMode: null,
        arc59ExpressSendWarningEnabled: null,
        applicationOpenCount: null,
        lockAttemptCount: null,
        lockPenaltyRemainingMs: null,
        appAtBackgroundMs: null,
        notificationRefreshTimestampMs: null,
        copyAddressCount: null,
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
    auth: { pin: null },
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
    dismissedBanners: { bannerIds: [] },
})
