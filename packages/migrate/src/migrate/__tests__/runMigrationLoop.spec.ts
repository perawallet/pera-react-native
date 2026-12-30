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
import {
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const { accountsStoreMock, gateMock, loggerMock, keyMissingIds } = vi.hoisted(
    () => ({
        keyMissingIds: new Set<string>(),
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
    }),
)

// Stands in for the keystore: a local account holds its key unless listed.
vi.mock('../legacyAccountKey', () => ({
    walletAccountHoldsLegacyKey: (account: WalletAccount) =>
        account.custody.kind === 'local' && !keyMissingIds.has(account.id),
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
import { LegacyKeyUnreadError } from '../legacyKeyUnread'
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
    keyMissingIds.clear()
    migrationChainAdapters.reset()
    migrationChainAdapters.register({
        chainId: 'algorand',
        migrateAccount: migrateLegacyAccount,
        classifyAccountRoute: classifyLegacyAccountRoute,
        recordLegacyAuthority,
        legacySecretProof: vi.fn(),
        legacyPreferenceFlags: () => ({}),
        isKeylessAccount: a =>
            a.type === 'watch' ||
            a.type === 'rekeyed' ||
            a.joint !== null ||
            a.ledger !== null,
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
            results: {},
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
            results: { ADDR: 'skipped-removed' },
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
                cause: { kind: 'threw' },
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
                cause: { kind: 'unread', reason: 'corrupt' },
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

    it('records the authority before the adapter adds the account', async () => {
        const legacy = buildAccount({
            address: 'DELEGATED',
            authAddress: 'AUTH',
        })
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('DELEGATED')),
        )
        let finishRecording: () => void = () => {}
        recordLegacyAuthority.mockReturnValue(
            new Promise<void>(resolve => {
                finishRecording = resolve
            }),
        )

        const running = runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })
        await vi.waitFor(() =>
            expect(recordLegacyAuthority).toHaveBeenCalledWith(legacy),
        )
        await new Promise(resolve => setTimeout(resolve))

        expect(migrateLegacyAccount).not.toHaveBeenCalled()
        finishRecording()
        await running
        expect(migrateLegacyAccount).toHaveBeenCalledTimes(1)
    })

    it('does not finish an account already held before its authority is recorded', async () => {
        accountsStoreMock.accounts = [watchAccount('DELEGATED')]
        const legacy = buildAccount({
            address: 'DELEGATED',
            type: 'rekeyed',
            secretKey: readAbsent(),
            authAddress: 'AUTH',
        })
        let finishRecording: () => void = () => {}
        recordLegacyAuthority.mockReturnValue(
            new Promise<void>(resolve => {
                finishRecording = resolve
            }),
        )
        let isFinished = false

        const running = runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        }).then(() => {
            isFinished = true
        })
        await vi.waitFor(() => expect(recordLegacyAuthority).toHaveBeenCalled())
        await new Promise(resolve => setTimeout(resolve))

        expect(isFinished).toBe(false)
        finishRecording()
        await running
    })

    it('leaves the authority alone when the record being reimported has one', async () => {
        accountsStoreMock.accounts = [
            { ...watchAccount('WATCHED'), authority: 'NEWER' } as never,
        ]
        const legacy = buildAccount({
            address: 'WATCHED',
            authAddress: 'OLDER',
        })
        migrateLegacyAccount.mockResolvedValue(
            migrated(algo25Account('WATCHED')),
        )

        await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(migrateLegacyAccount).toHaveBeenCalledTimes(1)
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
                cause: { kind: 'threw' },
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
            type: 'rekeyed',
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

    it('skips an existing account whose key the keystore holds, without importing it again', async () => {
        accountsStoreMock.accounts = [algo25Account('KEEPME')]
        const legacy = buildAccount({ address: 'KEEPME', type: 'standard' })

        const result = await runMigrationLoop({
            ...buildDeps(),
            accounts: [legacy],
            hdSeeds: [],
        })

        expect(result.skipped).toBe(1)
        expect(result.results).toEqual({ KEEPME: 'skipped-existing-verified' })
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
                buildAccount({
                    address: 'NOKEY',
                    type: 'rekeyed',
                    secretKey: readAbsent(),
                }),
            ],
            hdSeeds: [],
        })

        expect(result.imported).toBe(1)
        expect(result.downgraded).toBe(1)
        expect(result.importedByKind).toEqual({ watch: 1 })
        expect(result.results).toEqual({ NOKEY: 'carried-over-without-key' })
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
    describe('per-account results', () => {
        it('records one result per address for every way the loop can leave an account', async () => {
            accountsStoreMock.accounts = [algo25Account('HELD')]
            gateMock.removedAccountAddresses = ['REMOVED']
            migrateLegacyAccount.mockImplementation(async ({ account }) => {
                if (account.address === 'THREW') throw new Error('boom')
                return account.address === 'WATCH'
                    ? migrated(watchAccount('WATCH'))
                    : migrated(algo25Account(account.address))
            })

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({ address: 'KEYED' }),
                    buildAccount({ address: 'WATCH', type: 'watch' }),
                    buildAccount({ address: 'THREW' }),
                    buildAccount({ address: 'HELD' }),
                    buildAccount({ address: 'REMOVED' }),
                ],
                hdSeeds: [],
            })

            expect(result.results).toEqual({
                KEYED: 'carried-over-with-key',
                WATCH: 'carried-over-without-key',
                THREW: 'failed',
                HELD: 'skipped-existing-verified',
                REMOVED: 'skipped-removed',
            })
        })

        it('keeps the first result when a duplicate legacy row follows a failure', async () => {
            migrateLegacyAccount.mockRejectedValue(new Error('boom'))

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({ address: 'DUP' }),
                    buildAccount({ address: 'DUP' }),
                ],
                hdSeeds: [],
            })

            expect(result.results).toEqual({ DUP: 'failed' })
            expect(result.failed).toHaveLength(1)
        })

        it('reports a key-unread failure with its reason', async () => {
            migrateLegacyAccount.mockRejectedValueOnce(
                new LegacyKeyUnreadError('locked'),
            )

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({
                        address: 'LOCKED',
                        secretKey: readFailed('locked'),
                    }),
                ],
                hdSeeds: [],
            })

            expect(result.failed[0].cause).toEqual({
                kind: 'unread',
                reason: 'locked',
            })
            expect(result.results).toEqual({ LOCKED: 'failed' })
            expect(accountsStoreMock.accounts).toEqual([])
        })
    })

    describe('existing accounts', () => {
        it('imports the key for an existing local account the keystore lacks, when the Pera 6 key reads', async () => {
            const stored = algo25Account('NOKEY')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)
            migrateLegacyAccount.mockResolvedValue(
                migrated({ ...algo25Account('NOKEY'), id: 'reimported' }),
            )

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [buildAccount({ address: 'NOKEY' })],
                hdSeeds: [],
            })

            expect(removeAccountFromStore).toHaveBeenCalledWith(stored.id)
            expect(migrateLegacyAccount).toHaveBeenCalledOnce()
            expect(result.results).toEqual({ NOKEY: 'carried-over-with-key' })
        })

        it('fails an existing account with no key when the Pera 6 key is unreadable, leaving the record', async () => {
            const stored = algo25Account('NOKEY')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({
                        address: 'NOKEY',
                        secretKey: readFailed('undecryptable'),
                    }),
                ],
                hdSeeds: [],
            })

            expect(migrateLegacyAccount).not.toHaveBeenCalled()
            expect(removeAccountFromStore).not.toHaveBeenCalled()
            expect(result.failed).toHaveLength(1)
            expect(result.failed[0].cause).toEqual({
                kind: 'unread',
                reason: 'undecryptable',
            })
            expect(result.results).toEqual({ NOKEY: 'failed' })
            expect(accountsStoreMock.accounts).toEqual([stored])
        })

        it('keeps a watch record visible and failed when its Pera 6 key is still unreadable', async () => {
            const watch = watchAccount('OLDWATCH')
            accountsStoreMock.accounts = [watch]

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({
                        address: 'OLDWATCH',
                        secretKey: readFailed('locked'),
                    }),
                ],
                hdSeeds: [],
            })

            expect(result.results).toEqual({ OLDWATCH: 'failed' })
            expect(accountsStoreMock.accounts).toEqual([watch])
        })

        it('records an existing watch record as carried over without a key when its Pera 6 key is absent, without failing', async () => {
            const watch = watchAccount('GONE')
            accountsStoreMock.accounts = [watch]

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({ address: 'GONE', secretKey: readAbsent() }),
                ],
                hdSeeds: [],
            })

            expect(result.failed).toEqual([])
            expect(result.results).toEqual({ GONE: 'carried-over-without-key' })
            expect(migrateLegacyAccount).not.toHaveBeenCalled()
            expect(removeAccountFromStore).not.toHaveBeenCalled()
            expect(accountsStoreMock.accounts).toEqual([watch])
        })

        it('imports a standard account with an absent key as watch and counts the downgrade', async () => {
            migrateLegacyAccount.mockResolvedValue(
                migrated(watchAccount('GONE'), true),
            )

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({ address: 'GONE', secretKey: readAbsent() }),
                ],
                hdSeeds: [],
            })

            expect(result.failed).toEqual([])
            expect(result.imported).toBe(1)
            expect(result.downgraded).toBe(1)
            expect(result.results).toEqual({ GONE: 'carried-over-without-key' })
        })

        it('skips an existing record for an account Pera 6 held no key for', async () => {
            const watch = watchAccount('NOKEYS')
            accountsStoreMock.accounts = [watch]

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [
                    buildAccount({
                        address: 'NOKEYS',
                        type: 'rekeyed',
                        secretKey: readAbsent(),
                    }),
                ],
                hdSeeds: [],
            })

            expect(result.results).toEqual({
                NOKEYS: 'skipped-existing-verified',
            })
            expect(migrateLegacyAccount).not.toHaveBeenCalled()
        })
    })

    describe('verifying the import', () => {
        it('removes the created record and restores the reconciled one when the key is not in the keystore after import', async () => {
            const stored = algo25Account('NOKEY')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)
            const created = { ...algo25Account('NOKEY'), id: 'created-nokey' }
            keyMissingIds.add(created.id)
            migrateLegacyAccount.mockResolvedValue(migrated(created))

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [buildAccount({ address: 'NOKEY' })],
                hdSeeds: [],
            })

            expect(removeAccountFromStore).toHaveBeenCalledWith(stored.id)
            expect(removeAccountFromStore).toHaveBeenCalledWith(created.id)
            expect(addKeylessAccountToStore).toHaveBeenCalledWith(stored)
            expect(result.imported).toBe(0)
            expect(result.failed[0].cause).toEqual({ kind: 'threw' })
            expect(result.results).toEqual({ NOKEY: 'failed' })
        })

        it('removes a created record whose key is not in the keystore on a fresh install', async () => {
            const created = { ...algo25Account('FRESH'), id: 'created-fresh' }
            keyMissingIds.add(created.id)
            migrateLegacyAccount.mockResolvedValue(migrated(created))

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [buildAccount({ address: 'FRESH' })],
                hdSeeds: [],
            })

            expect(removeAccountFromStore).toHaveBeenCalledExactlyOnceWith(
                created.id,
            )
            expect(addKeylessAccountToStore).not.toHaveBeenCalled()
            expect(result.imported).toBe(0)
            expect(result.results).toEqual({ FRESH: 'failed' })
        })
    })

    describe('existing HD accounts', () => {
        const hdAccount = buildAccount({
            address: 'HDADDR',
            secretKey: readAbsent(),
            hdSeedId: 'seed-1',
        })
        const hdWallet = (entropy: LegacyHDWallet['entropy']) =>
            ({
                walletId: 'seed-1',
                name: null,
                entropy,
                keys: [{ address: 'HDADDR' }],
            }) as unknown as LegacyHDWallet

        it('leaves a keyless record alone when the seed entropy is unreadable and Pera 7 has no seed', async () => {
            const stored = algo25Account('HDADDR')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [hdAccount],
                hdSeeds: [hdWallet(readFailed('locked'))],
            })

            expect(removeAccountFromStore).not.toHaveBeenCalled()
            expect(addKeylessAccountToStore).not.toHaveBeenCalled()
            expect(result.failed[0].cause).toEqual({
                kind: 'unread',
                reason: 'locked',
            })
            expect(accountsStoreMock.accounts).toEqual([stored])
        })

        it('reports a missing seed wallet as corrupt, like the fresh-import path', async () => {
            const stored = algo25Account('HDADDR')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [hdAccount],
                hdSeeds: [],
            })

            expect(result.failed[0].cause).toEqual({
                kind: 'unread',
                reason: 'corrupt',
            })
        })

        it('reimports a keyless record when the seed entropy reads', async () => {
            const stored = algo25Account('HDADDR')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)
            migrateLegacyAccount.mockResolvedValue(
                migrated({ ...algo25Account('HDADDR'), id: 'reimported' }),
            )

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [hdAccount],
                hdSeeds: [hdWallet(readValue(new Uint8Array(16).fill(1)))],
            })

            expect(removeAccountFromStore).toHaveBeenCalledWith(stored.id)
            expect(result.results).toEqual({ HDADDR: 'carried-over-with-key' })
        })

        it('reimports a keyless record when Pera 7 already holds the seed', async () => {
            const stored = algo25Account('HDADDR')
            accountsStoreMock.accounts = [stored]
            keyMissingIds.add(stored.id)
            migrateLegacyAccount.mockResolvedValue(
                migrated({ ...algo25Account('HDADDR'), id: 'reimported' }),
            )
            const deps = buildDeps()
            vi.mocked(deps.hasSeedWithEntropy).mockReturnValue(true)

            const result = await runMigrationLoop({
                ...deps,
                accounts: [hdAccount],
                hdSeeds: [hdWallet(readFailed('locked'))],
            })

            expect(result.results).toEqual({ HDADDR: 'carried-over-with-key' })
        })
    })

    describe('undecodable accounts', () => {
        it('skips one whose existing record holds its key, and fails one whose record does not', async () => {
            const keyless = algo25Account('NOKEY')
            accountsStoreMock.accounts = [algo25Account('HELD'), keyless]
            keyMissingIds.add(keyless.id)

            const result = await runMigrationLoop({
                ...buildDeps(),
                accounts: [],
                hdSeeds: [],
                undecodableAccounts: [
                    { address: 'HELD', name: '', error: 'bad' },
                    { address: 'NOKEY', name: '', error: 'bad' },
                ],
            })

            expect(result.results).toEqual({
                HELD: 'skipped-existing-verified',
                NOKEY: 'failed',
            })
        })
    })
})
