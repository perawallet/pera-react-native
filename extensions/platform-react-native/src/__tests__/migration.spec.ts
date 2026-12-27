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

import { describe, test, expect, vi, beforeEach } from 'vitest'
import {
    readAbsent,
    readFailed,
    readValue,
    type DeleteAuthorization,
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import {
    LEGACY_MIGRATION_SCHEMA_VERSION,
    LegacyStoreReadError,
    LegacyWipeOutOfScopeError,
    MIGRATION_SENTINEL_KEY,
    MIGRATION_STEPS_KEY,
    type KeyValueStorageService,
    type LegacyKeyFault,
    type LegacyMigrationData,
    type LegacySecretRef,
    type LegacyWipeScope,
    type MigrationSentinelValue,
} from '@perawallet/wallet-extension-platform'

const nativeModulesMock = vi.hoisted(() => ({
    LegacyMigration: undefined as unknown,
}))

const platformMock = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' }))

const loggerMock = vi.hoisted(() => ({
    debug: vi.fn(),
    error: vi.fn(),
}))

vi.mock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'LegacyMigration' ? nativeModulesMock.LegacyMigration : null,
}))

vi.mock('react-native', () => ({
    Platform: platformMock,
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared')
    >('@perawallet/wallet-core-shared')
    return {
        ...actual,
        logger: loggerMock,
    }
})

import { RNMigrationService } from '../services/migration'

type NativeModule = {
    hasLegacyData: ReturnType<typeof vi.fn>
    getLegacyData: ReturnType<typeof vi.fn>
    getMigrationPlans?: ReturnType<typeof vi.fn>
    simulateLegacyDatabase?: ReturnType<typeof vi.fn>
    simulatePreSixxAccounts?: ReturnType<typeof vi.fn>
    resetLegacyData?: ReturnType<typeof vi.fn>
    wipeMigratedLegacyData?: ReturnType<typeof vi.fn>
    wipeOrphanedLegacySecrets?: ReturnType<typeof vi.fn>
    getOrphanedLegacySecrets?: ReturnType<typeof vi.fn>
    simulateOrphanedLegacySecrets?: ReturnType<typeof vi.fn>
}

// Only the gate mints these; a test stands one in for it.
const authorization = (proved: number): DeleteAuthorization =>
    ({ proved }) as unknown as DeleteAuthorization

const createNativeModule = (
    overrides: Partial<NativeModule> = {},
): NativeModule => ({
    hasLegacyData: vi.fn().mockResolvedValue(false),
    getLegacyData: vi.fn(),
    getMigrationPlans: vi.fn().mockResolvedValue([]),
    simulateLegacyDatabase: vi.fn().mockResolvedValue(undefined),
    simulatePreSixxAccounts: vi.fn().mockResolvedValue(undefined),
    resetLegacyData: vi.fn().mockResolvedValue(undefined),
    wipeMigratedLegacyData: vi.fn().mockResolvedValue(undefined),
    wipeOrphanedLegacySecrets: vi.fn().mockResolvedValue(false),
    getOrphanedLegacySecrets: vi.fn().mockResolvedValue({ status: 'absent' }),
    simulateOrphanedLegacySecrets: vi.fn().mockResolvedValue(undefined),
    ...overrides,
})

const createKeyValueStorage = (): KeyValueStorageService => {
    const storage = new Map<string, string>()
    return {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
            storage.set(key, value)
        },
        removeItem: (key: string) => {
            storage.delete(key)
        },
        setJSON: <T>(key: string, value: T) =>
            storage.set(key, JSON.stringify(value)),
        getJSON: <T>(key: string): T | null => {
            const raw = storage.get(key)
            return raw ? (JSON.parse(raw) as T) : null
        },
        getAllKeys: () => Array.from(storage.keys()),
    }
}

const BRIDGED_ABSENT = { status: 'absent' } as const
const bridgedRead = (value: unknown) => ({ status: 'read', value })
const bridgedFailed = (reason: string) => ({ status: 'failed', reason })

// base64 'AQID' === bytes [1,2,3]
const KEY_B64 = 'AQID'
const KEY_BYTES = new Uint8Array([1, 2, 3])

// What the iOS reader sends for a key under each simulator fault.
const bridgedKeyForFault = (fault: LegacyKeyFault) => {
    switch (fault) {
        case 'none':
            return bridgedRead(KEY_B64)
        case 'missing':
            return BRIDGED_ABSENT
        case 'wrongLength':
            return bridgedFailed('corrupt')
        case 'locked':
            return bridgedFailed('locked')
    }
}

const buildRawReads = (overrides: Record<string, unknown> = {}) => ({
    storeCandidates: [
        { location: 'sandbox', accountCount: bridgedRead(0) },
        { location: 'appGroup', accountCount: bridgedRead(1) },
    ],
    selectedStore: 'appGroup',
    accounts: bridgedRead(1),
    contacts: bridgedRead(0),
    passkeys: bridgedRead(0),
    walletConnectV1: bridgedRead(0),
    walletConnectHistory: BRIDGED_ABSENT,
    skippedRows: { contacts: 0, passkeys: 0, walletConnectV1: 0 },
    ...overrides,
})

const buildRawAndroidReads = (overrides: Record<string, unknown> = {}) =>
    buildRawReads({
        storeCandidates: [],
        selectedStore: null,
        android: {
            databases: [
                { dbName: 'address_database', schemaVersion: bridgedRead(7) },
                { dbName: 'algorand-db', schemaVersion: BRIDGED_ABSENT },
            ],
            preSixxAccounts: BRIDGED_ABSENT,
            notificationFilters: BRIDGED_ABSENT,
            skippedAccountRows: {
                addressDatabase: 0,
                hdSeeds: 0,
                preSixxBlob: 0,
            },
        },
        ...overrides,
    })

const buildRawAccount = (overrides: Record<string, unknown> = {}) => ({
    address: 'A1',
    name: 'Acc',
    type: 'standard',
    preferredOrder: 0,
    isBackedUp: true,
    secretKey: bridgedRead(KEY_B64),
    hdWalletId: null,
    ledger: null,
    joint: null,
    ...overrides,
})

const buildRawPayload = (overrides: Record<string, unknown> = {}) => ({
    schemaVersion: LEGACY_MIGRATION_SCHEMA_VERSION,
    sourcePlatform: 'ios' as const,
    preferences: {
        theme: 'dark',
        currency: 'USD',
        termsAcceptedVersion: 1,
        biometricEnabled: true,
        rekeySupport: true,
        privacyMode: false,
        arc59ExpressSendWarningEnabled: true,
        applicationOpenCount: 10,
        lockAttemptCount: 0,
        lockPenaltyRemainingMs: '0',
        appAtBackgroundMs: '1700000000000',
        notificationRefreshTimestampMs: null,
        copyAddressCount: 3,
        assetFilterZeroBalance: false,
        assetFilterDisplayNFT: true,
        assetFilterDisplayOptedInNFT: true,
        collectibleFilterNotOwned: false,
        nftFilterDisplayWatchAccountNFTs: false,
        nftListingViewType: 'grid',
        accountSortPreference: 'manual',
        assetSortPreference: 'alphabeticalAsc',
        collectibleSortPreference: 'titleAsc',
        swapLastUsedAddress: null,
        swapUseLocalCurrency: false,
        swapSlippageTolerance: 50,
        swapTermsAccepted: true,
        rawFlags: {},
    },
    auth: { pin: BRIDGED_ABSENT },
    reads: buildRawReads(),
    accounts: [],
    hdWallets: [],
    contacts: [],
    notificationFilters: [],
    walletConnectV1: [],
    walletConnectV2: [],
    walletConnectHistoryBlob: null,
    passkeys: [],
    deviceIdentifiers: {
        notificationUserId: null,
        mainnetDeviceId: null,
        testnetDeviceId: null,
        lastSeenNotificationId: null,
    },
    ...overrides,
})

