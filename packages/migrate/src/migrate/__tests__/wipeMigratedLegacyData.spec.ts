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
} = vi.hoisted(() => ({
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
    },
    gateMock: {
        legacyWipeBlock: null as {
            versions: MigrationStepVersions
            addresses: string[]
        } | null,
        setLegacyWipeBlock: vi.fn(),
        removedAccountAddresses: [] as string[],
        removedKeyAddresses: [] as string[],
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
    getKeystoreStore: () => ({
        state: {
            keys: [...keystoreMock.entropySeeds].map(seedId => ({
                id: `entropy-${seedId}`,
                type: 'secret-key',
                metadata: { parentKeyId: seedId, entropyKey: true },
            })),
        },
    }),
    getProvider: () => ({ deviceInfo: { getDevicePlatform: () => 'ios' } }),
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
    MigrationService,
} from '@perawallet/wallet-extension-platform'
import {
    isRead,
    readAbsent,
    readFailed,
    readValue,
    setMigrationOutcomeSink,
    type ReadResult,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { MIGRATION_STEP_TARGET_VERSIONS } from '../stepVersions'
import { wipeMigratedLegacyData } from '../wipeMigratedLegacyData'

const isZeroed = (read: ReadResult<Uint8Array>): boolean =>
    isRead(read) && read.value.every(b => b === 0)

const legacyAccount = (overrides: Partial<LegacyAccount> = {}): LegacyAccount =>
    ({
        address: 'ADDR',
        secretKey: readValue(new Uint8Array(32).fill(1)),
        hdSeedId: null,
        ...overrides,
    }) as LegacyAccount

const legacyData = (
    overrides: Partial<LegacyMigrationData> = {},
): LegacyMigrationData =>
    ({
        auth: { pin: readValue(new Uint8Array(6).fill(9)) },
        accounts: [legacyAccount()],
        undecodableAccounts: [],
        hdSeeds: [],
        ...overrides,
    }) as unknown as LegacyMigrationData

const localAccount = (address: string): WalletAccount => ({
    id: `id-${address}`,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const watchAccount = (address: string): WalletAccount => ({
    id: `id-${address}`,
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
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

const reported = () => sink.mock.calls.map(([event]) => event)

const buildService = (
    overrides: {
        hasLegacyData?: boolean
        hasOrphanedSecrets?: boolean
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
            wipeOrphanedLegacySecrets: vi
                .fn()
                .mockResolvedValue(overrides.hasOrphanedSecrets ?? false),
        } as unknown as MigrationService,
    }
}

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
        gateMock.legacyWipeBlock = null
        gateMock.setLegacyWipeBlock.mockClear()
        gateMock.removedAccountAddresses = []
        gateMock.removedKeyAddresses = []
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    it('deletes nothing while the flag is off, with or without a legacy store', async () => {
        wipeAllowedMock.mockReturnValue(false)
        const withData = buildService()
        const orphans = buildService({
            hasLegacyData: false,
            hasOrphanedSecrets: true,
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
        expect(reported()).toEqual(
            Array.from({ length: 2 }, () =>
                wipeEvent({ outcome: 'skipped', reason: 'flag-off' }),
            ),
        )
    })

    it('wipes when the user removed the key-bearing account themselves', async () => {
        accountsStoreMock.accounts = []
        gateMock.removedKeyAddresses = ['ADDR']
        const { service } = buildService()

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
        expect(service.wipeLegacyData).toHaveBeenCalledOnce()
    })

    it('lifts a remembered refusal once the user removed the account', async () => {
        accountsStoreMock.accounts = []
        gateMock.legacyWipeBlock = {
            versions: MIGRATION_STEP_TARGET_VERSIONS,
            addresses: ['ADDR'],
        }
        gateMock.removedKeyAddresses = ['ADDR']
        const { service } = buildService()

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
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

    it('does not need a legacy key after a confirmed key removal and watch-only re-add', async () => {
        accountsStoreMock.accounts = [watchAccount('ADDR')]
        gateMock.removedKeyAddresses = ['ADDR']
        const { service } = buildService()

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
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

    it('wipes once every step is done and each key is held by the keystore', async () => {
        const { service, data } = buildService()

        const outcome = await wipeMigratedLegacyData(service, 'algorand')

        expect(outcome).toBe('wiped')
        expect(service.wipeLegacyData).toHaveBeenCalledOnce()
        expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith(null)
        expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
        expect(isZeroed(data.auth.pin)).toBe(true)
        expect(reported()).toEqual([
            wipeEvent({ outcome: 'applied' }, { seen: 1 }),
        ])
    })

    it('keeps and remembers the refusal when a key-bearing account was removed', async () => {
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

    it('wipes when a removed account had no key in the legacy store', async () => {
        accountsStoreMock.accounts = []
        const { service } = buildService({
            data: legacyData({
                accounts: [legacyAccount({ secretKey: readAbsent() })],
            }),
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
    })

    it('skips without reading the store when there is no legacy data', async () => {
        const { service } = buildService({ hasLegacyData: false })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
            'no-legacy-data',
        )
        expect(service.getLegacyData).not.toHaveBeenCalled()
        expect(service.wipeLegacyData).not.toHaveBeenCalled()
        expect(reported()).toEqual([])
    })

    it('wipes secrets Pera 6 left without a store, without migrating them', async () => {
        const { service } = buildService({
            hasLegacyData: false,
            hasOrphanedSecrets: true,
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
            'orphaned-secrets-wiped',
        )
        expect(service.wipeOrphanedLegacySecrets).toHaveBeenCalledOnce()
        expect(service.getLegacyData).not.toHaveBeenCalled()
        expect(service.wipeLegacyData).not.toHaveBeenCalled()
        expect(reported()).toEqual([
            wipeEvent(
                { outcome: 'applied' },
                undefined,
                'legacy-wipe/orphaned-secrets',
            ),
        ])
    })

    it('leaves orphaned secrets alone while the store exists', async () => {
        const { service } = buildService({ hasOrphanedSecrets: true })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
        expect(service.wipeOrphanedLegacySecrets).not.toHaveBeenCalled()
    })

    it('reports failure instead of throwing when the orphan wipe throws', async () => {
        const { service } = buildService({ hasLegacyData: false })
        vi.mocked(service.wipeOrphanedLegacySecrets).mockRejectedValue(
            new Error('keychain'),
        )

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('failed')
        expect(reported()).toEqual([
            wipeEvent({ outcome: 'failed', reason: 'threw' }),
        ])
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

    it('keeps the store while a step is below its target version', async () => {
        const { service } = buildService({
            stepVersions: { ...MIGRATION_STEP_TARGET_VERSIONS, accounts: 1 },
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
        })
        expect(isZeroed(data.accounts[0].secretKey)).toBe(true)
        expect(reported()).toEqual([
            wipeEvent(
                { outcome: 'refused', reason: 'source-unread' },
                { seen: 2, refused: 1 },
            ),
        ])
    })

    it('keeps and remembers the refusal while the Android pre-6 blob could not be read', async () => {
        const { service } = buildService({
            data: legacyData({
                reads: {
                    android: { preSixxAccounts: readFailed('undecryptable') },
                },
            } as unknown as Partial<LegacyMigrationData>),
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
            'undecodable-accounts',
        )
        expect(service.wipeLegacyData).not.toHaveBeenCalled()
        expect(gateMock.setLegacyWipeBlock).toHaveBeenCalledWith({
            versions: MIGRATION_STEP_TARGET_VERSIONS,
            addresses: [],
        })
        expect(reported()).toEqual([
            wipeEvent(
                { outcome: 'refused', reason: 'source-unread' },
                { seen: 1, refused: 1 },
            ),
        ])
    })

    it.each([
        ['an algo25 key', legacyAccount()],
        [
            'a key that could not be read',
            legacyAccount({ secretKey: readFailed('locked') }),
        ],
        [
            'an HD wallet',
            legacyAccount({ secretKey: readAbsent(), hdSeedId: 'wallet-1' }),
        ],
    ])(
        'keeps and remembers the refusal while %s is held only as watch',
        async (_label, account) => {
            accountsStoreMock.accounts = [watchAccount('ADDR')]
            const { service } = buildService({
                data: legacyData({ accounts: [account] }),
            })

            expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
                'keys-held-as-watch',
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
        },
    )

    it('wipes when a keyless legacy account is held as watch', async () => {
        accountsStoreMock.accounts = [watchAccount('ADDR')]
        const { service } = buildService({
            data: legacyData({
                accounts: [legacyAccount({ secretKey: readAbsent() })],
            }),
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
    })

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

    it('stays blocked on an undecodable account until a step version moves', async () => {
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

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
    })

    it('re-checks and wipes once the user has re-imported the account with its key', async () => {
        gateMock.legacyWipeBlock = {
            versions: { ...MIGRATION_STEP_TARGET_VERSIONS },
            addresses: ['ADDR'],
        }
        const { service } = buildService()

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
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
        expect(reported()).toEqual([
            wipeEvent(
                { outcome: 'refused', reason: 'no-replacement' },
                { seen: 1, refused: 1 },
            ),
        ])
    })

    it('keeps the store when an HD key is held but its seed is gone', async () => {
        keystoreMock.parents = new Map([['kp-ADDR', 'seed-1']])
        const { service } = buildService({
            data: legacyData({
                accounts: [
                    legacyAccount({
                        secretKey: readAbsent(),
                        hdSeedId: 'wallet-1',
                    }),
                ],
            }),
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
            'keys-missing-from-keystore',
        )

        keystoreMock.ids.add('seed-1')
        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
    })

    it('keeps the store when an HD seed is held without its entropy record', async () => {
        accountsStoreMock.accounts = [
            {
                ...localAccount('ADDR'),
                custody: { kind: 'local', seed: 'bip39' },
            } as WalletAccount,
        ]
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
            }),
        })

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe(
            'keys-missing-from-keystore',
        )
        expect(service.wipeLegacyData).not.toHaveBeenCalled()

        keystoreMock.entropySeeds.add('seed-1')
        gateMock.legacyWipeBlock = null
        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('wiped')
    })

    it('reports failure instead of throwing when the native wipe throws', async () => {
        const { service } = buildService()
        vi.mocked(service.wipeLegacyData).mockRejectedValue(new Error('io'))

        expect(await wipeMigratedLegacyData(service, 'algorand')).toBe('failed')
        expect(reported()).toEqual([
            wipeEvent({ outcome: 'failed', reason: 'threw' }),
        ])
    })
})
