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
    isFailed,
    isRead,
    logger,
    parseBridgedRead,
    readAbsent,
    toError,
    type DeleteAuthorization,
    type Nullable,
    type Optional,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import {
    describeLegacyCountRead,
    type KeyValueStorageService,
    LEGACY_ACCOUNT_TYPES,
    LEGACY_MIGRATION_SCHEMA_VERSION,
    LegacyStoreReadError,
    LegacyWipeOutOfScopeError,
    type LegacyAccount,
    type LegacyAccountType,
    type LegacyAndroidReadReport,
    type LegacyDatabaseRead,
    type LegacyHDKey,
    type LegacyHDWallet,
    type LegacyAccountKeyCopy,
    type LegacyHDWalletCopy,
    type LegacyMigrationData,
    type LegacyReadReport,
    type LegacySecretInventory,
    type LegacySecretRef,
    type LegacySkippedAccountRows,
    type LegacySkippedRows,
    type LegacyStoreCandidate,
    type LegacyStoreLocation,
    type LegacyMigrationSourcePlatform,
    type LegacyPasskey,
    type LegacyUndecodableAccount,
    type LegacyWalletConnectV1Session,
    type LegacyWalletConnectV2Session,
    type LegacyWipeScope,
    MIGRATION_SENTINEL_KEY,
    MIGRATION_STEPS_KEY,
    type MigrationDevTools,
    type MigrationPlanSummary,
    type MigrationSentinelValue,
    type MigrationService,
    type MigrationStepVersions,
    type SimulateLegacyDatabaseArgs,
    type SimulatePreSixxAccountsArgs,
} from '@perawallet/wallet-extension-platform'

export class RNMigrationService implements MigrationService {
    constructor(private readonly keyValueStorage: KeyValueStorageService) {}

