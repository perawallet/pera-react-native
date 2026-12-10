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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readAbsent, readValue } from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const { accountsStoreMock, gateMock, loggerMock } = vi.hoisted(() => ({
    accountsStoreMock: {
        accounts: [] as WalletAccount[],
    },
    gateMock: { removedAccountAddresses: [] as string[] },
    loggerMock: {
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
    },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: { getState: () => accountsStoreMock },
    isDelegatedAccount: (account?: { authority?: string } | null) =>
        !!account?.authority,
    isWatchAccount: (account: { custody?: { kind?: string } }) =>
        account.custody?.kind === 'watch',
    migrationAccountKindOf: (account: {
        custody: { kind: string; seed?: string | null }
    }) => {
        const { custody } = account
        if (custody.kind !== 'local') return custody.kind
        if (custody.seed === null) return 'single-key'
        return custody.seed === 'bip39' ? 'hd' : 'post-quantum'
    },
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: loggerMock,
}))

vi.mock('../../store', () => ({
    useMigrationGateStore: { getState: () => gateMock },
}))

vi.mock('../accountStoreOps', () => ({
    addKeylessAccountToStore: vi.fn(),
    applyAllLegacyMetadata: vi.fn(),
    applyLegacyAccountOrder: vi.fn(),
    markLegacyBackedUpAccounts: vi.fn(),
    removeAccountFromStore: vi.fn(),
    migratedAddressOf: (account: WalletAccount) =>
        account.chains.algorand?.address,
}))

import type {
    LegacyAccount,
    LegacyHDWallet,
} from '@perawallet/wallet-extension-platform'
import { ChainAdapterNotRegisteredError } from '@perawallet/wallet-core-chain-contract'
import { migrationChainAdapters } from '../../chain-adapter'
import { runMigrationLoop } from '../runMigrationLoop'
import {
    addKeylessAccountToStore,
    applyAllLegacyMetadata,
    applyLegacyAccountOrder,
    markLegacyBackedUpAccounts,
    removeAccountFromStore,
} from '../accountStoreOps'
import type {
    MigratedAccount,
    MigrationDeps,
    MigrationRunOptions,
} from '../types'

const migrateLegacyAccount = vi.fn()
const classifyLegacyAccountRoute = vi.fn()
const recordLegacyAuthority = vi.fn()

const buildAccount = (overrides: Partial<LegacyAccount> = {}): LegacyAccount =>
    ({
        address: 'ADDR',
        name: '',
        type: 'standard',
        preferredOrder: 0,
        isBackedUp: true,
        secretKey: readValue(new Uint8Array(32).fill(1)),
        hdSeedId: null,
        ledger: null,
        joint: null,
        authAddress: null,
        ...overrides,
    }) as LegacyAccount

const idFor = (address: string) => `id-${address}`

