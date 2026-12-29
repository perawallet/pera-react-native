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

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { MigrationStepVersions } from '@perawallet/wallet-extension-platform'

const {
    accountsStoreMock,
    hydrationMock,
    keystoreMock,
    gateMock,
    wipeAllowedMock,
    passkeyEntries,
    reproduciblePasskeyIds,
} = vi.hoisted(() => ({
    reproduciblePasskeyIds: vi.fn(
        async (_passkeys: { credentialId: string }[]): Promise<string[]> => [],
    ),
    passkeyEntries: new Set<string>(),
    wipeAllowedMock: vi.fn(() => true),
    accountsStoreMock: {
        accounts: [] as WalletAccount[],
        preservedRecords: [] as { raw: string }[],
        isTrusted: true,
    },
    hydrationMock: {
        hasHydrated: vi.fn(() => true),
        finishListeners: [] as (() => void)[],
        onFinishHydration: vi.fn((listener: () => void) => {
            hydrationMock.finishListeners.push(listener)
            return vi.fn()
        }),
    },
    keystoreMock: {
        ids: new Set<string>(),
        parents: new Map<string, string>(),
        entropySeeds: new Set<string>(),
        passkeyIds: [] as string[],
        isReplacement: false,
    },
    gateMock: {
        legacyWipeBlock: null as {
            versions: MigrationStepVersions
            addresses: string[]
            unprovenAddresses?: string[]
            passkeys?: { credentialId: string; address: string }[]
        } | null,
        setLegacyWipeBlock: vi.fn(),
        removedAccountAddresses: [] as string[],
        removedKeyAddresses: [] as string[],
        removedPasskeyIds: [] as string[],
        recordRemovedPasskey: vi.fn((id: string) => {
            gateMock.removedPasskeyIds.push(id)
        }),
        arePasskeyRemovalsRecorded: true,
        markPasskeyRemovalsRecorded: vi.fn(() => {
            gateMock.arePasskeyRemovalsRecorded = true
        }),
        legacyImportResults: {} as Record<string, string>,
        stepsWithoutData: {} as MigrationStepVersions,
    },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: {
        getState: () => accountsStoreMock,
        persist: hydrationMock,
    },
    isAccountsStoreTrustedForDeletion: () => accountsStoreMock.isTrusted,
    isNamedByPreservedRecord: (value: string, records: { raw: string }[]) =>
        records.some(({ raw }) => raw.includes(JSON.stringify(value))),
    chainAccountOf: (account: WalletAccount, chainId: string) =>
        account.chains[chainId as 'algorand'],
    hdIndexOf: ({ custody }: WalletAccount) =>
        custody.kind === 'local' && custody.seed === 'bip39'
            ? custody.hd
            : undefined,
    isWatchAccount: (account: { custody?: { kind?: string } }) =>
        account.custody?.kind === 'watch',
}))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    hasSecret: (id: string) => keystoreMock.ids.has(id),
    getSecretMetadata: (id: string) => {
        const parentKeyId = keystoreMock.parents.get(id)
        return parentKeyId ? { parentKeyId } : {}
    },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystore: () => ({ ready: Promise.resolve() }),
    isReplacementKeystore: () => keystoreMock.isReplacement,
    getKeystoreStore: () => ({
        state: {
            keys: [
                ...[...keystoreMock.entropySeeds].map(seedId => ({
                    id: `entropy-${seedId}`,
                    type: 'secret-key',
                    metadata: { parentKeyId: seedId, entropyKey: true },
                })),
                ...keystoreMock.passkeyIds.map(id => ({ id })),
            ],
        },
    }),
    getProvider: () => ({ deviceInfo: { getDevicePlatform: () => 'ios' } }),
}))

vi.mock('@perawallet/wallet-core-passkeys', () => ({
    nativePasskeyEntryExists: (id: string) => passkeyEntries.has(id),
    createNativePasskeyWriter: vi.fn(),
}))

vi.mock('../migratePasskeys', async importOriginal => ({
    ...(await importOriginal<object>()),
    reproduciblePasskeyIds,
}))

vi.mock('../isLegacyWipeAllowed', () => ({
    isLegacyWipeAllowed: wipeAllowedMock,
}))

vi.mock('../../store', () => ({
    useMigrationGateStore: { getState: () => gateMock },
}))

