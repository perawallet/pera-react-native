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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import { deriveClaimedHdKey } from '@perawallet/wallet-core-accounts'
import { logger } from '@perawallet/wallet-core-shared'
import { backupAdapterFor } from '../../../chain-adapter'
import { FakeBackupKinds } from '../../../__tests__/fakeBackupAdapter'
import type { PulledAccount } from '../../restore/pullBackupItems'
import { BackupSyncAbortedError } from '../../sync/types'
import { importCloudBackupAccounts } from '../importCloudBackupAccounts'
import {
    A_HEX_96,
    CREATED,
    createFakeImportDeps,
    ENTROPY_HEX,
    hdChainEntry,
    hdSeedEntry,
    watchAccount,
    type FakeImportDeps,
} from './fakeImportDeps'

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return { ...actual, deriveClaimedHdKey: vi.fn(actual.deriveClaimedHdKey) }
})

beforeEach(() => {
    vi.clearAllMocks()
})

const adapter = () => backupAdapterFor('algorand')

const seedItem: PulledAccount = {
    address: 'SEED_ADDR',
    group: 'SEED_ADDR',
    addressPayload: { type: 'hdSeed', address: 'SEED_ADDR' },
    secretsPayload: {
        type: 'hdSeed',
        seed: A_HEX_96,
        entropy: ENTROPY_HEX,
        address: 'SEED_ADDR',
    },
}

const writtenSeedId = (deps: FakeImportDeps): string =>
    vi.mocked(deps.kms.persistHDMasterKey).mock.calls[0][0].keyId

const hdAccountEntry = (
    address: string,
    keyIndex: number,
    customName: string,
    seed: string | null = null,
): PulledAccount => ({
    address,
    group: address,
    addressPayload: {
        type: FakeBackupKinds.hdAccount,
        address,
        seedFirstDerivedAddress: 'FIRST',
        publicKey: 'aa',
        account: 0,
        change: 0,
        keyIndex,
        derivationType: 9,
        customName,
    },
    secretsPayload: seed
        ? { type: 'hdSeed', seed, entropy: ENTROPY_HEX, address: 'FIRST' }
        : null,
})