describe('RNMigrationService', () => {
    let storage: KeyValueStorageService
    let service: RNMigrationService

    beforeEach(() => {
        vi.clearAllMocks()
        nativeModulesMock.LegacyMigration = undefined
        platformMock.OS = 'ios'
        storage = createKeyValueStorage()
        service = new RNMigrationService(storage)
    })

    describe('hasLegacyData', () => {
        test('reports the native probe result even when the sentinel is already set (the "already done" gate lives upstream in getPendingSteps)', async () => {
            storage.setItem(
                MIGRATION_SENTINEL_KEY,
                JSON.stringify({
                    completedAt: Date.now(),
                    sourcePlatform: 'ios',
                }),
            )
            await service.markMigrationComplete('ios')
            const module = createNativeModule({
                hasLegacyData: vi.fn().mockResolvedValue(true),
            })
            nativeModulesMock.LegacyMigration = module

            expect(await service.hasLegacyData()).toBe(true)
            expect(module.hasLegacyData).toHaveBeenCalledOnce()
        })

        test('returns false when the native module is not registered', async () => {
            expect(await service.hasLegacyData()).toBe(false)
            expect(loggerMock.debug).toHaveBeenCalledWith(
                expect.stringContaining('not registered'),
            )
        })

        test('returns the native result when the module reports data', async () => {
            const module = createNativeModule({
                hasLegacyData: vi.fn().mockResolvedValue(true),
            })
            nativeModulesMock.LegacyMigration = module

            expect(await service.hasLegacyData()).toBe(true)
            expect(module.hasLegacyData).toHaveBeenCalledOnce()
        })

        test('rethrows when the native call throws', async () => {
            const err = new Error('boom')
            nativeModulesMock.LegacyMigration = createNativeModule({
                hasLegacyData: vi.fn().mockRejectedValue(err),
            })

            await expect(service.hasLegacyData()).rejects.toThrow('boom')
            expect(loggerMock.error).toHaveBeenCalled()
        })
    })

    describe('getLegacyData', () => {
        test('returns an empty payload when the native module is missing', async () => {
            const data = await service.getLegacyData()

            expect(data.schemaVersion).toBe(LEGACY_MIGRATION_SCHEMA_VERSION)
            expect(data.sourcePlatform).toBe('ios')
            expect(data.accounts).toEqual([])
            expect(data.hdSeeds).toEqual([])
            expect(data.preferences.theme).toBeNull()
            expect(data.auth.pin).toEqual(readAbsent())
            expect(data.reads).toBeNull()
            expect(data.dismissedBanners.bannerIds).toEqual([])
        })

        test('falls back to android sourcePlatform on android', async () => {
            platformMock.OS = 'android'

            const data = await service.getLegacyData()

            expect(data.sourcePlatform).toBe('android')
        })

        test('rethrows when the native call throws', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockRejectedValue(new Error('native')),
            })

            await expect(service.getLegacyData()).rejects.toThrow('native')
            expect(loggerMock.error).toHaveBeenCalled()
        })

        test('throws when the schema version does not match', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi
                    .fn()
                    .mockResolvedValue(buildRawPayload({ schemaVersion: 99 })),
            })

            await expect(service.getLegacyData()).rejects.toThrow(
                /Unsupported legacy migration schema version: 99/,
            )
        })

        test('decodes a complete payload through every decoder', async () => {
            // base64 'AQID' === bytes [1,2,3]
            const raw = buildRawPayload({
                sourcePlatform: 'android',
                reads: buildRawAndroidReads(),
                auth: { pin: bridgedRead(KEY_B64) },
                accounts: [
                    {
                        address: 'A1',
                        name: 'Acc',
                        type: 'standard',
                        preferredOrder: 0,
                        isBackedUp: true,
                        secretKey: bridgedRead(KEY_B64),
                        hdWalletId: null,
                        ledger: null,
                        joint: null,
                    },
                ],
                hdWallets: [
                    {
                        walletId: 'W1',
                        name: 'Wallet',
                        entropy: bridgedRead(KEY_B64),
                        keys: [
                            {
                                address: 'K1',
                                account: 0,
                                change: 0,
                                keyIndex: 0,
                                derivationType: 1,
                                privateKey: bridgedRead(KEY_B64),
                            },
                        ],
                    },
                ],
                contacts: [{ name: 'C', address: 'X', avatar: null }],
                notificationFilters: ['ASSET_ID_123'],
                walletConnectV1: [
                    {
                        id: 'wc1',
                        peerMeta: {
                            name: 'dApp',
                            url: 'https://example.com',
                            icons: [],
                            description: '',
                        },
                        isConnected: true,
                        isSubscribed: true,
                        // numeric form
                        dateTimestampMs: 1700000000000,
                        fallbackBrowserGroupResponse: null,
                        connectedAccounts: [],
                        sessionMetaJson: '{}',
                        clientId: 'client-1',
                        peerId: 'peer-1',
                        // LongString form
                        handshakeId: '1690000000000001',
                        currentKey: 'ffff0000',
                        approvedAccounts: ['ADDR1'],
                        chainId: 416001,
                    },
                ],
                walletConnectV2: [
                    {
                        topic: 't',
                        // string form
                        dateTimestampMs: '1700000000001',
                        isSubscribed: false,
                        fallbackBrowserGroupResponse: null,
                    },
                ],
                walletConnectHistoryBlob: 'history',
                passkeys: [
                    {
                        credentialId: 'cred',
                        address: 'A1',
                        siteUrl: 'https://site',
                        siteName: null,
                        userName: null,
                        userDisplayName: null,
                        lastUsedAtMs: null,
                    },
                ],
                deviceIdentifiers: {
                    notificationUserId: 'nuid',
                    mainnetDeviceId: 'm',
                    testnetDeviceId: 't',
                    lastSeenNotificationId: '42',
                },
                tooltipPreferences: { qrTooltipSeen: true },
                dismissedBanners: { bannerIds: ['b1', 'b2'] },
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            const data: LegacyMigrationData = await service.getLegacyData()

            expect(data.sourcePlatform).toBe('android')
            expect(data.auth.pin).toEqual(readValue(KEY_BYTES))
            expect(data.accounts[0].secretKey).toEqual(readValue(KEY_BYTES))
            expect(data.hdSeeds[0].entropy).toEqual(readValue(KEY_BYTES))
            expect(data.hdSeeds[0].keys[0].privateKey).toEqual(
                readValue(KEY_BYTES),
            )
            expect(data.reads?.android?.databases).toHaveLength(2)
            expect(data.walletConnectV1[0].dateTimestampMs).toBe(1700000000000)
            expect(data.walletConnectV1[0].clientId).toBe('client-1')
            expect(data.walletConnectV1[0].peerId).toBe('peer-1')
            expect(data.walletConnectV1[0].handshakeId).toBe(1690000000000001)
            expect(data.walletConnectV1[0].currentKey).toBe('ffff0000')
            expect(data.walletConnectV1[0].approvedAccounts).toEqual(['ADDR1'])
            expect(data.walletConnectV1[0].chainId).toBe(416001)
            expect(data.walletConnectV2[0].dateTimestampMs).toBe(1700000000001)
            expect(data.passkeys[0].lastUsedAtMs).toBeNull()
            expect(data.deviceIdentifiers.lastSeenNotificationId).toBe(42)
            expect(data.preferences.appAtBackgroundMs).toBe(1700000000000)
            // Filled defaults from tooltip + raw override
            expect(data.tooltipPreferences.qrTooltipSeen).toBe(true)
            expect(data.tooltipPreferences.copyAddressTooltipSeen).toBeNull()
            expect(data.dismissedBanners.bannerIds).toEqual(['b1', 'b2'])
            expect(data.contacts).toHaveLength(1)
        })

        test('Android: a bare string or number where a bridged read belongs is a failed read', async () => {
            const raw = buildRawPayload({
                sourcePlatform: 'android',
                reads: buildRawAndroidReads(),
                auth: { pin: '' },
                accounts: [buildRawAccount({ secretKey: 42 })],
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            const data = await service.getLegacyData()

            expect(data.auth.pin).toEqual(readFailed('unknown'))
            expect(data.accounts[0].secretKey).toEqual(readFailed('unknown'))
        })

        test('decodeLongString still parses values exceeding MAX_SAFE_INTEGER (with precision loss)', async () => {
            const raw = buildRawPayload({
                deviceIdentifiers: {
                    notificationUserId: null,
                    mainnetDeviceId: null,
                    testnetDeviceId: null,
                    // beyond Number.MAX_SAFE_INTEGER (2^53 - 1 = 9007199254740991)
                    lastSeenNotificationId: '9999999999999999',
                },
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            const data = await service.getLegacyData()

            expect(data.deviceIdentifiers.lastSeenNotificationId).toBe(
                Number('9999999999999999'),
            )
        })

        test('decodes legacyFallbackDeviceId and defaults it to null when absent', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(
                    buildRawPayload({
                        deviceIdentifiers: {
                            notificationUserId: null,
                            mainnetDeviceId: null,
                            testnetDeviceId: null,
                            lastSeenNotificationId: null,
                            legacyFallbackDeviceId: '12345',
                        },
                    }),
                ),
            })
            const data = await service.getLegacyData()
            expect(data.deviceIdentifiers.legacyFallbackDeviceId).toBe('12345')

            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(buildRawPayload()),
            })
            const legacy = await service.getLegacyData()
            expect(legacy.deviceIdentifiers.legacyFallbackDeviceId).toBeNull()
        })

        test('decodeLongString returns null for non-numeric and empty strings', async () => {
            const raw = buildRawPayload({
                preferences: {
                    ...buildRawPayload().preferences,
                    lockPenaltyRemainingMs: 'not-a-number',
                    appAtBackgroundMs: '',
                    notificationRefreshTimestampMs: Number.NaN,
                },
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            const data = await service.getLegacyData()

            expect(data.preferences.lockPenaltyRemainingMs).toBeNull()
            expect(data.preferences.appAtBackgroundMs).toBeNull()
            expect(data.preferences.notificationRefreshTimestampMs).toBeNull()
        })

        test('walletConnect dateTimestampMs falls back to 0 and v1 enrichment fields default to null when absent', async () => {
            const raw = buildRawPayload({
                walletConnectV1: [
                    {
                        id: 'x',
                        peerMeta: {
                            name: '',
                            url: '',
                            icons: [],
                            description: '',
                        },
                        isConnected: false,
                        isSubscribed: false,
                        dateTimestampMs: 'oops',
                        fallbackBrowserGroupResponse: null,
                        connectedAccounts: [],
                        sessionMetaJson: '',
                    },
                ],
                walletConnectV2: [
                    {
                        topic: 't',
                        dateTimestampMs: null,
                        isSubscribed: false,
                        fallbackBrowserGroupResponse: null,
                    },
                ],
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            const data = await service.getLegacyData()

            expect(data.walletConnectV1[0].dateTimestampMs).toBe(0)
            expect(data.walletConnectV1[0].clientId).toBeNull()
            expect(data.walletConnectV1[0].peerId).toBeNull()
            expect(data.walletConnectV1[0].handshakeId).toBeNull()
            expect(data.walletConnectV1[0].currentKey).toBeNull()
            expect(data.walletConnectV1[0].approvedAccounts).toBeNull()
            expect(data.walletConnectV1[0].chainId).toBeNull()
            expect(data.walletConnectV2[0].dateTimestampMs).toBe(0)
        })

        test('summary log includes counts for each account variant', async () => {
            const raw = buildRawPayload({
                accounts: [
                    {
                        address: 'A1',
                        name: '',
                        type: 'standard',
                        preferredOrder: 0,
                        isBackedUp: true,
                        secretKey: bridgedRead(KEY_B64),
                        hdWalletId: 'w1',
                        ledger: null,
                        joint: null,
                    },
                    {
                        address: 'A2',
                        name: '',
                        type: 'ledger',
                        preferredOrder: 1,
                        isBackedUp: false,
                        secretKey: BRIDGED_ABSENT,
                        hdWalletId: null,
                        ledger: {
                            bluetoothAddress: 'bt',
                            bluetoothName: null,
                            positionInLedger: 0,
                        },
                        joint: null,
                    },
                    {
                        address: 'A3',
                        name: '',
                        type: 'joint',
                        preferredOrder: 2,
                        isBackedUp: false,
                        secretKey: BRIDGED_ABSENT,
                        hdWalletId: null,
                        ledger: null,
                        joint: {
                            threshold: 2,
                            version: 1,
                            participants: ['P1', 'P2'],
                        },
                    },
                ],
            })
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(raw),
            })

            await service.getLegacyData()

            const summaryCall = loggerMock.debug.mock.calls.find(call =>
                String(call[0]).includes('decoded'),
            )
            expect(summaryCall).toBeDefined()
            const summary = summaryCall![1] as Record<string, unknown>
            expect(summary.accounts).toBe(3)
            expect(summary.accountsWithSecretKey).toBe(1)
            expect(summary.accountsWithHDWallet).toBe(1)
            expect(summary.accountsWithLedger).toBe(1)
            expect(summary.accountsWithJoint).toBe(1)
        })

        test("maps the native payload's HD wallet id onto the account's seed id", async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(
                    buildRawPayload({
                        accounts: [
                            {
                                address: 'HDADDR',
                                name: 'HD',
                                type: 'standard',
                                preferredOrder: 0,
                                isBackedUp: false,
                                secretKey: BRIDGED_ABSENT,
                                hdWalletId: 'W1',
                                ledger: null,
                                joint: null,
                            },
                        ],
                    }),
                ),
            })

            const data = await service.getLegacyData()

            expect(data.accounts[0].hdSeedId).toBe('W1')
            expect(data.accounts[0]).not.toHaveProperty('hdWalletId')
        })

        test('decodes authAddress on an account', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(
                    buildRawPayload({
                        accounts: [
                            {
                                address: 'REKEYEDADDR',
                                name: 'Rekeyed',
                                type: 'standard',
                                preferredOrder: 0,
                                isBackedUp: false,
                                secretKey: BRIDGED_ABSENT,
                                hdWalletId: null,
                                ledger: null,
                                joint: null,
                                authAddress: 'AUTHADDR',
                            },
                        ],
                    }),
                ),
            })

            const data = await service.getLegacyData()

            expect(data.accounts[0].authAddress).toBe('AUTHADDR')
        })

        test('defaults authAddress to null when the native payload omits it (old natives)', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getLegacyData: vi.fn().mockResolvedValue(
                    buildRawPayload({
                        accounts: [
                            {
                                address: 'PLAINADDR',
                                name: 'Plain',
                                type: 'watch',
                                preferredOrder: 0,
                                isBackedUp: false,
                                secretKey: BRIDGED_ABSENT,
                                hdWalletId: null,
                                ledger: null,
                                joint: null,
                            },
                        ],
                    }),
                ),
            })

            const data = await service.getLegacyData()

            expect(data.accounts[0].authAddress).toBeNull()
        })

        describe('read status', () => {
            const decodeWith = async (raw: Record<string, unknown>) => {
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })
                return service.getLegacyData()
            }

            const walletPayload = (fault: LegacyKeyFault) =>
                buildRawPayload({
                    auth: { pin: bridgedKeyForFault(fault) },
                    accounts: [
                        buildRawAccount({
                            secretKey: bridgedKeyForFault(fault),
                        }),
                    ],
                    hdWallets: [
                        {
                            walletId: 'W1',
                            name: 'Wallet',
                            entropy: bridgedKeyForFault(fault),
                            keys: [
                                {
                                    address: 'K1',
                                    account: 0,
                                    change: 0,
                                    keyIndex: 0,
                                    derivationType: 32,
                                    privateKey: bridgedKeyForFault(fault),
                                },
                            ],
                        },
                    ],
                })

            test.each([
                ['none', readValue(KEY_BYTES)],
                ['missing', readAbsent()],
                ['wrongLength', readFailed('corrupt')],
                ['locked', readFailed('locked')],
            ] as const)(
                'decodes every iOS key read under the %s key fault',
                async (fault, expected) => {
                    const data = await decodeWith(walletPayload(fault))

                    expect(data.accounts[0].secretKey).toEqual(expected)
                    expect(data.hdSeeds[0].entropy).toEqual(expected)
                    expect(data.hdSeeds[0].keys[0].privateKey).toEqual(expected)
                    expect(data.auth.pin).toEqual(expected)
                },
            )

            test('one locked key leaves the rest of the payload readable', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        accounts: [
                            buildRawAccount({
                                address: 'LOCKED',
                                secretKey: bridgedFailed('locked'),
                            }),
                            buildRawAccount({ address: 'FINE' }),
                        ],
                    }),
                )

                expect(data.accounts.map(a => a.secretKey)).toEqual([
                    readFailed('locked'),
                    readValue(KEY_BYTES),
                ])
            })

            test('iOS: a bare value or null where a bridged read belongs is a failed read, never absent', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        auth: { pin: null },
                        accounts: [
                            buildRawAccount({
                                address: 'BARE',
                                secretKey: KEY_B64,
                            }),
                            buildRawAccount({
                                address: 'NULL',
                                secretKey: null,
                            }),
                        ],
                    }),
                )

                expect(data.accounts.map(a => a.secretKey)).toEqual([
                    readFailed('unknown'),
                    readFailed('unknown'),
                ])
                expect(data.auth.pin).toEqual(readFailed('unknown'))
            })

            test.each([
                ['invalid base64', bridgedRead('AQI')],
                ['empty base64', bridgedRead('')],
                ['a non-string value', bridgedRead(42)],
            ])(
                'iOS: a bridged read with %s is failed/corrupt',
                async (_label, key) => {
                    const data = await decodeWith(
                        buildRawPayload({
                            accounts: [buildRawAccount({ secretKey: key })],
                        }),
                    )

                    expect(data.accounts[0].secretKey).toEqual(
                        readFailed('corrupt'),
                    )
                    expect(data.undecodableAccounts).toEqual([])
                },
            )

            test('iOS: an unknown failure reason is failed/unknown', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        accounts: [
                            buildRawAccount({
                                secretKey: bridgedFailed('on-fire'),
                            }),
                        ],
                    }),
                )

                expect(data.accounts[0].secretKey).toEqual(
                    readFailed('unknown'),
                )
            })

            test.each([
                ['none', readValue(KEY_BYTES)],
                ['missing', readAbsent()],
                ['wrongLength', readFailed('corrupt')],
                ['locked', readFailed('locked')],
            ] as const)(
                'decodes every Android key read the same way as iOS (%s)',
                async (fault, expected) => {
                    const data = await decodeWith({
                        ...walletPayload(fault),
                        sourcePlatform: 'android',
                        reads: buildRawAndroidReads(),
                    })

                    expect(data.accounts[0].secretKey).toEqual(expected)
                    expect(data.hdSeeds[0].entropy).toEqual(expected)
                    expect(data.auth.pin).toEqual(expected)
                },
            )

            test('Android: a bare value or null where a bridged read belongs is a failed read, never absent', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        sourcePlatform: 'android',
                        reads: buildRawAndroidReads(),
                        auth: { pin: null },
                        accounts: [
                            buildRawAccount({
                                address: 'KEY',
                                secretKey: KEY_B64,
                            }),
                            buildRawAccount({
                                address: 'NONE',
                                secretKey: null,
                            }),
                        ],
                    }),
                )

                expect(data.accounts.map(a => a.secretKey)).toEqual([
                    readFailed('unknown'),
                    readFailed('unknown'),
                ])
                expect(data.auth.pin).toEqual(readFailed('unknown'))
            })

            test('Android: decodes the per-database report and the skipped account rows', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        sourcePlatform: 'android',
                        reads: buildRawAndroidReads({
                            android: {
                                databases: [
                                    {
                                        dbName: 'address_database',
                                        schemaVersion: bridgedFailed('corrupt'),
                                    },
                                    {
                                        dbName: 'algorand-db',
                                        schemaVersion: bridgedRead(3),
                                    },
                                ],
                                preSixxAccounts: bridgedRead(2),
                                notificationFilters:
                                    bridgedFailed('unavailable'),
                                skippedAccountRows: {
                                    addressDatabase: 1,
                                    hdSeeds: 0,
                                    preSixxBlob: 3,
                                },
                            },
                        }),
                        accounts: [buildRawAccount()],
                    }),
                )

                expect(data.reads?.android).toEqual({
                    databases: [
                        {
                            dbName: 'address_database',
                            schemaVersion: readFailed('corrupt'),
                        },
                        {
                            dbName: 'algorand-db',
                            schemaVersion: readValue(3),
                        },
                    ],
                    preSixxAccounts: readValue(2),
                    notificationFilters: readFailed('unavailable'),
                    skippedAccountRows: {
                        addressDatabase: 1,
                        hdSeeds: 0,
                        preSixxBlob: 3,
                    },
                })
                expect(data.reads?.storeCandidates).toEqual([])
                expect(data.reads?.selectedStore).toBeNull()
            })

            test('Android: rejects with the failure reason and the database statuses when the accounts read failed', async () => {
                const raw = buildRawPayload({
                    sourcePlatform: 'android',
                    reads: buildRawAndroidReads({
                        accounts: bridgedFailed('corrupt'),
                    }),
                })
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })

                const error = await service.getLegacyData().catch(e => e)

                expect(error).toBeInstanceOf(LegacyStoreReadError)
                expect(error.reason).toBe('corrupt')
                expect(error.storeCandidates).toEqual([])
                const logged = JSON.stringify(loggerMock.error.mock.calls)
                expect(logged).toContain('address_database: read')
            })

            test('Android: an unopenable address_database rejects with reason corrupt and names the failed file', async () => {
                const raw = buildRawPayload({
                    sourcePlatform: 'android',
                    reads: buildRawAndroidReads({
                        accounts: bridgedFailed('corrupt'),
                        android: {
                            databases: [
                                {
                                    dbName: 'address_database',
                                    schemaVersion: bridgedFailed('corrupt'),
                                },
                            ],
                            preSixxAccounts: BRIDGED_ABSENT,
                            notificationFilters: BRIDGED_ABSENT,
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    }),
                })
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })

                const error = await service.getLegacyData().catch(e => e)

                expect(error).toBeInstanceOf(LegacyStoreReadError)
                expect(error.reason).toBe('corrupt')
                expect(JSON.stringify(loggerMock.error.mock.calls)).toContain(
                    'address_database: failed',
                )
            })

            test.each(['missing', 'invalidated'])(
                'Android: a %s Keystore key fails every encrypted key as undecryptable and leaves watch keys absent',
                async () => {
                    const data = await decodeWith(
                        buildRawPayload({
                            sourcePlatform: 'android',
                            reads: buildRawAndroidReads(),
                            auth: { pin: bridgedFailed('undecryptable') },
                            accounts: [
                                buildRawAccount({
                                    address: 'STD',
                                    secretKey: bridgedFailed('undecryptable'),
                                }),
                                buildRawAccount({
                                    address: 'WATCH',
                                    type: 'watch',
                                    secretKey: BRIDGED_ABSENT,
                                }),
                            ],
                            hdWallets: [
                                {
                                    walletId: 'W1',
                                    name: null,
                                    entropy: bridgedFailed('undecryptable'),
                                    keys: [
                                        {
                                            address: 'K1',
                                            account: 0,
                                            change: 0,
                                            keyIndex: 0,
                                            derivationType: 32,
                                            privateKey:
                                                bridgedFailed('undecryptable'),
                                        },
                                    ],
                                },
                            ],
                        }),
                    )

                    expect(data.accounts.map(a => a.secretKey)).toEqual([
                        readFailed('undecryptable'),
                        readAbsent(),
                    ])
                    expect(data.hdSeeds[0].entropy).toEqual(
                        readFailed('undecryptable'),
                    )
                    expect(data.hdSeeds[0].keys[0].privateKey).toEqual(
                        readFailed('undecryptable'),
                    )
                    expect(data.auth.pin).toEqual(readFailed('undecryptable'))
                },
            )

            test('Android: a corrupt pre-6 blob rejects with reason corrupt', async () => {
                const raw = buildRawPayload({
                    sourcePlatform: 'android',
                    reads: buildRawAndroidReads({
                        accounts: bridgedFailed('corrupt'),
                        android: {
                            databases: [],
                            preSixxAccounts: bridgedFailed('corrupt'),
                            notificationFilters: BRIDGED_ABSENT,
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    }),
                })
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })

                const error = await service.getLegacyData().catch(e => e)

                expect(error).toBeInstanceOf(LegacyStoreReadError)
                expect(error.reason).toBe('corrupt')
            })

            test('Android: a partly parseable pre-6 blob resolves and reports what was lost', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        sourcePlatform: 'android',
                        reads: buildRawAndroidReads({
                            accounts: bridgedRead(3),
                            android: {
                                databases: [],
                                preSixxAccounts: bridgedRead(3),
                                notificationFilters: BRIDGED_ABSENT,
                                skippedAccountRows: {
                                    addressDatabase: 0,
                                    hdSeeds: 0,
                                    preSixxBlob: 3,
                                },
                            },
                        }),
                    }),
                )

                expect(data.reads?.android?.preSixxAccounts).toEqual(
                    readValue(3),
                )
                expect(
                    data.reads?.android?.skippedAccountRows.preSixxBlob,
                ).toBe(3)
            })

            test('Android: the summary log carries the database labels and no key material', async () => {
                const keyBytes = new Uint8Array(64).fill(0xcd)
                const keyB64 = Buffer.from(keyBytes).toString('base64')
                const keyHex = Buffer.from(keyBytes).toString('hex')
                const pinDigits = '735108'

                await decodeWith(
                    buildRawPayload({
                        sourcePlatform: 'android',
                        reads: buildRawAndroidReads(),
                        auth: {
                            pin: bridgedRead(
                                Buffer.from(pinDigits).toString('base64'),
                            ),
                        },
                        accounts: [
                            buildRawAccount({
                                secretKey: bridgedRead(keyB64),
                            }),
                        ],
                    }),
                )

                const summaryCall = loggerMock.debug.mock.calls.find(call =>
                    String(call[0]).includes('decoded'),
                )
                expect(JSON.stringify(summaryCall)).toContain(
                    'address_database: read',
                )
                const logged = JSON.stringify([
                    ...loggerMock.debug.mock.calls,
                    ...loggerMock.error.mock.calls,
                ])
                expect(logged).not.toContain(keyB64)
                expect(logged).not.toContain(keyHex)
                expect(logged).not.toContain(pinDigits)
            })

            test.each([
                ['missing', undefined],
                ['without the android section', buildRawReads()],
                [
                    'holding a database with no name',
                    buildRawAndroidReads({
                        android: {
                            databases: [
                                { dbName: '', schemaVersion: bridgedRead(1) },
                            ],
                            preSixxAccounts: BRIDGED_ABSENT,
                            notificationFilters: BRIDGED_ABSENT,
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    }),
                ],
                [
                    'holding a negative skipped count',
                    buildRawAndroidReads({
                        android: {
                            databases: [],
                            preSixxAccounts: BRIDGED_ABSENT,
                            notificationFilters: BRIDGED_ABSENT,
                            skippedAccountRows: {
                                addressDatabase: -1,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    }),
                ],
            ])(
                'Android: rejects with reason unknown when the reads are %s',
                async (_label, reads) => {
                    nativeModulesMock.LegacyMigration = createNativeModule({
                        getLegacyData: vi.fn().mockResolvedValue(
                            buildRawPayload({
                                sourcePlatform: 'android',
                                reads,
                            }),
                        ),
                    })

                    const error = await service.getLegacyData().catch(e => e)

                    expect(error).toBeInstanceOf(LegacyStoreReadError)
                    expect(error.reason).toBe('unknown')
                },
            )

            test('decodes the read report', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        reads: buildRawReads({
                            contacts: bridgedFailed('corrupt'),
                            skippedRows: {
                                contacts: 2,
                                passkeys: 0,
                                walletConnectV1: 1,
                            },
                        }),
                        accounts: [buildRawAccount()],
                    }),
                )

                expect(data.reads).toEqual({
                    storeCandidates: [
                        { location: 'sandbox', accountCount: readValue(0) },
                        { location: 'appGroup', accountCount: readValue(1) },
                    ],
                    selectedStore: 'appGroup',
                    accounts: readValue(1),
                    contacts: readFailed('corrupt'),
                    passkeys: readValue(0),
                    walletConnectV1: readValue(0),
                    walletConnectHistory: readAbsent(),
                    skippedRows: {
                        contacts: 2,
                        passkeys: 0,
                        walletConnectV1: 1,
                    },
                    accountTypes: { missing: 0, unknown: 0 },
                    android: null,
                })
            })

            test('counts accounts with a missing or unknown type and keeps rekeyed', async () => {
                const data = await decodeWith(
                    buildRawPayload({
                        accounts: [
                            buildRawAccount({ address: 'NULL', type: null }),
                            buildRawAccount({ address: 'FOO', type: 'foo' }),
                            buildRawAccount({
                                address: 'REKEYED',
                                type: 'rekeyed',
                            }),
                            buildRawAccount({ address: 'STD' }),
                        ],
                    }),
                )

                expect(data.accounts.map(a => a.type)).toEqual([
                    'unknown',
                    'unknown',
                    'rekeyed',
                    'standard',
                ])
                expect(data.reads?.accountTypes).toEqual({
                    missing: 1,
                    unknown: 1,
                })
            })

            test('rejects with the failure reason and every store when the accounts read failed', async () => {
                const raw = buildRawPayload({
                    reads: buildRawReads({
                        accounts: bridgedFailed('locked'),
                        selectedStore: null,
                        storeCandidates: [
                            {
                                location: 'sandbox',
                                accountCount: bridgedFailed('unavailable'),
                            },
                            {
                                location: 'appGroup',
                                accountCount: bridgedRead(3),
                            },
                        ],
                    }),
                })
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })

                const error = await service.getLegacyData().catch(e => e)

                expect(error).toBeInstanceOf(LegacyStoreReadError)
                expect(error.reason).toBe('locked')
                expect(error.storeCandidates).toEqual([
                    {
                        location: 'sandbox',
                        accountCount: readFailed('unavailable'),
                    },
                    { location: 'appGroup', accountCount: readValue(3) },
                ])
            })

            test('rejects when two stores hold accounts', async () => {
                const raw = buildRawPayload({
                    reads: buildRawReads({
                        accounts: bridgedFailed('unknown'),
                        selectedStore: null,
                        storeCandidates: [
                            {
                                location: 'sandbox',
                                accountCount: bridgedRead(2),
                            },
                            {
                                location: 'appGroup',
                                accountCount: bridgedRead(3),
                            },
                        ],
                    }),
                })
                nativeModulesMock.LegacyMigration = createNativeModule({
                    getLegacyData: vi.fn().mockResolvedValue(raw),
                })

                const error = await service.getLegacyData().catch(e => e)

                expect(error).toBeInstanceOf(LegacyStoreReadError)
                expect(error.reason).toBe('unknown')
                expect(error.storeCandidates).toHaveLength(2)
            })

            test.each([
                ['missing', undefined],
                ['not an object', 'reads'],
                [
                    'holding an invalid store candidate',
                    buildRawReads({
                        storeCandidates: [{ location: 'nowhere' }],
                    }),
                ],
                [
                    'holding a negative skipped count',
                    buildRawReads({
                        skippedRows: {
                            contacts: -1,
                            passkeys: 0,
                            walletConnectV1: 0,
                        },
                    }),
                ],
            ])(
                'rejects with reason unknown when iOS reads are %s',
                async (_label, reads) => {
                    nativeModulesMock.LegacyMigration = createNativeModule({
                        getLegacyData: vi
                            .fn()
                            .mockResolvedValue(buildRawPayload({ reads })),
                    })

                    const error = await service.getLegacyData().catch(e => e)

                    expect(error).toBeInstanceOf(LegacyStoreReadError)
                    expect(error.reason).toBe('unknown')
                    expect(error.storeCandidates).toEqual([])
                },
            )

            test.each([
                ['negative', -1],
                ['fractional', 1.5],
            ])(
                'rejects with reason corrupt when the accounts count is %s',
                async (_label, count) => {
                    nativeModulesMock.LegacyMigration = createNativeModule({
                        getLegacyData: vi.fn().mockResolvedValue(
                            buildRawPayload({
                                reads: buildRawReads({
                                    accounts: bridgedRead(count),
                                }),
                            }),
                        ),
                    })

                    const error = await service.getLegacyData().catch(e => e)

                    expect(error).toBeInstanceOf(LegacyStoreReadError)
                    expect(error.reason).toBe('corrupt')
                },
            )

            test('summarises key reads by status and reason without any key material', async () => {
                const raw = buildRawPayload({
                    auth: {
                        pin: bridgedRead(
                            Buffer.from('482913').toString('base64'),
                        ),
                    },
                    accounts: [
                        buildRawAccount({ address: 'OK' }),
                        buildRawAccount({
                            address: 'LOCKED',
                            secretKey: bridgedFailed('locked'),
                        }),
                        buildRawAccount({
                            address: 'NONE',
                            secretKey: BRIDGED_ABSENT,
                        }),
                    ],
                })

                await decodeWith(raw)

                const summaryCall = loggerMock.debug.mock.calls.find(call =>
                    String(call[0]).includes('decoded'),
                )
                const summary = summaryCall![1] as Record<string, unknown>
                expect(summary.secretKeyReads).toEqual({
                    read: 1,
                    'failed:locked': 1,
                    absent: 1,
                })
                expect(summary.pinRead).toBe('read')
            })

            test('never logs key bytes, their encodings or the PIN digits', async () => {
                const keyBytes = new Uint8Array(64).fill(0xab)
                const keyB64 = Buffer.from(keyBytes).toString('base64')
                const keyHex = Buffer.from(keyBytes).toString('hex')
                const pinDigits = '482913'
                const raw = buildRawPayload({
                    auth: {
                        pin: bridgedRead(
                            Buffer.from(pinDigits).toString('base64'),
                        ),
                    },
                    accounts: [
                        buildRawAccount({ secretKey: bridgedRead(keyB64) }),
                    ],
                    hdWallets: [
                        {
                            walletId: 'W1',
                            name: null,
                            entropy: bridgedRead(keyB64),
                            keys: [
                                {
                                    address: 'K1',
                                    account: 0,
                                    change: 0,
                                    keyIndex: 0,
                                    derivationType: 32,
                                    privateKey: bridgedRead(keyB64),
                                },
                            ],
                        },
                    ],
                })

                await decodeWith(raw)

                const logged = JSON.stringify([
                    ...loggerMock.debug.mock.calls,
                    ...loggerMock.error.mock.calls,
                ])
                expect(logged).not.toContain(keyB64)
                expect(logged).not.toContain(keyHex)
                expect(logged).not.toContain(pinDigits)
            })
        })
    })

    describe('isMigrationComplete', () => {
        test('returns true when a valid sentinel is present', async () => {
            const value: MigrationSentinelValue = {
                completedAt: 1_700_000_000_000,
                sourcePlatform: 'android',
            }
            storage.setItem(MIGRATION_SENTINEL_KEY, JSON.stringify(value))

            expect(await service.isMigrationComplete()).toBe(true)
        })

        test('returns false when no sentinel is set', async () => {
            expect(await service.isMigrationComplete()).toBe(false)
        })

        test('returns false (and warns) for non-JSON sentinel', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'not-json')

            expect(await service.isMigrationComplete()).toBe(false)
            expect(loggerMock.debug).toHaveBeenCalledWith(
                expect.stringContaining('non-JSON sentinel'),
                expect.objectContaining({ raw: 'not-json' }),
            )
        })

        test('returns false (and warns) for sentinel with unknown sourcePlatform', async () => {
            storage.setItem(
                MIGRATION_SENTINEL_KEY,
                JSON.stringify({ completedAt: 0, sourcePlatform: 'web' }),
            )

            expect(await service.isMigrationComplete()).toBe(false)
            expect(loggerMock.debug).toHaveBeenCalledWith(
                expect.stringContaining('malformed sentinel value'),
                expect.objectContaining({
                    raw: expect.stringContaining('web'),
                }),
            )
        })
    })

    describe('markMigrationComplete', () => {
        test('writes a sentinel for ios', async () => {
            await service.markMigrationComplete('ios')

            const raw = storage.getItem(MIGRATION_SENTINEL_KEY)
            expect(raw).not.toBeNull()
            const parsed = JSON.parse(raw!) as MigrationSentinelValue
            expect(parsed.sourcePlatform).toBe('ios')
            expect(typeof parsed.completedAt).toBe('number')
        })

        test('writes a sentinel for android', async () => {
            await service.markMigrationComplete('android')

            const parsed = JSON.parse(
                storage.getItem(MIGRATION_SENTINEL_KEY)!,
            ) as MigrationSentinelValue
            expect(parsed.sourcePlatform).toBe('android')
        })
    })

    describe('clearMigrationComplete', () => {
        test('removes the sentinel', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            await service.clearMigrationComplete()
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBeNull()
        })
    })

    describe('getMigrationPlans', () => {
        test('returns [] when the native module is missing', async () => {
            expect(await service.getMigrationPlans()).toEqual([])
        })

        test('returns [] when the module does not implement getMigrationPlans', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getMigrationPlans: undefined,
            })
            expect(await service.getMigrationPlans()).toEqual([])
        })

        test('returns the native plans payload', async () => {
            const plans = [
                {
                    dbName: 'pera.db',
                    targetVersion: 3,
                    oldestSupported: 1,
                    readerImpact: 'low',
                    migrations: [],
                },
            ]
            nativeModulesMock.LegacyMigration = createNativeModule({
                getMigrationPlans: vi.fn().mockResolvedValue(plans),
            })

            expect(await service.getMigrationPlans()).toEqual(plans)
        })
    })

    describe('devTools.simulateLegacyDatabase', () => {
        const args = { dbName: 'pera.db', version: 3 }

        test('is a no-op when the native module is missing', async () => {
            await expect(
                service.devTools.simulateLegacyDatabase(args),
            ).resolves.toBeUndefined()
        })

        test('is a no-op when the method is unimplemented', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                simulateLegacyDatabase: undefined,
            })
            await expect(
                service.devTools.simulateLegacyDatabase(args),
            ).resolves.toBeUndefined()
        })

        test('forwards args and clears the sentinel', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            const module = createNativeModule()
            nativeModulesMock.LegacyMigration = module

            await service.devTools.simulateLegacyDatabase(args)

            expect(module.simulateLegacyDatabase).toHaveBeenCalledWith(args)
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBeNull()
        })
    })

    describe('devTools.simulatePreSixxAccounts', () => {
        test('is a no-op when the native module is missing', async () => {
            await expect(
                service.devTools.simulatePreSixxAccounts({
                    blobFault: 'none',
                }),
            ).resolves.toBeUndefined()
        })

        test('is a no-op when the method is unimplemented', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                simulatePreSixxAccounts: undefined,
            })
            await expect(
                service.devTools.simulatePreSixxAccounts({
                    blobFault: 'none',
                }),
            ).resolves.toBeUndefined()
        })

        test('forwards the blob fault to the native method and clears the sentinel', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            const module = createNativeModule()
            nativeModulesMock.LegacyMigration = module

            await service.devTools.simulatePreSixxAccounts({
                blobFault: 'partlyParseable',
            })

            expect(module.simulatePreSixxAccounts).toHaveBeenCalledWith({
                blobFault: 'partlyParseable',
            })
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBeNull()
        })
    })

    describe('resetLegacyData', () => {
        test('is a no-op when the native module is missing', async () => {
            await expect(service.resetLegacyData()).resolves.toBeUndefined()
        })

        test('is a no-op when the method is unimplemented', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                resetLegacyData: undefined,
            })
            await expect(service.resetLegacyData()).resolves.toBeUndefined()
        })

        test('calls the native method and clears the sentinel', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            const module = createNativeModule()
            nativeModulesMock.LegacyMigration = module

            await service.resetLegacyData()

            expect(module.resetLegacyData).toHaveBeenCalledOnce()
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBeNull()
        })

        test('keeps the sentinel when the native reset throws (DB drop must succeed first)', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            nativeModulesMock.LegacyMigration = createNativeModule({
                resetLegacyData: vi.fn().mockRejectedValue(new Error('boom')),
            })

            await expect(service.resetLegacyData()).rejects.toThrow('boom')
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('x')
        })
    })

    describe('wipeLegacyData', () => {
        const scope: LegacyWipeScope = {
            secrets: [
                { kind: 'account-key', address: 'ADDR' },
                { kind: 'hd-wallet', walletId: 'wallet-1' },
            ],
            storeLocations: ['appGroup'],
        }

        test('throws when the native module is missing, so nothing reads as wiped', async () => {
            await expect(
                service.wipeLegacyData(authorization(1), scope),
            ).rejects.toThrow()
        })

        test('throws when the native module predates the migrated wipe', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                wipeMigratedLegacyData: undefined,
            })

            await expect(
                service.wipeLegacyData(authorization(1), scope),
            ).rejects.toThrow()
        })

        test('hands native the proof count, the secrets and the stores it may delete', async () => {
            storage.setItem(MIGRATION_SENTINEL_KEY, 'x')
            storage.setItem(MIGRATION_STEPS_KEY, '{"accounts":2}')
            const module = createNativeModule()
            nativeModulesMock.LegacyMigration = module

            await service.wipeLegacyData(authorization(2), scope)

            expect(
                module.wipeMigratedLegacyData,
            ).toHaveBeenCalledExactlyOnceWith(2, scope.secrets, ['appGroup'])
            expect(module.resetLegacyData).not.toHaveBeenCalled()
            expect(storage.getItem(MIGRATION_SENTINEL_KEY)).toBe('x')
            expect(storage.getItem(MIGRATION_STEPS_KEY)).toBe('{"accounts":2}')
        })

        test('propagates a native wipe failure', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                wipeMigratedLegacyData: vi
                    .fn()
                    .mockRejectedValue(new Error('[Migration:wipe] keychain')),
            })

            await expect(
                service.wipeLegacyData(authorization(1), scope),
            ).rejects.toThrow('keychain')
        })

        test('names a native refusal of an unproven secret, so it is not retried as an I/O failure', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                wipeMigratedLegacyData: vi
                    .fn()
                    .mockRejectedValue(
                        new Error(
                            'Call has failed\n[Migration:wipe] unproven secret',
                        ),
                    ),
            })

            await expect(
                service.wipeLegacyData(authorization(1), scope),
            ).rejects.toBeInstanceOf(LegacyWipeOutOfScopeError)
        })
    })

    describe('wipeOrphanedLegacySecrets', () => {
        const secrets: LegacySecretRef[] = [
            { kind: 'account-key', address: 'ADDR' },
        ]

        test('reports nothing wiped when the native module is missing', async () => {
            await expect(
                service.wipeOrphanedLegacySecrets(authorization(1), secrets),
            ).resolves.toBe(false)
        })

        test('reports nothing wiped where the platform has no orphan wipe (Android)', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                wipeOrphanedLegacySecrets: undefined,
            })

            await expect(
                service.wipeOrphanedLegacySecrets(authorization(1), secrets),
            ).resolves.toBe(false)
        })

        test('hands native the proof count and exactly the secrets to delete, and returns what it reports', async () => {
            const module = createNativeModule({
                wipeOrphanedLegacySecrets: vi.fn().mockResolvedValue(true),
            })
            nativeModulesMock.LegacyMigration = module

            await expect(
                service.wipeOrphanedLegacySecrets(authorization(1), secrets),
            ).resolves.toBe(true)
            expect(
                module.wipeOrphanedLegacySecrets,
            ).toHaveBeenCalledExactlyOnceWith(1, secrets)
        })

        test('propagates a native wipe failure', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                wipeOrphanedLegacySecrets: vi
                    .fn()
                    .mockRejectedValue(new Error('[Migration:wipe] keychain')),
            })

            await expect(
                service.wipeOrphanedLegacySecrets(authorization(1), secrets),
            ).rejects.toThrow('keychain')
        })
    })

    describe('getOrphanedLegacySecrets', () => {
        const base64Of = (...bytes: number[]) =>
            btoa(String.fromCharCode(...bytes))

        test('reads nothing when the native module is missing or has no orphan read (Android)', async () => {
            await expect(service.getOrphanedLegacySecrets()).resolves.toEqual(
                readAbsent(),
            )

            nativeModulesMock.LegacyMigration = createNativeModule({
                getOrphanedLegacySecrets: undefined,
            })
            await expect(service.getOrphanedLegacySecrets()).resolves.toEqual(
                readAbsent(),
            )
        })

        test('decodes the keys and wallets it read, each secret with its own status', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getOrphanedLegacySecrets: vi.fn().mockResolvedValue({
                    status: 'read',
                    value: {
                        accountKeys: [
                            {
                                address: 'ADDR',
                                secretKey: {
                                    status: 'read',
                                    value: base64Of(1, 2, 3),
                                },
                            },
                        ],
                        hdWallets: [
                            {
                                walletId: 'wallet-1',
                                entropy: { status: 'absent' },
                                keys: [
                                    {
                                        address: 'HD1',
                                        privateKey: {
                                            status: 'failed',
                                            reason: 'locked',
                                        },
                                    },
                                ],
                            },
                        ],
                    },
                }),
            })

            await expect(service.getOrphanedLegacySecrets()).resolves.toEqual(
                readValue({
                    accountKeys: [
                        {
                            address: 'ADDR',
                            secretKey: readValue(new Uint8Array([1, 2, 3])),
                        },
                    ],
                    hdWallets: [
                        {
                            walletId: 'wallet-1',
                            entropy: readAbsent(),
                            keys: [
                                {
                                    address: 'HD1',
                                    privateKey: readFailed('locked'),
                                },
                            ],
                        },
                    ],
                }),
            )
        })

        test.each([
            ['absent', { status: 'absent' }, readAbsent()],
            [
                'failed',
                { status: 'failed', reason: 'locked' },
                readFailed('locked'),
            ],
            ['a bare value', { accountKeys: [] }, readFailed('unknown')],
            [
                'a malformed inventory',
                { status: 'read', value: { accountKeys: 'x', hdWallets: [] } },
                readFailed('corrupt'),
            ],
            [
                'a key with no address',
                {
                    status: 'read',
                    value: {
                        accountKeys: [{ secretKey: { status: 'absent' } }],
                        hdWallets: [],
                    },
                },
                readFailed('corrupt'),
            ],
        ])('maps %s onto a read result', async (_label, raw, expected) => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                getOrphanedLegacySecrets: vi.fn().mockResolvedValue(raw),
            })

            await expect(service.getOrphanedLegacySecrets()).resolves.toEqual(
                expected,
            )
        })
    })

    describe('devTools.simulateOrphanedLegacySecrets', () => {
        test('is a no-op where the platform has no fixture', async () => {
            nativeModulesMock.LegacyMigration = createNativeModule({
                simulateOrphanedLegacySecrets: undefined,
            })

            await expect(
                service.devTools.simulateOrphanedLegacySecrets(),
            ).resolves.toBeUndefined()
        })

        test('calls the native fixture writer', async () => {
            const module = createNativeModule()
            nativeModulesMock.LegacyMigration = module

            await service.devTools.simulateOrphanedLegacySecrets()

            expect(module.simulateOrphanedLegacySecrets).toHaveBeenCalledOnce()
        })
    })

    describe('step versions', () => {
        test('returns null when no step record exists', async () => {
            await expect(service.getCompletedStepVersions()).resolves.toBeNull()
        })

        test('round-trips a step-version record through key-value storage', async () => {
            await service.setCompletedStepVersions({
                accounts: 1,
                passkeys: 2,
            })
            await expect(service.getCompletedStepVersions()).resolves.toEqual({
                accounts: 1,
                passkeys: 2,
            })
        })

        test('ignores a malformed step record instead of throwing', async () => {
            storage.setItem(MIGRATION_STEPS_KEY, 'not-json{')
            await expect(service.getCompletedStepVersions()).resolves.toBeNull()
        })

        test('ignores a JSON array record (arrays are objects but not a version map)', async () => {
            storage.setItem(
                MIGRATION_STEPS_KEY,
                JSON.stringify(['accounts', 2]),
            )
            await expect(service.getCompletedStepVersions()).resolves.toBeNull()
        })
    })
})