const algo25Account = (address: string): WalletAccount => ({
    id: idFor(address),
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const watchAccount = (address: string): WalletAccount => ({
    id: idFor(address),
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

const migrated = (
    account: WalletAccount,
    isDowngradedToWatch = false,
): MigratedAccount => ({ account, isDowngradedToWatch })

const buildDeps = (): MigrationRunOptions => ({
    chainId: 'algorand',
    importAccount: vi.fn() as unknown as MigrationDeps['importAccount'],
    createHdWalletAccount:
        vi.fn() as unknown as MigrationDeps['createHdWalletAccount'],
    createHDWalletKey: vi.fn() as unknown as MigrationDeps['createHDWalletKey'],
    hasSeedWithEntropy:
        vi.fn() as unknown as MigrationDeps['hasSeedWithEntropy'],
})

beforeEach(() => {
    accountsStoreMock.accounts = []
    gateMock.removedAccountAddresses = []
    migrationChainAdapters.reset()
    migrationChainAdapters.register({
        chainId: 'algorand',
        migrateAccount: migrateLegacyAccount,
        classifyAccountRoute: classifyLegacyAccountRoute,
        recordLegacyAuthority,
        legacyPreferenceFlags: () => ({}),
        isKeylessAccount: a =>
            a.type === 'watch' || a.joint !== null || a.ledger !== null,
    })
    migrateLegacyAccount.mockReset()
    classifyLegacyAccountRoute.mockReset()
    vi.mocked(applyAllLegacyMetadata).mockReset()
    vi.mocked(applyLegacyAccountOrder).mockReset()
    vi.mocked(markLegacyBackedUpAccounts).mockReset()
    vi.mocked(addKeylessAccountToStore).mockReset()
    vi.mocked(removeAccountFromStore).mockReset()
    recordLegacyAuthority.mockReset()
    loggerMock.error.mockReset()
    classifyLegacyAccountRoute.mockReturnValue('algo25')
})

describe('runMigrationLoop', () => {
    it('throws before touching the store when no migration adapter is registered', async () => {
        migrationChainAdapters.reset()
        accountsStoreMock.accounts = [algo25Account('EXISTING')]

        await expect(
            runMigrationLoop({
                ...buildDeps(),
                accounts: [buildAccount()],
                hdSeeds: [],
            }),
        ).rejects.toThrow(ChainAdapterNotRegisteredError)

        expect(applyAllLegacyMetadata).not.toHaveBeenCalled()
        expect(removeAccountFromStore).not.toHaveBeenCalled()
        expect(addKeylessAccountToStore).not.toHaveBeenCalled()
        expect(accountsStoreMock.accounts).toEqual([algo25Account('EXISTING')])
    })

    it('returns an empty summary and still applies metadata + order when input is empty', async () => {
        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [],
            hdSeeds: [],
        })

        expect(result).toEqual({
            imported: 0,
            skipped: 0,
            failed: [],
            downgraded: 0,
            importedByKind: {},
        })
        expect(applyAllLegacyMetadata).toHaveBeenCalledWith([], 'algorand')
        expect(applyLegacyAccountOrder).toHaveBeenCalledWith([], 'algorand')
        expect(migrateLegacyAccount).not.toHaveBeenCalled()
    })

    it('skips accounts whose address is already in the wallet store', async () => {
        accountsStoreMock.accounts = [algo25Account('ADDR_EXISTING')]
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('ADDR_NEW')),
        )

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount({ address: 'ADDR_EXISTING' }),
                buildAccount({ address: 'ADDR_NEW' }),
            ],
            hdSeeds: [],
        })

        expect(result.skipped).toBe(1)
        expect(result.imported).toBe(1)
        expect(migrateLegacyAccount).toHaveBeenCalledTimes(1)
    })

    it('does not re-import a migrated account the user removed when the step re-runs', async () => {
        migrateLegacyAccount.mockResolvedValue(migrated(algo25Account('ADDR')))
        await runMigrationLoop({
            ...buildDeps(),
            accounts: [buildAccount()],
            hdSeeds: [],
        })
        migrateLegacyAccount.mockClear()
        accountsStoreMock.accounts = []
        gateMock.removedAccountAddresses = ['ADDR']

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount(),
                buildAccount({ address: 'ADDR_NEVER_IMPORTED' }),
            ],
            hdSeeds: [],
            isRerun: true,
        })

        expect(migrateLegacyAccount).toHaveBeenCalledTimes(1)
        expect(migrateLegacyAccount.mock.calls[0][0].account.address).toBe(
            'ADDR_NEVER_IMPORTED',
        )
        expect(result.imported).toBe(1)
        expect(result.skipped).toBe(1)
    })

    it('preserves a manual watch-only re-add without restoring the removed signing key', async () => {
        const watch = watchAccount('ADDR')
        accountsStoreMock.accounts = [watch]
        gateMock.removedAccountAddresses = ['ADDR']

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [buildAccount()],
            hdSeeds: [],
            isRerun: true,
        })

        expect(result).toEqual({
            imported: 0,
            skipped: 1,
            failed: [],
            downgraded: 0,
            importedByKind: {},
        })
        expect(migrateLegacyAccount).not.toHaveBeenCalled()
        expect(removeAccountFromStore).not.toHaveBeenCalled()
        expect(accountsStoreMock.accounts).toEqual([watch])
    })

    it('records imported accounts as MigratedAccountPair entries on the metadata batch', async () => {
        const legacy = buildAccount({ address: 'ADDR_NEW', name: 'N' })
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('ADDR_NEW')),
        )

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        const batch = vi.mocked(applyAllLegacyMetadata).mock.calls[0][0]
        expect(batch).toEqual([{ created: algo25Account('ADDR_NEW'), legacy }])
    })

    it('forwards the migrated pairs and the injected marker to markLegacyBackedUpAccounts', async () => {
        const legacy = buildAccount({ address: 'ADDR_NEW' })
        const markAccountBackedUp = vi.fn()
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('ADDR_NEW')),
        )

        await runMigrationLoop({
            ...buildDeps(),
            markAccountBackedUp,
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(markLegacyBackedUpAccounts).toHaveBeenCalledWith(
            [{ created: algo25Account('ADDR_NEW'), legacy }],
            markAccountBackedUp,
        )
    })

    it('passes hdSeedsById built from the input hd wallets to migrateLegacyAccount', async () => {
        const hd: LegacyHDWallet = {
            walletId: 'wallet-1',
            name: null,
            entropy: readValue(new Uint8Array(32).fill(1)),
            keys: [],
        }
        migrateLegacyAccount.mockResolvedValue(migrated(algo25Account('ADDR')))

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [buildAccount()],
            hdSeeds: [hd],
        })

        const args = migrateLegacyAccount.mock.calls[0][0]
        expect(args.hdSeedsById.get('wallet-1')).toBe(hd)
        expect(args.importedHdRoots).toBeInstanceOf(Map)
        expect(args.importedHdRoots.size).toBe(0)
    })

    it('captures a failure and continues with the rest of the loop', async () => {
        migrateLegacyAccount
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValueOnce(migrated(algo25Account('ADDR_OK')))

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount({ address: 'ADDR_FAIL', name: 'F' }),
                buildAccount({ address: 'ADDR_OK', name: 'OK' }),
            ],
            hdSeeds: [],
        })

        expect(result.imported).toBe(1)
        expect(result.failed).toEqual([
            {
                address: 'ADDR_FAIL',
                name: 'F',
                reason: '[algo25] Error: boom',
            },
        ])
        expect(loggerMock.error).toHaveBeenCalledWith(
            'Legacy account migration failed',
            expect.objectContaining({ address: 'ADDR_FAIL', route: 'algo25' }),
        )
    })

    it('formats non-Error throws via String() with route prefix', async () => {
        migrateLegacyAccount.mockRejectedValueOnce('kaboom' as unknown as Error)
        classifyLegacyAccountRoute.mockReturnValue('hd')

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [buildAccount({ address: 'ADDR_BAD', name: 'X' })],
            hdSeeds: [],
        })

        expect(result.failed[0].reason).toBe('[hd] Unknown: kaboom')
    })

    it('treats imports as deduplicated against later legacy entries that share the address', async () => {
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('ADDR_NEW')),
        )

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount({ address: 'ADDR_NEW' }),
                buildAccount({ address: 'ADDR_NEW' }),
            ],
            hdSeeds: [],
        })

        expect(result.imported).toBe(1)
        expect(result.skipped).toBe(1)
        expect(migrateLegacyAccount).toHaveBeenCalledTimes(1)
    })

    it('orders accounts as key-bearing → keyless independent → multisig', async () => {
        const order: string[] = []
        migrateLegacyAccount.mockImplementation(async args => {
            order.push(args.account.address)
            return algo25Account(args.account.address) as never
        })

        const algo25 = buildAccount({
            address: 'ALGO25',
            secretKey: readValue(new Uint8Array(32)),
        })
        const watch = buildAccount({
            address: 'WATCH',
            type: 'watch',
            secretKey: readAbsent(),
        })
        const joint = buildAccount({
            address: 'JOINT',
            secretKey: readAbsent(),
            joint: {
                threshold: 1,
                version: 1,
                participants: ['P'],
            },
        })

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [joint, watch, algo25],
            hdSeeds: [],
        })

        expect(order).toEqual(['ALGO25', 'WATCH', 'JOINT'])
    })

    it('passes the original input array to applyLegacyAccountOrder, not the reordered one', async () => {
        const accounts = [
            buildAccount({ address: 'A', preferredOrder: 0 }),
            buildAccount({ address: 'B', preferredOrder: 1 }),
        ]
        migrateLegacyAccount.mockResolvedValue(migrated(algo25Account('X')))

        await runMigrationLoop({
            ...buildDeps(),
            accounts,
            hdSeeds: [],
        })

        expect(applyLegacyAccountOrder).toHaveBeenCalledWith(
            accounts,
            'algorand',
        )
    })

    it('records undecodable accounts as failures without invoking migrateLegacyAccount', async () => {
        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [],
            hdSeeds: [],
            undecodableAccounts: [
                {
                    address: 'ADDR_UNDECODABLE',
                    name: 'Corrupt',
                    error: 'Invalid string. Length must be a multiple of 4',
                },
            ],
        })

        expect(result.failed).toEqual([
            {
                address: 'ADDR_UNDECODABLE',
                name: 'Corrupt',
                reason: '[undecodable] Invalid string. Length must be a multiple of 4',
            },
        ])
        expect(migrateLegacyAccount).not.toHaveBeenCalled()
    })

    it('skips an undecodable account whose address is already in the wallet store', async () => {
        accountsStoreMock.accounts = [algo25Account('ADDR_EXISTING')]

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [],
            hdSeeds: [],
            undecodableAccounts: [
                { address: 'ADDR_EXISTING', name: 'Already', error: 'boom' },
            ],
        })

        expect(result.failed).toEqual([])
        expect(result.skipped).toBe(1)
    })

    it('upgrades an existing watch account when the legacy payload now carries a key', async () => {
        accountsStoreMock.accounts = [watchAccount('UPGRADEME')]
        const legacy = buildAccount({
            address: 'UPGRADEME',
            type: 'standard',
            secretKey: readValue(new Uint8Array(64)),
            authAddress: null,
        })
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('UPGRADEME')),
        )

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(migrateLegacyAccount).toHaveBeenCalledOnce()
        expect(result.imported).toBe(1)
        expect(removeAccountFromStore).toHaveBeenCalledWith(idFor('UPGRADEME'))
        expect(recordLegacyAuthority).not.toHaveBeenCalled()
        expect(
            accountsStoreMock.accounts.filter(
                a => a.chains.algorand?.address === 'UPGRADEME',
            ),
        ).toHaveLength(1)
    })

    it('records the legacy authAddress for a key-bearing import that lacks it', async () => {
        accountsStoreMock.accounts = [watchAccount('UPGRADEME')]
        const legacy = buildAccount({
            address: 'UPGRADEME',
            type: 'standard',
            secretKey: readValue(new Uint8Array(64).fill(3)),
            authAddress: 'AUTH',
        })
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('UPGRADEME')),
        )

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(result.imported).toBe(1)
        expect(recordLegacyAuthority).toHaveBeenCalledWith(legacy)
    })

    it('leaves the authority alone when the import already carries it', async () => {
        const legacy = buildAccount({
            address: 'WATCHED',
            type: 'watch',
            secretKey: readAbsent(),
            authAddress: 'AUTH',
        })
        migrateLegacyAccount.mockResolvedValue(
            migrated({
                ...watchAccount('WATCHED'),
                authority: 'AUTH',
            } as never),
        )

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(recordLegacyAuthority).not.toHaveBeenCalled()
    })

    it('restores the removed watch account when the reconciling reimport throws', async () => {
        const watch = watchAccount('RECONCILE')
        accountsStoreMock.accounts = [watch]
        const legacy = buildAccount({
            address: 'RECONCILE',
            type: 'standard',
            secretKey: readValue(new Uint8Array(64).fill(2)),
            authAddress: null,
        })
        migrateLegacyAccount.mockRejectedValueOnce(new Error('kms exploded'))

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(removeAccountFromStore).toHaveBeenCalledWith(idFor('RECONCILE'))
        // The visible watch account must be re-added before the failure is
        // recorded, so a transient import error never orphans the user's account.
        expect(addKeylessAccountToStore).toHaveBeenCalledWith(watch)
        expect(result.imported).toBe(0)
        expect(result.failed).toEqual([
            {
                address: 'RECONCILE',
                name: '',
                reason: '[algo25] Error: kms exploded',
            },
        ])
    })

    it('does not re-add anything when a non-reconciling import throws', async () => {
        const legacy = buildAccount({ address: 'FRESH', name: 'F' })
        migrateLegacyAccount.mockRejectedValueOnce(new Error('boom'))

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(addKeylessAccountToStore).not.toHaveBeenCalled()
        expect(result.failed).toHaveLength(1)
    })

    it('skips applyLegacyAccountOrder on an accounts-v2 re-run to preserve user reordering', async () => {
        migrateLegacyAccount.mockResolvedValue(migrated(algo25Account('X')))

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [buildAccount({ address: 'A', preferredOrder: 0 })],
            hdSeeds: [],
            isRerun: true,
        })

        expect(applyLegacyAccountOrder).not.toHaveBeenCalled()
    })

    it('backfills the authority on an existing watch account without reimporting', async () => {
        accountsStoreMock.accounts = [watchAccount('REKEYED')]
        const legacy = buildAccount({
            address: 'REKEYED',
            type: 'standard',
            secretKey: readAbsent(),
            authAddress: 'AUTH',
        })

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(migrateLegacyAccount).not.toHaveBeenCalled()
        expect(result.skipped).toBe(1)
        expect(removeAccountFromStore).not.toHaveBeenCalled()
        expect(recordLegacyAuthority).toHaveBeenCalledWith(legacy)
    })

    it('still plain-skips existing non-watch accounts', async () => {
        accountsStoreMock.accounts = [algo25Account('KEEPME')]
        const legacy = buildAccount({ address: 'KEEPME', type: 'standard' })

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(result.skipped).toBe(1)
        expect(migrateLegacyAccount).not.toHaveBeenCalled()
        expect(removeAccountFromStore).not.toHaveBeenCalled()
        expect(recordLegacyAuthority).not.toHaveBeenCalled()
    })

    it('counts a downgraded import and the custody it was imported with', async () => {
        migrateLegacyAccount.mockResolvedValue(
            migrated(watchAccount('NOKEY'), true),
        )

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount({ address: 'NOKEY', secretKey: readAbsent() }),
            ],
            hdSeeds: [],
        })

        expect(result.imported).toBe(1)
        expect(result.downgraded).toBe(1)
        expect(result.importedByKind).toEqual({ watch: 1 })
    })

    it('counts imports by custody and no kind for a failed import', async () => {
        migrateLegacyAccount
            .mockResolvedValueOnce(migrated(algo25Account('A')))
            .mockResolvedValueOnce(migrated(algo25Account('B')))
            .mockRejectedValueOnce(new Error('boom'))

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [
                buildAccount({ address: 'A' }),
                buildAccount({ address: 'B' }),
                buildAccount({ address: 'C' }),
            ],
            hdSeeds: [],
        })

        expect(result.importedByKind).toEqual({ 'single-key': 2 })
        expect(result.downgraded).toBe(0)
    })
})