describe('importCloudBackupAccounts restoring HD seeds', () => {
    test('removes a restored seed whose write ended after the sync was stopped', async () => {
        let isStopped = false
        const deps = createFakeImportDeps()
        vi.mocked(deps.kms.persistHDMasterKey).mockImplementationOnce(
            async () => {
                isStopped = true
            },
        )

        await expect(
            importCloudBackupAccounts(
                deps,
                [seedItem],
                undefined,
                () => isStopped,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.kms.removeKeyAndChildren).toHaveBeenCalledWith(
            writtenSeedId(deps),
        )
    })

    test('removes a restored seed that could not be read back, and goes on', async () => {
        const deps = createFakeImportDeps()
        vi.mocked(adapter().seedReference).mockRejectedValueOnce(
            new Error('derive failed'),
        )

        const summary = await importCloudBackupAccounts(deps, [seedItem])

        expect(deps.kms.removeKeyAndChildren).toHaveBeenCalledWith(
            writtenSeedId(deps),
        )
        expect(summary.failed).toEqual([
            { address: 'SEED_ADDR', reason: 'derive failed' },
        ])
    })

    test('stops when a restored seed fails after the sync was stopped', async () => {
        let isStopped = false
        const deps = createFakeImportDeps()
        vi.mocked(adapter().seedReference).mockImplementationOnce(async () => {
            isStopped = true
            throw new Error('derive failed')
        })

        await expect(
            importCloudBackupAccounts(
                deps,
                [seedItem],
                undefined,
                () => isStopped,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.kms.removeKeyAndChildren).toHaveBeenCalledWith(
            writtenSeedId(deps),
        )
    })

    test('reports a restored seed it could not remove, by id only', async () => {
        let isStopped = false
        const errorSpy = vi.spyOn(logger, 'error')
        const deps = createFakeImportDeps()
        vi.mocked(deps.kms.persistHDMasterKey).mockImplementationOnce(
            async () => {
                isStopped = true
            },
        )
        vi.mocked(deps.kms.removeKeyAndChildren).mockRejectedValueOnce(
            new Error('refused'),
        )

        await expect(
            importCloudBackupAccounts(
                deps,
                [seedItem],
                undefined,
                () => isStopped,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(errorSpy).toHaveBeenCalledWith(
            'importCloudBackupAccounts: a seed that must not stay could not be removed',
            { seedKeyId: writtenSeedId(deps), reason: 'refused' },
        )
    })

    test('leaves a seed the wallet already held when the sync is stopped', async () => {
        let isStopped = false
        const deps = createFakeImportDeps({ heldSeedIds: ['held-seed'] })
        vi.mocked(adapter().seedReference).mockImplementationOnce(async () => {
            isStopped = true
            return 'SEED_ADDR'
        })

        await expect(
            importCloudBackupAccounts(
                deps,
                [seedItem],
                undefined,
                () => isStopped,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
        expect(deps.kms.removeKeyAndChildren).not.toHaveBeenCalled()
    })

    test('persists the hdSeed master key before deriving the hdWallet child', async () => {
        const callOrder: string[] = []
        const deps = createFakeImportDeps({
            adapter: {
                // `deriveHdAccount` both derives AND persists the child key, so
                // the importer doesn't generate it separately.
                seedReference: vi.fn(async () => 'SEED_FIRST_DERIVED'),
                deriveHdAccount: vi.fn(async () => {
                    callOrder.push('deriveHdAccount')
                    return {
                        keyPairId: 'derived-key-id',
                        publicKey: new Uint8Array([1, 2, 3]),
                        address: 'HD_KEY_ADDR',
                    }
                }),
            },
        })
        vi.mocked(deps.kms.persistHDMasterKey).mockImplementation(async () => {
            callOrder.push('persistHDMasterKey')
        })

        const summary = await importCloudBackupAccounts(deps, [
            // Provided hdWallet first: the seed pre-pass runs ahead of the
            // main loop, so input order can't starve the child of its parent.
            {
                address: 'HD_KEY_ADDR',
                group: 'HD_KEY_ADDR',
                addressPayload: {
                    type: FakeBackupKinds.hdAccount,
                    address: 'HD_KEY_ADDR',
                    seedFirstDerivedAddress: 'SEED_FIRST_DERIVED',
                    publicKey: 'pk',
                    account: 0,
                    change: 0,
                    keyIndex: 1,
                    derivationType: 9,
                    customName: 'HD One',
                },
                secretsPayload: null,
            },
            seedItem,
        ])

        expect(deps.kms.persistHDMasterKey).toHaveBeenCalledTimes(1)
        // The seed master key is persisted before the child is derived (the
        // last derive call corresponds to the child's own coords).
        expect(callOrder.indexOf('persistHDMasterKey')).toBeLessThan(
            callOrder.lastIndexOf('deriveHdAccount'),
        )
        // Only the hdWallet child surfaces as an imported account; the bare
        // seed does not.
        expect(summary.imported).toBe(1)
        expect(summary.failed).toEqual([])
        expect(deps.heldAccounts()).toContainEqual(
            expect.objectContaining({
                name: 'HD One',
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 1 },
                },
                chains: {
                    algorand: {
                        address: 'HD_KEY_ADDR',
                        keyPairId: expect.any(String),
                        ...CREATED,
                    },
                },
            }),
        )
    })

    test('persists the seed carried on the first hdWallet account, then imports all HD children', async () => {
        const deps = createFakeImportDeps()

        const summary = await importCloudBackupAccounts(deps, [
            hdAccountEntry('FIRST', 0, 'First', A_HEX_96),
            hdAccountEntry('ADDR-0-1', 1, 'Second'),
        ])

        expect(deps.kms.persistHDMasterKey).toHaveBeenCalledTimes(1)
        expect(summary.imported).toBe(2)
        expect(summary.failed).toEqual([])
        // Claimed, so a discovery walk on the same seed can't drop a child
        // before its account is stored.
        expect(
            vi
                .mocked(deriveClaimedHdKey)
                .mock.calls.map(([, , index]) => index),
        ).toEqual([
            { account: 0, keyIndex: 0 },
            { account: 0, keyIndex: 1 },
        ])
    })

    test('reuses an HD seed the wallet already holds instead of minting a second root', async () => {
        // The wallet already holds this seed: its acc0/idx0 child derives to
        // FIRST, which is what the backup names its seed secret by.
        const deps = createFakeImportDeps({ heldSeedIds: ['held-seed'] })

        const summary = await importCloudBackupAccounts(deps, [
            hdAccountEntry('FIRST', 0, 'First', A_HEX_96),
            hdAccountEntry('ADDR-0-1', 1, 'Second'),
        ])

        // No second HD root, and therefore no orphaned entropy child.
        expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
        // The restored children bind to the seed already in the keystore.
        expect(adapter().deriveHdAccount).toHaveBeenCalledWith(
            deps.kms.keyStore,
            'held-seed',
            expect.objectContaining({ account: 0, keyIndex: 0 }),
        )
        expect(adapter().deriveHdAccount).toHaveBeenCalledWith(
            deps.kms.keyStore,
            'held-seed',
            expect.objectContaining({ account: 0, keyIndex: 1 }),
        )
        expect(summary.imported).toBe(2)
        expect(summary.failed).toEqual([])
    })

    test('imports the seed when the held seed derives to a different address', async () => {
        const deps = createFakeImportDeps({
            heldSeedIds: ['other-seed'],
            // The held seed derives elsewhere; the restored one derives to FIRST.
            adapter: {
                seedReference: vi.fn(async (_kms, seed: string) =>
                    seed === 'other-seed' ? 'OTHER' : 'FIRST',
                ),
            },
        })

        const summary = await importCloudBackupAccounts(deps, [
            hdAccountEntry('FIRST', 0, 'First', A_HEX_96),
        ])

        expect(deps.kms.persistHDMasterKey).toHaveBeenCalledTimes(1)
        expect(summary.imported).toBe(1)
        expect(summary.failed).toEqual([])
    })

    test('records an hdSeed with a wrong-length seed as failed without aborting', async () => {
        const deps = createFakeImportDeps()

        const summary = await importCloudBackupAccounts(deps, [
            {
                ...seedItem,
                // 95 bytes (190 hex chars) — not the expected 96-byte XHD root.
                secretsPayload: {
                    type: 'hdSeed',
                    seed: 'aa'.repeat(95),
                    entropy: ENTROPY_HEX,
                    address: 'SEED_ADDR',
                },
            },
            watchAccount('WATCH_ADDR'),
        ])

        expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
        expect(summary.failed).toHaveLength(1)
        expect(summary.failed[0].address).toBe('SEED_ADDR')
        // The watch account after the bad seed still imports.
        expect(summary.imported).toBe(1)
    })

    test('a first hdWallet account with a corrupt seed is recorded as failed exactly once', async () => {
        const deps = createFakeImportDeps()

        const summary = await importCloudBackupAccounts(deps, [
            hdAccountEntry('FIRST', 0, 'First', 'aa'.repeat(95)),
        ])

        const firstFailures = summary.failed.filter(f => f.address === 'FIRST')
        expect(firstFailures).toHaveLength(1)
        expect(summary.imported).toBe(0)
    })

    test('persists no second copy of the seed when the same backup is restored twice', async () => {
        const deps = createFakeImportDeps()
        await importCloudBackupAccounts(deps, [hdSeedEntry(), hdChainEntry()])
        const seedKeyId = writtenSeedId(deps)

        // A later sync reads the keystore again, and finds the seed there.
        const later = createFakeImportDeps({ heldSeedIds: [seedKeyId] })
        await importCloudBackupAccounts(later, [hdSeedEntry(), hdChainEntry()])

        expect(deps.kms.persistHDMasterKey).toHaveBeenCalledTimes(1)
        expect(later.kms.persistHDMasterKey).not.toHaveBeenCalled()
        expect(later.actions.addChainAccount).toHaveBeenLastCalledWith(
            seedKeyId,
            'ethereum',
            expect.anything(),
            expect.anything(),
            expect.anything(),
            'created',
            undefined,
            true,
        )
    })
})