    async hasLegacyData(): Promise<boolean> {
        logger.debug('[Migration] hasLegacyData() called')
        const module = getNativeModule()
        if (!module) {
            logger.debug(
                '[Migration] hasLegacyData() → false (native LegacyMigration module is not registered)',
            )
            return false
        }
        try {
            const present = await module.hasLegacyData()
            logger.debug(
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
        logger.debug('[Migration] getLegacyData() called')
        const module = getNativeModule()
        if (!module) {
            logger.debug(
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
        logger.debug(
            '[Migration] getLegacyData() native payload received; decoding',
        )
        const decoded = decodeLegacyMigrationData(raw)
        logger.debug(
            '[Migration] getLegacyData() decoded',
            summarizeLegacyData(decoded),
        )
        return decoded
    }

    async isMigrationComplete(): Promise<boolean> {
        const sentinel = this.readSentinel()
        const result = sentinel !== null
        logger.debug('[Migration] isMigrationComplete() resolved', {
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
        logger.debug('[Migration] markMigrationComplete() writing sentinel', {
            sourcePlatform,
            completedAt: new Date(value.completedAt).toISOString(),
        })
        this.keyValueStorage.setItem(
            MIGRATION_SENTINEL_KEY,
            JSON.stringify(value),
        )
    }

    async clearMigrationComplete(): Promise<void> {
        logger.debug('[Migration] clearMigrationComplete() removing sentinel')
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
        simulatePreSixxAccounts: async (
            args: SimulatePreSixxAccountsArgs,
        ): Promise<void> => {
            const module = getNativeModule()
            if (
                !module ||
                typeof module.simulatePreSixxAccounts !== 'function'
            ) {
                return
            }
            await module.simulatePreSixxAccounts(args)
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

    async wipeLegacyData(
        authorization: DeleteAuthorization,
        scope: LegacyWipeScope,
    ): Promise<void> {
        const module = getNativeModule()
        if (!module || typeof module.wipeMigratedLegacyData !== 'function') {
            throw new Error(
                'Native LegacyMigration module cannot wipe migrated data',
            )
        }
        try {
            await module.wipeMigratedLegacyData(
                authorization.proved,
                scope.secrets,
                scope.storeLocations,
            )
        } catch (err) {
            if (errorMessage(err).includes(OUT_OF_SCOPE_MARKER)) {
                throw new LegacyWipeOutOfScopeError()
            }
            throw err
        }
    }

    async wipeOrphanedLegacySecrets(
        authorization: DeleteAuthorization,
        secrets: LegacySecretRef[],
    ): Promise<boolean> {
        const module = getNativeModule()
        // Android removes an app's Keystore keys on uninstall, so only iOS
        // implements this.
        if (!module || typeof module.wipeOrphanedLegacySecrets !== 'function') {
            return false
        }
        return module.wipeOrphanedLegacySecrets(authorization.proved, secrets)
    }

    async getOrphanedLegacySecrets(): Promise<
        ReadResult<LegacySecretInventory>
    > {
        const module = getNativeModule()
        if (!module || typeof module.getOrphanedLegacySecrets !== 'function') {
            return readAbsent()
        }
        return parseBridgedRead(
            await module.getOrphanedLegacySecrets(),
            decodeSecretInventory,
        )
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
                logger.debug(
                    '[Migration] getCompletedStepVersions() ignored malformed record',
                    { raw },
                )
                return null
            }
            return parsed as MigrationStepVersions
        } catch {
            // allow-swallow: an unparseable step-versions record reads as none, so the caller falls back to the legacy sentinel or runs every step
            logger.debug(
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
                logger.debug(
                    '[Migration] readSentinel() ignored malformed sentinel value',
                    { raw },
                )
                return null
            }
            return parsed
        } catch {
            // allow-swallow: an unreadable sentinel reads as not done, so the import runs again
            logger.debug(
                '[Migration] readSentinel() ignored non-JSON sentinel value',
                { raw },
            )
            return null
        }
    }
}

const countKeyReads = (
    reads: ReadResult<Uint8Array>[],
): Record<string, number> => {
    const counts: Record<string, number> = {}
    for (const read of reads) {
        const label = isFailed(read) ? `failed:${read.reason}` : read.status
        counts[label] = (counts[label] ?? 0) + 1
    }
    return counts
}

const summarizeReads = (reads: LegacyReadReport): Record<string, unknown> => ({
    selectedStore: reads.selectedStore,
    storeCandidates: reads.storeCandidates.map(
        candidate =>
            `${candidate.location}: ${describeLegacyCountRead(candidate.accountCount)}`,
    ),
    accounts: describeLegacyCountRead(reads.accounts),
    contacts: describeLegacyCountRead(reads.contacts),
    passkeys: describeLegacyCountRead(reads.passkeys),
    walletConnectV1: describeLegacyCountRead(reads.walletConnectV1),
    walletConnectHistory: describeLegacyCountRead(reads.walletConnectHistory),
    skippedRows: reads.skippedRows,
    accountTypes: reads.accountTypes,
    android:
        reads.android === null
            ? null
            : {
                  databases: describeAndroidDatabases(reads.android),
                  preSixxAccounts: describeLegacyCountRead(
                      reads.android.preSixxAccounts,
                  ),
                  notificationFilters: describeLegacyCountRead(
                      reads.android.notificationFilters,
                  ),
                  skippedAccountRows: reads.android.skippedAccountRows,
              },
})

// Log summary — must never include secrets (keys, PIN, entropy, contact images).
const summarizeLegacyData = (
    data: LegacyMigrationData,
): Record<string, unknown> => ({
    schemaVersion: data.schemaVersion,
    sourcePlatform: data.sourcePlatform,
    accounts: data.accounts.length,
    accountsWithSecretKey: data.accounts.filter(a => isRead(a.secretKey))
        .length,
    secretKeyReads: countKeyReads(data.accounts.map(a => a.secretKey)),
    hdEntropyReads: countKeyReads(data.hdSeeds.map(w => w.entropy)),
    hdPrivateKeyReads: countKeyReads(
        data.hdSeeds.flatMap(w => w.keys.map(k => k.privateKey)),
    ),
    accountsWithHDWallet: data.accounts.filter(a => a.hdSeedId !== null).length,
    accountsWithLedger: data.accounts.filter(a => a.ledger !== null).length,
    accountsWithJoint: data.accounts.filter(a => a.joint !== null).length,
    hdWallets: data.hdSeeds.length,
    contacts: data.contacts.length,
    notificationFilters: data.notificationFilters.length,
    walletConnectV1: data.walletConnectV1.length,
    walletConnectV2: data.walletConnectV2.length,
    passkeys: data.passkeys.length,
    hasPin: isRead(data.auth.pin),
    pinRead: data.auth.pin.status,
    hasWalletConnectHistoryBlob: data.walletConnectHistoryBlob != null,
    reads: data.reads === null ? null : summarizeReads(data.reads),
})

interface NativeLegacyMigrationModule {
    hasLegacyData(): Promise<boolean>

    getLegacyData(): Promise<unknown>

    getMigrationPlans?(): Promise<unknown>

    simulateLegacyDatabase?(args: SimulateLegacyDatabaseArgs): Promise<void>

    simulatePreSixxAccounts?(args: SimulatePreSixxAccountsArgs): Promise<void>

    resetLegacyData?(): Promise<void>

    wipeMigratedLegacyData?(
        proved: number,
        secrets: LegacySecretRef[],
        storeLocations: LegacyStoreLocation[],
    ): Promise<void>

    wipeOrphanedLegacySecrets?(
        proved: number,
        secrets: LegacySecretRef[],
    ): Promise<boolean>

    getOrphanedLegacySecrets?(): Promise<unknown>

    simulateOrphanedLegacySecrets?(): Promise<void>
}

// Both native wipes put this in the error that refuses a secret outside the scope they were given.
const OUT_OF_SCOPE_MARKER = 'unproven secret'

const getNativeModule = (): Nullable<NativeLegacyMigrationModule> =>
    requireOptionalNativeModule<NativeLegacyMigrationModule>('LegacyMigration')

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const parseSecretBytes = (value: unknown): Uint8Array => {
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error('A bridged secret is a non-empty base64 string')
    }
    return decodeFromBase64(value)
}

// Both platforms report a status for every secret; a bare value is not that shape, so it is a failed read.
const decodeBridgedSecret = (raw: unknown): ReadResult<Uint8Array> =>
    parseBridgedRead(raw, parseSecretBytes)

const decodeOrphanedHdKey = (
    raw: unknown,
): LegacyHDWalletCopy['keys'][number] => {
    if (!isRecord(raw) || typeof raw.address !== 'string') {
        throw new TypeError('A bridged orphan HD key names its address')
    }
    return {
        address: raw.address,
        privateKey: decodeBridgedSecret(raw.privateKey),
    }
}

const decodeOrphanedHdWallet = (raw: unknown): LegacyHDWalletCopy => {
    if (
        !isRecord(raw) ||
        typeof raw.walletId !== 'string' ||
        !Array.isArray(raw.keys)
    ) {
        throw new TypeError('A bridged orphan HD wallet names its id and keys')
    }
    return {
        walletId: raw.walletId,
        entropy: decodeBridgedSecret(raw.entropy),
        keys: raw.keys.map(decodeOrphanedHdKey),
    }
}

const decodeOrphanedAccountKey = (raw: unknown): LegacyAccountKeyCopy => {
    if (!isRecord(raw) || typeof raw.address !== 'string') {
        throw new TypeError('A bridged orphan key names its address')
    }
    return {
        address: raw.address,
        secretKey: decodeBridgedSecret(raw.secretKey),
    }
}

const decodeSecretInventory = (raw: unknown): LegacySecretInventory => {
    if (
        !isRecord(raw) ||
        !Array.isArray(raw.accountKeys) ||
        !Array.isArray(raw.hdWallets)
    ) {
        throw new TypeError('A bridged secret inventory lists its secrets')
    }
    return {
        accountKeys: raw.accountKeys.map(decodeOrphanedAccountKey),
        hdWallets: raw.hdWallets.map(decodeOrphanedHdWallet),
    }
}

const decodeAccountType = (raw: unknown): LegacyAccountType =>
    LEGACY_ACCOUNT_TYPES.find(type => type === raw) ?? 'unknown'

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
            // allow-swallow: `onError` records each undecodable entry and the rest still decode
            onError(entry, err)
        }
    }
    return decoded
}

type LongString = Nullable<string>

interface RawLegacyMigrationData {
    schemaVersion: number
    sourcePlatform: LegacyMigrationSourcePlatform
    preferences: RawLegacyPreferences
    auth: { pin: unknown }
    reads?: unknown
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
    'secretKey' | 'authAddress' | 'hdSeedId' | 'type'
> {
    type?: unknown
    secretKey: unknown
    authAddress?: Nullable<string>
    hdWalletId: Nullable<string>
}

interface RawLegacyHDWallet extends Omit<LegacyHDWallet, 'entropy' | 'keys'> {
    entropy: unknown
    keys: RawLegacyHDKey[]
}

interface RawLegacyHDKey extends Omit<LegacyHDKey, 'privateKey'> {
    privateKey: unknown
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
    const reads = decodeReadsOrReject(raw)
    const { accounts, undecodableAccounts, accountTypes } = decodeAccounts(
        raw.accounts,
    )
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
        auth: { pin: decodeBridgedSecret(raw.auth.pin) },
        reads: { ...reads, accountTypes },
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
    type,
    ...raw
}: RawLegacyAccount): LegacyAccount => ({
    ...raw,
    type: decodeAccountType(type),
    hdSeedId: hdWalletId,
    secretKey: decodeBridgedSecret(raw.secretKey),
    authAddress: raw.authAddress ?? null,
})

const decodeAccounts = (
    raw: RawLegacyAccount[],
): {
    accounts: LegacyAccount[]
    undecodableAccounts: LegacyUndecodableAccount[]
    accountTypes: LegacyReadReport['accountTypes']
} => {
    const undecodableAccounts: LegacyUndecodableAccount[] = []
    const accountTypes = { missing: 0, unknown: 0 }
    const accounts = decodePerEntry(
        raw,
        entry => {
            const decoded = decodeAccount(entry)
            if (entry.type === null || entry.type === undefined) {
                accountTypes.missing += 1
            } else if (decoded.type === 'unknown') {
                accountTypes.unknown += 1
            }
            return decoded
        },
        (entry, err) => {
            const error = errorMessage(err)
            logger.debug(
                '[Migration] decodeAccount failed; recording account as undecodable',
                { address: entry.address, error },
            )
            undecodableAccounts.push({
                address: entry.address,
                name: entry.name,
                error,
            })
        },
    )
    return { accounts, undecodableAccounts, accountTypes }
}

const decodeHDWallet = (raw: RawLegacyHDWallet): LegacyHDWallet => ({
    ...raw,
    entropy: decodeBridgedSecret(raw.entropy),
    keys: raw.keys.map(decodeHDKey),
})

const decodeHDWallets = (raw: RawLegacyHDWallet[]): LegacyHDWallet[] =>
    decodePerEntry(raw, decodeHDWallet, (entry, err) => {
        logger.debug(
            '[Migration] decodeHDWallet failed; dropping wallet (its accounts will fail migration)',
            { walletId: entry.walletId, error: errorMessage(err) },
        )
    })

const decodeHDKey = (raw: RawLegacyHDKey): LegacyHDKey => ({
    ...raw,
    privateKey: decodeBridgedSecret(raw.privateKey),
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

const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0

const decodeCount = (value: unknown): number => {
    if (!isCount(value)) {
        throw new TypeError('A bridged count is a non-negative integer')
    }
    return value
}

const decodeCountRead = (raw: unknown): ReadResult<number> =>
    parseBridgedRead(raw, decodeCount)

const isStoreLocation = (value: unknown): value is LegacyStoreLocation =>
    value === 'sandbox' || value === 'appGroup'

const decodeStoreCandidate = (raw: unknown): Nullable<LegacyStoreCandidate> => {
    if (!isRecord(raw) || !isStoreLocation(raw.location)) return null
    return {
        location: raw.location,
        accountCount: decodeCountRead(raw.accountCount),
    }
}

const decodeSkippedRows = (raw: unknown): Nullable<LegacySkippedRows> => {
    if (!isRecord(raw)) return null
    const { contacts, passkeys, walletConnectV1 } = raw
    if (!isCount(contacts) || !isCount(passkeys) || !isCount(walletConnectV1)) {
        return null
    }
    return { contacts, passkeys, walletConnectV1 }
}

const decodeDatabaseRead = (raw: unknown): Nullable<LegacyDatabaseRead> => {
    if (!isRecord(raw)) return null
    if (typeof raw.dbName !== 'string' || raw.dbName.length === 0) return null
    return {
        dbName: raw.dbName,
        schemaVersion: decodeCountRead(raw.schemaVersion),
    }
}

const decodeSkippedAccountRows = (
    raw: unknown,
): Nullable<LegacySkippedAccountRows> => {
    if (!isRecord(raw)) return null
    const { addressDatabase, hdSeeds, preSixxBlob } = raw
    if (
        !isCount(addressDatabase) ||
        !isCount(hdSeeds) ||
        !isCount(preSixxBlob)
    ) {
        return null
    }
    return { addressDatabase, hdSeeds, preSixxBlob }
}

const decodeAndroidReadReport = (
    raw: unknown,
): Nullable<LegacyAndroidReadReport> => {
    if (!isRecord(raw) || !Array.isArray(raw.databases)) return null
    const databases: LegacyDatabaseRead[] = []
    for (const entry of raw.databases) {
        const database = decodeDatabaseRead(entry)
        if (database === null) return null
        databases.push(database)
    }
    const skippedAccountRows = decodeSkippedAccountRows(raw.skippedAccountRows)
    if (skippedAccountRows === null) return null
    return {
        databases,
        preSixxAccounts: decodeCountRead(raw.preSixxAccounts),
        notificationFilters: decodeCountRead(raw.notificationFilters),
        skippedAccountRows,
    }
}

/** `accountTypes` is counted while the accounts decode; native does not send it. */
const decodeReadReport = (
    raw: unknown,
    sourcePlatform: LegacyMigrationSourcePlatform,
): Nullable<Omit<LegacyReadReport, 'accountTypes'>> => {
    if (!isRecord(raw) || !Array.isArray(raw.storeCandidates)) return null
    const storeCandidates: LegacyStoreCandidate[] = []
    for (const entry of raw.storeCandidates) {
        const candidate = decodeStoreCandidate(entry)
        if (candidate === null) return null
        storeCandidates.push(candidate)
    }
    const skippedRows = decodeSkippedRows(raw.skippedRows)
    if (skippedRows === null) return null
    const selectedStore = raw.selectedStore ?? null
    if (selectedStore !== null && !isStoreLocation(selectedStore)) return null
    const android =
        sourcePlatform === 'android'
            ? decodeAndroidReadReport(raw.android)
            : null
    if (sourcePlatform === 'android' && android === null) return null
    return {
        storeCandidates,
        selectedStore,
        accounts: decodeCountRead(raw.accounts),
        contacts: decodeCountRead(raw.contacts),
        passkeys: decodeCountRead(raw.passkeys),
        walletConnectV1: decodeCountRead(raw.walletConnectV1),
        walletConnectHistory: decodeCountRead(raw.walletConnectHistory),
        skippedRows,
        android,
    }
}

const describeAndroidDatabases = (
    android: Nullable<LegacyAndroidReadReport>,
): Optional<string[]> =>
    android?.databases.map(
        database =>
            `${database.dbName}: ${describeLegacyCountRead(database.schemaVersion)}`,
    )

/**
 * A payload without a valid read report, or whose accounts read failed, may
 * be missing accounts: reject before any secret is decoded, so the caller
 * retries next launch.
 */
const decodeReadsOrReject = (
    raw: RawLegacyMigrationData,
): Omit<LegacyReadReport, 'accountTypes'> => {
    const reads = decodeReadReport(raw.reads, raw.sourcePlatform)
    if (reads === null) {
        logger.error('[Migration] getLegacyData() payload has no valid reads')
        throw new LegacyStoreReadError('unknown')
    }
    if (isFailed(reads.accounts)) {
        logger.error(
            '[Migration] getLegacyData() could not read the accounts',
            {
                reason: reads.accounts.reason,
                storeCandidates: reads.storeCandidates.map(
                    candidate =>
                        `${candidate.location}: ${describeLegacyCountRead(candidate.accountCount)}`,
                ),
                databases: describeAndroidDatabases(reads.android),
            },
        )
        throw new LegacyStoreReadError(
            reads.accounts.reason,
            reads.storeCandidates,
        )
    }
    return reads
}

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