import type {
    LegacyAccount,
    LegacyMigrationData,
    LegacyPasskey,
    LegacySecretInventory,
    MigrationService,
} from '@perawallet/wallet-extension-platform'
import {
    LegacyStoreReadError,
    LegacyWipeOutOfScopeError,
} from '@perawallet/wallet-extension-platform'
import { createLegacyReadReport } from '@perawallet/wallet-extension-platform/test-utils'
import {
    isRead,
    readAbsent,
    readFailed,
    readValue,
    setMigrationOutcomeSink,
    toUrlSafeBase64,
    type ReadResult,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { migrationChainAdapters } from '../../chain-adapter'
import { MIGRATION_STEP_TARGET_VERSIONS } from '../stepVersions'
import { wipeMigratedLegacyData } from '../wipeMigratedLegacyData'

const KEY = new Uint8Array(32).fill(1)
const ENTROPY = new Uint8Array(32).fill(5)

const isZeroed = (read: ReadResult<Uint8Array>): boolean =>
    isRead(read) && read.value.every(b => b === 0)

const legacyAccount = (overrides: Partial<LegacyAccount> = {}): LegacyAccount =>
    ({
        address: 'ADDR',
        secretKey: readValue(Uint8Array.from(KEY)),
        hdSeedId: null,
        ...overrides,
    }) as LegacyAccount

const legacyData = (
    overrides: Partial<LegacyMigrationData> = {},
): LegacyMigrationData => {
    const accounts = overrides.accounts ?? [legacyAccount()]
    const undecodableAccounts = overrides.undecodableAccounts ?? []
    return {
        auth: { pin: readValue(new Uint8Array(6).fill(9)) },
        hdSeeds: [],
        passkeys: [],
        ...overrides,
        accounts,
        undecodableAccounts,
        reads:
            overrides.reads === undefined
                ? createLegacyReadReport(
                      'ios',
                      readValue(accounts.length + undecodableAccounts.length),
                  )
                : overrides.reads,
    } as unknown as LegacyMigrationData
}

const localAccount = (address: string): WalletAccount => ({
    id: `id-${address}`,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const hdAccount = (address: string): WalletAccount =>
    ({
        ...localAccount(address),
        custody: { kind: 'local', seed: 'bip39' },
    }) as WalletAccount

const watchAccount = (address: string): WalletAccount => ({
    id: `id-${address}`,
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

const hdWallet = (walletId: string, addresses: string[]) => ({
    walletId,
    name: null,
    entropy: readValue(Uint8Array.from(ENTROPY)),
    keys: addresses.map(address => ({
        address,
        privateKey: readValue(new Uint8Array(32).fill(7)),
    })),
})

const sink = vi.fn<(event: MigrationOutcomeEvent) => void>()

type Result = Pick<MigrationOutcomeEvent, 'outcome'> & { reason?: string }

const wipeEvent = (
    result: Result,
    counts?: Record<string, number>,
    id = 'legacy-wipe/store',
) => ({
    mechanism: 'legacy-wipe',
    migrationId: id,
    operation: 'run',
    ...result,
    ...(counts ? { counts } : {}),
})

const events = (operation: string) =>
    sink.mock.calls
        .map(([event]) => event)
        .filter(event => event.operation === operation)
const reported = () => events('run')

const replacements = new Map<string, ReadResult<Uint8Array>>()

const buildService = (
    overrides: {
        hasLegacyData?: boolean
        orphans?: ReadResult<LegacySecretInventory>
        stepVersions?: MigrationStepVersions
        data?: LegacyMigrationData
    } = {},
) => {
    const data = overrides.data ?? legacyData()
    return {
        data,
        service: {
            hasLegacyData: vi
                .fn()
                .mockResolvedValue(overrides.hasLegacyData ?? true),
            getLegacyData: vi.fn().mockResolvedValue(data),
            getCompletedStepVersions: vi
                .fn()
                .mockResolvedValue(
                    overrides.stepVersions ?? MIGRATION_STEP_TARGET_VERSIONS,
                ),
            isMigrationComplete: vi.fn().mockResolvedValue(true),
            wipeLegacyData: vi.fn().mockResolvedValue(undefined),
            getOrphanedLegacySecrets: vi
                .fn()
                .mockResolvedValue(overrides.orphans ?? readAbsent()),
            wipeOrphanedLegacySecrets: vi.fn().mockResolvedValue(true),
        } as unknown as MigrationService,
    }
}

const WALLET_ENTROPY_SEED = 'seed-1'

describe('wipeMigratedLegacyData', () => {
    beforeEach(() => {
        // Drains anything reported while unbound, then binds this test's sink.
        setMigrationOutcomeSink(vi.fn())
        sink.mockReset()
        setMigrationOutcomeSink(sink)
        wipeAllowedMock.mockReturnValue(true)
        accountsStoreMock.accounts = [localAccount('ADDR')]
        accountsStoreMock.preservedRecords = []
        accountsStoreMock.isTrusted = true
        hydrationMock.hasHydrated.mockReturnValue(true)
        keystoreMock.ids = new Set(['kp-ADDR'])
        keystoreMock.parents = new Map()
        keystoreMock.entropySeeds = new Set()
        keystoreMock.passkeyIds = []
        keystoreMock.isReplacement = false
        passkeyEntries.clear()
        gateMock.arePasskeyRemovalsRecorded = true
        reproduciblePasskeyIds.mockReset().mockResolvedValue([])
        gateMock.legacyWipeBlock = null
        gateMock.setLegacyWipeBlock.mockClear()
        gateMock.removedAccountAddresses = []
        gateMock.removedKeyAddresses = []
        gateMock.removedPasskeyIds = []
        gateMock.legacyImportResults = { ADDR: 'carried-over-with-key' }
        gateMock.stepsWithoutData = {}
        replacements.clear()
        replacements.set('kp-ADDR', readValue(Uint8Array.from(KEY)))
        migrationChainAdapters.reset()
        migrationChainAdapters.register({
            chainId: 'algorand',
            migrateAccount: vi.fn(),
            isKeylessAccount: vi.fn(),
            classifyAccountRoute: vi.fn(),
            recordLegacyAuthority: vi.fn(),
            legacyPreferenceFlags: () => ({}),
            legacySecretProof: (copy, signingKeyId) => ({
                kind: copy.kind === 'account-key' ? 'signing-key' : 'seed',
                source: async () => readValue(Uint8Array.from(copy.bytes)),
                replacement: async () => {
                    const held = replacements.get(signingKeyId) ?? readAbsent()
                    return isRead(held)
                        ? readValue(Uint8Array.from(held.value))
                        : held
                },
            }),
        })
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    it('deletes nothing while the flag is off, with or without a legacy store', async () => {
        wipeAllowedMock.mockReturnValue(false)
        const withData = buildService()
        const orphans = buildService({
            hasLegacyData: false,
            orphans: readValue({ accountKeys: [], hdWallets: [] }),
        })

        expect(await wipeMigratedLegacyData(withData.service, 'algorand')).toBe(
            'disabled',
        )
        expect(await wipeMigratedLegacyData(orphans.service, 'algorand')).toBe(
            'disabled',
        )
        expect(withData.service.wipeLegacyData).not.toHaveBeenCalled()
        expect(orphans.service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
        expect(withData.service.getLegacyData).not.toHaveBeenCalled()
        expect(orphans.service.getOrphanedLegacySecrets).not.toHaveBeenCalled()
        expect(reported()).toEqual(
            Array.from({ length: 2 }, () =>
                wipeEvent({ outcome: 'skipped', reason: 'flag-off' }),
            ),
        )
    })

    describe('the store, once every account is imported and proven', () => {
        it('deletes through the gate with one proof per secret, and only the stores the read covered', async () => {
            const { service, data } = buildService()

            const outcome = await wipeMigratedLegacyData(service, 'algorand')

            expect(outcome).toBe('wiped')
            expect(service.wipeLegacyData).toHaveBeenCalledOnce()
            const [authorization, scope] = vi.mocked(service.wipeLegacyData)
                .mock.calls[0]
            expect(authorization.proved).toBe(1)
            expect(scope).toEqual({
                secrets: [{ kind: 'account-key', address: 'ADDR' }],
                storeLocations: ['appGroup'],
            })
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith(null)
            expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
            expect(isZeroed(data.auth.pin)).toBe(true)
            expect(events('delete')).toEqual([
                expect.objectContaining({
                    migrationId: 'legacy-wipe/store',
                    outcome: 'applied',
                }),
            ])
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'applied' },
                    { seen: 1, changed: 1, skipped: 0 },
                ),
            ])
        })

        it('passes no store location for an Android payload', async () => {
            const { service } = buildService({
                data: legacyData({
                    reads: createLegacyReadReport('android', readValue(1)),
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
            expect(
                vi.mocked(service.wipeLegacyData).mock.calls[0][1],
            ).toMatchObject({ storeLocations: [] })
        })

        it('deletes an HD wallet under one seed proof, with its entropy and address keys in scope', async () => {
            accountsStoreMock.accounts = [hdAccount('ADDR'), hdAccount('ADDR2')]
            keystoreMock.ids = new Set(['kp-ADDR', 'kp-ADDR2', 'seed-1'])
            keystoreMock.parents = new Map([
                ['kp-ADDR', 'seed-1'],
                ['kp-ADDR2', 'seed-1'],
            ])
            keystoreMock.entropySeeds = new Set([WALLET_ENTROPY_SEED])
            gateMock.legacyImportResults = {
                ADDR: 'carried-over-with-key',
                ADDR2: 'carried-over-with-key',
            }
            replacements.set('kp-ADDR', readValue(Uint8Array.from(ENTROPY)))
            const { service } = buildService({
                data: legacyData({
                    accounts: [
                        legacyAccount({
                            secretKey: readAbsent(),
                            hdSeedId: 'wallet-1',
                        }),
                        legacyAccount({
                            address: 'ADDR2',
                            secretKey: readAbsent(),
                            hdSeedId: 'wallet-1',
                        }),
                    ],
                    hdSeeds: [hdWallet('wallet-1', ['ADDR', 'ADDR2'])],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
            const [authorization, scope] = vi.mocked(service.wipeLegacyData)
                .mock.calls[0]
            expect(authorization.proved).toBe(1)
            expect(scope.secrets).toEqual([
                { kind: 'hd-wallet', walletId: 'wallet-1' },
                {
                    kind: 'hd-address-key',
                    walletId: 'wallet-1',
                    address: 'ADDR',
                },
                {
                    kind: 'hd-address-key',
                    walletId: 'wallet-1',
                    address: 'ADDR2',
                },
            ])
        })

        it('wipes with no proof when the user removed the key-bearing account themselves', async () => {
            accountsStoreMock.accounts = []
            gateMock.removedKeyAddresses = ['ADDR']
            gateMock.legacyImportResults = {}
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
            const [authorization, scope] = vi.mocked(service.wipeLegacyData)
                .mock.calls[0]
            expect(authorization.proved).toBe(0)
            expect(scope.secrets).toEqual([
                { kind: 'account-key', address: 'ADDR' },
            ])
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'applied' },
                    { seen: 1, changed: 0, skipped: 1 },
                ),
            ])
        })

        it('lifts a remembered refusal once the user removed the account', async () => {
            accountsStoreMock.accounts = []
            gateMock.legacyWipeBlock = {
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: ['ADDR'],
            }
            gateMock.removedKeyAddresses = ['ADDR']
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })

        it('does not need a legacy key after a confirmed key removal and watch-only re-add', async () => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            gateMock.removedKeyAddresses = ['ADDR']
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })

        it('keeps the legacy key of a removed address a preserved record names', async () => {
            accountsStoreMock.accounts = []
            accountsStoreMock.preservedRecords = [
                { raw: JSON.stringify({ address: 'ADDR' }) },
            ]
            gateMock.removedKeyAddresses = ['ADDR']
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keyed-account-removed',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })

        it('wipes with proved 0 when a keyless account is held as watch and its import was recorded', async () => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            gateMock.legacyImportResults = { ADDR: 'carried-over-without-key' }
            const { service } = buildService({
                data: legacyData({
                    accounts: [legacyAccount({ secretKey: readAbsent() })],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
            expect(
                vi.mocked(service.wipeLegacyData).mock.calls[0][0].proved,
            ).toBe(0)
        })

        it('wipes although the WalletConnect history, which nothing imports, could not be read', async () => {
            const { service } = buildService({
                data: legacyData({
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        walletConnectHistory: readFailed('corrupt'),
                    },
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })

        it('wipes an empty store only when the read found no store at all', async () => {
            const empty = buildService({
                data: legacyData({
                    accounts: [],
                    reads: createLegacyReadReport('ios', readAbsent()),
                }),
            })
            const unproven = buildService({
                data: legacyData({
                    accounts: [],
                    reads: createLegacyReadReport('ios', readValue(0)),
                }),
            })

            expect(
                await wipeMigratedLegacyData(empty.service, 'algorand'),
            ).toBe('wiped')
            expect(
                vi.mocked(empty.service.wipeLegacyData).mock.calls[0][0].proved,
            ).toBe(0)
            expect(
                await wipeMigratedLegacyData(unproven.service, 'algorand'),
            ).toBe('store-unread')
            expect(unproven.service.wipeLegacyData).not.toHaveBeenCalled()
        })
    })

    describe('a read that may have missed a key', () => {
        it.each([
            ['locked', readFailed('locked')],
            ['corrupt', readFailed('corrupt')],
            ['empty', readValue(new Uint8Array(0))],
        ])(
            'wipes nothing and remembers nothing when one key reads %s',
            async (_label, secretKey) => {
                const { service, data } = buildService({
                    data: legacyData({
                        accounts: [
                            legacyAccount({ address: 'OTHER' }),
                            legacyAccount({ secretKey }),
                        ],
                    }),
                })
                accountsStoreMock.accounts = [
                    localAccount('ADDR'),
                    localAccount('OTHER'),
                ]
                keystoreMock.ids.add('kp-OTHER')
                replacements.set('kp-OTHER', readValue(Uint8Array.from(KEY)))
                gateMock.legacyImportResults = {
                    ADDR: 'carried-over-with-key',
                    OTHER: 'carried-over-with-key',
                }

                expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                    'keys-unread',
                )
                expect(service.wipeLegacyData).not.toHaveBeenCalled()
                expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
                expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
                expect(reported()).toEqual([
                    wipeEvent(
                        { outcome: 'refused', reason: 'source-unread' },
                        { seen: 2 },
                    ),
                ])
            },
        )

        it('wipes nothing for an HD wallet whose entropy is gone but whose address keys read', async () => {
            const wallet = hdWallet('wallet-1', ['ADDR'])
            const { service } = buildService({
                data: legacyData({
                    accounts: [
                        legacyAccount({
                            secretKey: readAbsent(),
                            hdSeedId: 'wallet-1',
                        }),
                    ],
                    hdSeeds: [{ ...wallet, entropy: readAbsent() }],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-unread',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })

        it('wipes nothing for an HD account that its wallet does not list', async () => {
            const { service } = buildService({
                data: legacyData({
                    accounts: [
                        legacyAccount({
                            secretKey: readAbsent(),
                            hdSeedId: 'wallet-1',
                        }),
                    ],
                    hdSeeds: [],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-unread',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })

        it('wipes nothing when the store read throws, and retries next launch', async () => {
            const { service } = buildService()
            vi.mocked(service.getLegacyData).mockRejectedValue(
                new LegacyStoreReadError('locked'),
            )

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'store-unread',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'refused', reason: 'source-unread' }),
            ])
        })

        it.each([
            ['no read report', { reads: null }, false],
            [
                'passkeys that could not be read',
                {
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        passkeys: readFailed('corrupt'),
                    },
                },
                true,
            ],
            [
                'WalletConnect sessions that could not be read',
                {
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        walletConnectV1: readFailed('corrupt'),
                    },
                },
                true,
            ],
            [
                'a store that could not be read',
                {
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        storeCandidates: [
                            {
                                location: 'sandbox' as const,
                                accountCount: readFailed('unavailable'),
                            },
                        ],
                    },
                },
                false,
            ],
            [
                'an Android database that could not be read',
                {
                    reads: {
                        ...createLegacyReadReport('android', readValue(1)),
                        android: {
                            databases: [
                                {
                                    dbName: 'algorand-db',
                                    schemaVersion: readFailed('corrupt'),
                                },
                            ],
                            preSixxAccounts: readAbsent(),
                            notificationFilters: readValue(0),
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    },
                },
                true,
            ],
            [
                'an Android pre-6 blob that could not be read',
                {
                    reads: {
                        ...createLegacyReadReport('android', readValue(1)),
                        android: {
                            databases: [],
                            preSixxAccounts: readFailed('undecryptable'),
                            notificationFilters: readValue(0),
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    },
                },
                true,
            ],
            [
                'Android rows the reader skipped',
                {
                    reads: {
                        ...createLegacyReadReport('android', readValue(1)),
                        android: {
                            databases: [],
                            preSixxAccounts: readAbsent(),
                            notificationFilters: readValue(0),
                            skippedAccountRows: {
                                addressDatabase: 1,
                                hdSeeds: 0,
                                preSixxBlob: 0,
                            },
                        },
                    },
                },
                true,
            ],
            [
                'a pre-6 key the import left out',
                {
                    reads: {
                        ...createLegacyReadReport('android', readValue(1)),
                        android: {
                            databases: [],
                            preSixxAccounts: readValue(1),
                            notificationFilters: readValue(0),
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 1,
                            },
                        },
                    },
                },
                true,
            ],
            [
                'a source that never reads next to one that may later',
                {
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        contacts: readFailed('corrupt'),
                        walletConnectV1: readFailed('locked'),
                    },
                },
                false,
            ],
            [
                'a pre-6 key left out while the current one reads locked',
                {
                    accounts: [
                        legacyAccount({ secretKey: readFailed('locked') }),
                    ],
                    reads: {
                        ...createLegacyReadReport('android', readValue(1)),
                        android: {
                            databases: [],
                            preSixxAccounts: readValue(1),
                            notificationFilters: readValue(0),
                            skippedAccountRows: {
                                addressDatabase: 0,
                                hdSeeds: 0,
                                preSixxBlob: 1,
                            },
                        },
                    },
                },
                false,
            ],
            [
                'an account list that came back empty',
                {
                    accounts: [],
                    reads: createLegacyReadReport('ios', readValue(0)),
                },
                false,
            ],
        ])(
            'wipes nothing for %s, and remembers it only when no retry can read it',
            async (
                _label,
                overrides: Partial<LegacyMigrationData>,
                isRemembered,
            ) => {
                const { service } = buildService({
                    data: legacyData(overrides),
                })

                expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                    'store-unread',
                )
                expect(service.wipeLegacyData).not.toHaveBeenCalled()
                expect(gateMock.setLegacyWipeBlock.mock.calls).toEqual(
                    isRemembered
                        ? [
                              [
                                  {
                                      versions: MIGRATION_STEP_TARGET_VERSIONS,
                                      addresses: [],
                                      unprovenAddresses: [],
                                  },
                              ],
                          ]
                        : [],
                )
            },
        )

        it('does not read the secrets a second time for a source no retry can read', async () => {
            gateMock.setLegacyWipeBlock.mockImplementationOnce(block => {
                gateMock.legacyWipeBlock = block
            })
            const { service } = buildService({
                data: legacyData({
                    reads: {
                        ...createLegacyReadReport('ios', readValue(1)),
                        contacts: readFailed('corrupt'),
                    },
                }),
            })
            await wipeMigratedLegacyData(service, 'algorand')

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )
            expect(service.getLegacyData).toHaveBeenCalledOnce()
        })

        it('keeps and remembers the refusal while an account could not be decoded', async () => {
            const { service, data } = buildService({
                data: legacyData({
                    undecodableAccounts: [
                        { address: 'BAD', name: 'Bad', error: 'boom' },
                    ],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'undecodable-accounts',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: [],
                unprovenAddresses: [],
            })
            expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'source-unread' },
                    { seen: 2, refused: 1 },
                ),
            ])
        })
    })

    describe('passkeys the import skipped', () => {
        const IMPORTED_ID = Buffer.alloc(32, 1).toString('base64')
        const SKIPPED_ID = Buffer.alloc(32, 2).toString('base64')
        const passkey = (
            overrides: Partial<LegacyPasskey> = {},
        ): LegacyPasskey => ({
            credentialId: SKIPPED_ID,
            address: 'ADDR',
            siteUrl: 'webauthn.io',
            siteName: null,
            userName: 'user',
            userDisplayName: null,
            lastUsedAtMs: null,
            ...overrides,
        })
        const wipeWith = async (
            passkeys: LegacyPasskey[],
            data: Partial<LegacyMigrationData> = {
                accounts: [
                    legacyAccount({
                        secretKey: readAbsent(),
                        hdSeedId: 'wallet-1',
                    }),
                ],
                hdSeeds: [hdWallet('wallet-1', ['ADDR'])],
            },
        ) => {
            const { service } = buildService({
                data: legacyData({ ...data, passkeys }),
            })
            const outcome = await wipeMigratedLegacyData(service, 'algorand')
            return { service, outcome }
        }

        beforeEach(() => {
            passkeyEntries.add(IMPORTED_ID)
            accountsStoreMock.accounts = [hdAccount('ADDR')]
            keystoreMock.ids = new Set(['kp-ADDR', WALLET_ENTROPY_SEED])
            keystoreMock.parents = new Map([['kp-ADDR', WALLET_ENTROPY_SEED]])
            keystoreMock.entropySeeds = new Set([WALLET_ENTROPY_SEED])
            replacements.set('kp-ADDR', readValue(Uint8Array.from(ENTROPY)))
        })

        it('keeps the store and remembers the refusal when one of them is not on this device', async () => {
            const { service, outcome } = await wipeWith([
                passkey({ credentialId: IMPORTED_ID }),
                passkey(),
                passkey({ userName: null }),
            ])

            expect(outcome).toBe('passkeys-not-imported')
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: [],
                unprovenAddresses: [],
                passkeys: [{ credentialId: SKIPPED_ID, address: 'ADDR' }],
            })
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'no-replacement' },
                    { seen: 1, refused: 1 },
                ),
            ])
        })

        it.each([
            ['is imported', { credentialId: IMPORTED_ID }],
            ['names no user', { userName: null }],
            ['names no site', { siteUrl: '' }],
            ['has an unreadable credential id', { credentialId: '!' }],
            ['belongs to no Pera 6 account', { address: 'GONE' }],
        ])('wipes when every other one %s', async (_label, overrides) => {
            const { outcome } = await wipeWith([
                passkey({ credentialId: IMPORTED_ID }),
                passkey(overrides),
            ])

            expect(outcome).toBe('wiped')
        })

        describe('on an account Pera 6 held no HD seed for', () => {
            const standard = { accounts: [legacyAccount()] }

            beforeEach(() => {
                replacements.set('kp-ADDR', readValue(Uint8Array.from(KEY)))
            })

            it('wipes, since nothing can derive it', async () => {
                accountsStoreMock.accounts = [localAccount('ADDR')]

                expect((await wipeWith([passkey()], standard)).outcome).toBe(
                    'wiped',
                )
            })

            it('keeps the store when the account has a seed here now', async () => {
                accountsStoreMock.accounts = [
                    {
                        ...localAccount('ADDR'),
                        custody: {
                            kind: 'local',
                            seed: 'bip39',
                            hd: { account: 0, keyIndex: 0 },
                        },
                    },
                ]

                expect((await wipeWith([passkey()], standard)).outcome).toBe(
                    'passkeys-not-imported',
                )
            })
        })

        it('wipes when the user removed the account that owns it', async () => {
            accountsStoreMock.accounts = []
            gateMock.removedKeyAddresses = ['ADDR']

            expect((await wipeWith([passkey()])).outcome).toBe('wiped')
        })

        it('wipes when the user removed the passkey itself', async () => {
            gateMock.removedPasskeyIds = [toUrlSafeBase64(SKIPPED_ID)]

            expect((await wipeWith([passkey()])).outcome).toBe('wiped')
        })

        it('derives nothing where removals were recorded all along', async () => {
            expect((await wipeWith([passkey()])).outcome).toBe(
                'passkeys-not-imported',
            )
            expect(reproduciblePasskeyIds).not.toHaveBeenCalled()
        })

        describe('imported before removals were recorded', () => {
            beforeEach(() => {
                gateMock.arePasskeyRemovalsRecorded = false
                reproduciblePasskeyIds.mockImplementation(async passkeys =>
                    passkeys.map(each => each.credentialId),
                )
            })

            it('wipes when the import could have written the missing one, so the user removed it', async () => {
                expect((await wipeWith([passkey()])).outcome).toBe('wiped')
                expect(gateMock.removedPasskeyIds).toEqual([
                    toUrlSafeBase64(SKIPPED_ID),
                ])
                expect(gateMock.arePasskeyRemovalsRecorded).toBe(true)
            })

            it('keeps the store when the keystore was replaced, which lost the passkeys', async () => {
                keystoreMock.isReplacement = true

                expect((await wipeWith([passkey()])).outcome).toBe(
                    'passkeys-not-imported',
                )
                expect(reproduciblePasskeyIds).not.toHaveBeenCalled()
                expect(gateMock.removedPasskeyIds).toEqual([])
                expect(gateMock.arePasskeyRemovalsRecorded).toBe(false)
            })

            it('keeps the store, and derives only once, when it could not', async () => {
                reproduciblePasskeyIds.mockResolvedValue([])

                expect((await wipeWith([passkey()])).outcome).toBe(
                    'passkeys-not-imported',
                )
                await wipeWith([passkey()])

                expect(reproduciblePasskeyIds).toHaveBeenCalledOnce()
                expect(gateMock.removedPasskeyIds).toEqual([])
            })

            it('keeps the store and tries again next launch when the derivation fails', async () => {
                reproduciblePasskeyIds.mockRejectedValueOnce(
                    new Error('keystore locked'),
                )

                const { service, outcome } = await wipeWith([passkey()])

                expect(outcome).toBe('failed')
                expect(service.wipeLegacyData).not.toHaveBeenCalled()
                expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
                expect(gateMock.arePasskeyRemovalsRecorded).toBe(false)
            })

            it.each([
                [
                    'its account was removed and came back, so the import may have run without it',
                    () => {
                        gateMock.removedAccountAddresses = ['ADDR']
                    },
                ],
                [
                    'its account was imported without the key',
                    () => {
                        gateMock.legacyImportResults = {
                            ADDR: 'carried-over-without-key',
                        }
                    },
                ],
                [
                    'the keystore still lists it',
                    () => {
                        keystoreMock.passkeyIds = [SKIPPED_ID]
                    },
                ],
            ])('keeps the store when %s', async (_label, arrange) => {
                arrange()

                expect((await wipeWith([passkey()])).outcome).toBe(
                    'passkeys-not-imported',
                )
                expect(gateMock.removedPasskeyIds).toEqual([])
            })
        })

        describe('once the refusal is remembered', () => {
            const OTHER_ID = Buffer.alloc(32, 0xff).toString('base64')

            beforeEach(() => {
                gateMock.legacyWipeBlock = {
                    versions: MIGRATION_STEP_TARGET_VERSIONS,
                    addresses: [],
                    unprovenAddresses: [],
                    passkeys: [
                        { credentialId: SKIPPED_ID, address: 'ADDR' },
                        { credentialId: OTHER_ID, address: 'ADDR' },
                    ],
                }
            })

            const passkeys = [passkey(), passkey({ credentialId: OTHER_ID })]

            it('stays blocked without reading Pera 6 data while one is still missing', async () => {
                passkeyEntries.add(SKIPPED_ID)

                const { service, outcome } = await wipeWith(passkeys)

                expect(outcome).toBe('still-blocked')
                expect(service.getLegacyData).not.toHaveBeenCalled()
            })

            it('wipes once one is imported and the user removed the other', async () => {
                passkeyEntries.add(SKIPPED_ID)
                gateMock.removedPasskeyIds = [toUrlSafeBase64(OTHER_ID)]

                expect((await wipeWith(passkeys)).outcome).toBe('wiped')
            })

            it('wipes once the user removed the account that owns them', async () => {
                accountsStoreMock.accounts = []
                gateMock.removedKeyAddresses = ['ADDR']

                expect((await wipeWith(passkeys)).outcome).toBe('wiped')
            })
        })

        it('keeps the store when the removed account is back', async () => {
            gateMock.removedKeyAddresses = ['ADDR']

            expect((await wipeWith([passkey()])).outcome).toBe(
                'passkeys-not-imported',
            )
        })
    })

    describe('an account the import has not proven', () => {
        it.each([
            ['has no import result', {} as Record<string, string>],
            ['failed to import', { ADDR: 'failed' }],
        ])(
            'keeps and remembers the refusal for a keyless account that %s',
            async (_label, results) => {
                accountsStoreMock.accounts = [watchAccount('ADDR')]
                gateMock.legacyImportResults = results
                const { service } = buildService({
                    data: legacyData({
                        accounts: [legacyAccount({ secretKey: readAbsent() })],
                    }),
                })

                expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                    'import-not-proven',
                )
                expect(service.wipeLegacyData).not.toHaveBeenCalled()
                expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                    versions: MIGRATION_STEP_TARGET_VERSIONS,
                    addresses: [],
                    unprovenAddresses: ['ADDR'],
                })
                expect(reported()).toEqual([
                    wipeEvent(
                        { outcome: 'refused', reason: 'no-replacement' },
                        { seen: 1, refused: 1 },
                    ),
                ])
            },
        )

        it('keeps the store when a held key was never recorded as carried over', async () => {
            gateMock.legacyImportResults = { ADDR: 'carried-over-without-key' }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'import-not-proven',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })

        it('keeps the store and remembers the refusal when a key-bearing account was removed', async () => {
            accountsStoreMock.accounts = []
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keyed-account-removed',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: ['ADDR'],
            })
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'no-replacement' },
                    { seen: 1, refused: 1 },
                ),
            ])
        })

        it('retains the legacy key when a removed account had no confirmed local key', async () => {
            accountsStoreMock.accounts = []
            gateMock.removedAccountAddresses = ['ADDR']
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keyed-account-removed',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })

        it('keeps and remembers the refusal while the key is held only as watch', async () => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-held-as-watch',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: ['ADDR'],
            })
        })

        it('keeps and remembers the refusal when the keystore lacks the account key', async () => {
            keystoreMock.ids = new Set()
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-missing-from-keystore',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: ['ADDR'],
            })
        })

        it('keeps the store when an HD seed is held without its entropy record', async () => {
            accountsStoreMock.accounts = [hdAccount('ADDR')]
            keystoreMock.ids.add('seed-1')
            keystoreMock.parents = new Map([['kp-ADDR', 'seed-1']])
            const { service } = buildService({
                data: legacyData({
                    accounts: [
                        legacyAccount({
                            secretKey: readAbsent(),
                            hdSeedId: 'wallet-1',
                        }),
                    ],
                    hdSeeds: [hdWallet('wallet-1', ['ADDR'])],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-missing-from-keystore',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
        })
    })

    describe('the gate', () => {
        it('refuses and remembers a key that derives something else', async () => {
            replacements.set('kp-ADDR', readValue(new Uint8Array(32).fill(2)))
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'gate-refused',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: [],
            })
            expect(events('delete')).toEqual([
                expect.objectContaining({
                    outcome: 'refused',
                    reason: 'mismatch',
                }),
            ])
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'mismatch' },
                    { seen: 1, refused: 1 },
                ),
            ])
        })

        it('refuses and remembers a key the keystore has no replacement for', async () => {
            replacements.set('kp-ADDR', readAbsent())
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'gate-refused',
            )
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledOnce()
        })

        it('refuses without remembering when the replacement could not be unsealed', async () => {
            replacements.set('kp-ADDR', readFailed('locked'))
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'gate-refused',
            )
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'replacement-unread' },
                    { seen: 1, refused: 1 },
                ),
            ])
        })

        it('refuses and remembers when native finds a secret outside the proven scope', async () => {
            const { service } = buildService()
            vi.mocked(service.wipeLegacyData).mockRejectedValue(
                new LegacyWipeOutOfScopeError(),
            )

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'unscoped-secrets',
            )
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: [],
            })
            expect(reported().at(-1)).toEqual(
                wipeEvent(
                    { outcome: 'refused', reason: 'no-replacement' },
                    { seen: 1, refused: 1 },
                ),
            )
        })

        it('reports a failed delete without throwing and retries it next launch', async () => {
            const { service } = buildService()
            vi.mocked(service.wipeLegacyData).mockRejectedValue(new Error('io'))

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'delete-failed',
            )
            expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'failed', reason: 'write-failed' },
                    { seen: 1 },
                ),
            ])
        })

        it('reports failure instead of throwing when reading the payload throws', async () => {
            const { service } = buildService()
            vi.mocked(service.getLegacyData).mockRejectedValue(new Error('io'))

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'failed',
            )
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'failed', reason: 'threw' }),
            ])
        })
    })

    describe('remembered refusals', () => {
        it('does not read the legacy payload again while a remembered address still blocks', async () => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: ['ADDR'],
            }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'refused', reason: 'refused-earlier' }),
            ])
        })

        it('stays blocked until a step version moves when nothing names an address', async () => {
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: [],
            }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
        })

        it('re-checks once a step version has moved on since the refusal', async () => {
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS, accounts: 1 },
                addresses: [],
            }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })

        it('re-checks and wipes once the user has re-imported the account with its key', async () => {
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: ['ADDR'],
            }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })

        it('stays blocked without re-reading after the user removes the watch account', async () => {
            accountsStoreMock.accounts = []
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: ['ADDR'],
            }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
        })

        it('stays blocked on an unproven keyless account until its import result is recorded', async () => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            gateMock.legacyImportResults = {}
            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: [],
                unprovenAddresses: ['ADDR'],
            }
            const { service } = buildService({
                data: legacyData({
                    accounts: [legacyAccount({ secretKey: readAbsent() })],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )

            gateMock.legacyImportResults = { ADDR: 'carried-over-without-key' }
            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
        })
    })

    describe('secrets with no store', () => {
        const orphanKey = (address: string) => ({
            address,
            secretKey: readValue(Uint8Array.from(KEY)),
        })

        it('deletes nothing on a device that never imported them, remembers it, and does not read them again', async () => {
            accountsStoreMock.accounts = []
            gateMock.legacyImportResults = {}
            const { service } = buildService({
                hasLegacyData: false,
                orphans: readValue({
                    accountKeys: [orphanKey('ORPHAN')],
                    hdWallets: [],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'import-not-proven',
            )
            expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
                versions: MIGRATION_STEP_TARGET_VERSIONS,
                addresses: ['ORPHAN'],
            })
            expect(service.getLegacyData).not.toHaveBeenCalled()

            gateMock.legacyWipeBlock = {
                versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
                addresses: ['ORPHAN'],
            }
            vi.mocked(service.getOrphanedLegacySecrets).mockClear()
            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'still-blocked',
            )
            expect(service.getOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'no-replacement' },
                    { seen: 1, refused: 1 },
                    'legacy-wipe/orphaned-secrets',
                ),
                wipeEvent(
                    { outcome: 'refused', reason: 'refused-earlier' },
                    undefined,
                    'legacy-wipe/orphaned-secrets',
                ),
            ])
        })

        it('deletes exactly the proven secrets', async () => {
            const { service, data } = buildService({
                hasLegacyData: false,
                orphans: readValue({
                    accountKeys: [orphanKey('ADDR')],
                    hdWallets: [],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'orphaned-secrets-wiped',
            )
            const [authorization, refs] = vi.mocked(
                service.wipeOrphanedLegacySecrets,
            ).mock.calls[0]
            expect(authorization.proved).toBe(1)
            expect(refs).toEqual([{ kind: 'account-key', address: 'ADDR' }])
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(data.accounts[0].secretKey.status).toBe('read')
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'applied' },
                    { seen: 1, changed: 1, skipped: 0 },
                    'legacy-wipe/orphaned-secrets',
                ),
            ])
            expect(events('delete')).toEqual([
                expect.objectContaining({
                    migrationId: 'legacy-wipe/orphaned-secrets',
                    outcome: 'applied',
                }),
            ])
        })

        it('zeroes the orphan read once the decision is made', async () => {
            const inventory = {
                accountKeys: [orphanKey('ADDR')],
                hdWallets: [],
            }
            const { service } = buildService({
                hasLegacyData: false,
                orphans: readValue(inventory),
            })

            await wipeMigratedLegacyData(service, 'algorand')

            expect(isZeroed(inventory.accountKeys[0].secretKey)).toBe(true)
        })

        it('reports nothing when there are none', async () => {
            const { service } = buildService({ hasLegacyData: false })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'no-legacy-data',
            )
            expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(reported()).toEqual([])
        })

        it('deletes nothing when they could not be listed', async () => {
            const { service } = buildService({
                hasLegacyData: false,
                orphans: readFailed('locked'),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'store-unread',
            )
            expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(gateMock.setLegacyWipeBlock).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'refused', reason: 'source-unread' },
                    undefined,
                    'legacy-wipe/orphaned-secrets',
                ),
            ])
        })

        it('reports no-legacy-data when the proven delete found nothing left', async () => {
            const { service } = buildService({
                hasLegacyData: false,
                orphans: readValue({
                    accountKeys: [orphanKey('ADDR')],
                    hdWallets: [],
                }),
            })
            vi.mocked(service.wipeOrphanedLegacySecrets).mockResolvedValue(
                false,
            )

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'no-legacy-data',
            )
            expect(reported()).toEqual([])
        })

        it('reports failure instead of throwing when reading them throws', async () => {
            const { service } = buildService({ hasLegacyData: false })
            vi.mocked(service.getOrphanedLegacySecrets).mockRejectedValue(
                new Error('keychain'),
            )

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'failed',
            )
            expect(reported()).toEqual([
                wipeEvent(
                    { outcome: 'failed', reason: 'threw' },
                    undefined,
                    'legacy-wipe/orphaned-secrets',
                ),
            ])
        })

        it('leaves them alone while the store exists', async () => {
            const { service } = buildService({
                orphans: readValue({
                    accountKeys: [orphanKey('ADDR')],
                    hdWallets: [],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'wiped',
            )
            expect(service.getOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
        })
    })

    describe('when it runs', () => {
        it('skips without reading the store when there is no legacy data', async () => {
            const { service } = buildService({ hasLegacyData: false })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'no-legacy-data',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(reported()).toEqual([])
        })

        it('waits for the accounts store to rehydrate before checking', async () => {
            hydrationMock.hasHydrated.mockReturnValue(false)
            hydrationMock.finishListeners = []
            const { service } = buildService()

            const pending = wipeMigratedLegacyData(service, 'algorand')
            await vi.waitFor(() =>
                expect(hydrationMock.finishListeners).toHaveLength(1),
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()

            hydrationMock.finishListeners[0]()

            expect(await pending).toBe('wiped')
        })

        it('keeps the legacy store while the accounts store is hydrated but untrusted', async () => {
            accountsStoreMock.accounts = []
            accountsStoreMock.isTrusted = false
            gateMock.removedKeyAddresses = ['ADDR']
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'accounts-not-hydrated',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'deferred', reason: 'not-hydrated' }),
            ])
        })

        it('skips the session when the accounts store never finishes rehydrating', async () => {
            vi.useFakeTimers()
            try {
                hydrationMock.hasHydrated.mockReturnValue(false)
                hydrationMock.finishListeners = []
                hydrationMock.onFinishHydration.mockClear()
                const { service } = buildService()

                const pending = wipeMigratedLegacyData(service, 'algorand')
                await vi.advanceTimersByTimeAsync(30_000)

                expect(await pending).toBe('accounts-not-hydrated')
                expect(reported()).toEqual([
                    wipeEvent({ outcome: 'deferred', reason: 'not-hydrated' }),
                ])
                expect(service.getLegacyData).not.toHaveBeenCalled()
                expect(service.wipeLegacyData).not.toHaveBeenCalled()
                const unsubscribe =
                    hydrationMock.onFinishHydration.mock.results[0]?.value
                expect(unsubscribe).toHaveBeenCalledOnce()
            } finally {
                vi.useRealTimers()
            }
        })

        it('keeps a store that reads again while a step finished without its data', async () => {
            gateMock.stepsWithoutData = { contacts: 0 }
            const { service } = buildService()

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'steps-pending',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'skipped', reason: 'waiting-on-step' }),
            ])
        })

        it('keeps the secrets with no store while a step finished without its data', async () => {
            gateMock.stepsWithoutData = { walletConnect: 0 }
            const { service } = buildService({
                hasLegacyData: false,
                orphans: readValue({
                    accountKeys: [
                        {
                            address: 'ADDR',
                            secretKey: readValue(Uint8Array.from(KEY)),
                        },
                    ],
                    hdWallets: [],
                }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'steps-pending',
            )
            expect(service.getOrphanedLegacySecrets).not.toHaveBeenCalled()
            expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
        })

        it('keeps the store while a step is below its target version', async () => {
            const { service } = buildService({
                stepVersions: {
                    ...MIGRATION_STEP_TARGET_VERSIONS,
                    accounts: 1,
                },
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'steps-pending',
            )
            expect(service.getLegacyData).not.toHaveBeenCalled()
            expect(service.wipeLegacyData).not.toHaveBeenCalled()
            expect(reported()).toEqual([
                wipeEvent({ outcome: 'skipped', reason: 'waiting-on-step' }),
            ])
        })
    })
})
