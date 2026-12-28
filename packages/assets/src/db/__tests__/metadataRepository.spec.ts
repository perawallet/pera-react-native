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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import { sql, type SQL } from 'drizzle-orm'
import {
    runMigrations,
    migrations,
    DatabaseClearedError,
    endDatabaseSessions,
    type Database,
} from '@perawallet/wallet-core-database'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import type { PeraAsset } from '../../models'
import {
    assetsChainAdapters,
    type AssetChainDataCodec,
} from '../../chain-adapter'
import { registerFakeAssetsAdapter } from '../../__tests__/fakeAssetsChain'
import {
    upsertAssets,
    upsertNodeAssets,
    getAssetsByIds,
    updateAssetPeraMetadata,
    clearDeviceMarks,
    deleteAssets,
    expireAllAssets,
    peraAssetFromJoinRow,
} from '../metadataRepository'
import { AssetsPeraSchema } from '../schema'
import { getStaleOrMissingAssetIds } from '../syncQueries'
import {
    upsertAssetPrices,
    getAssetPricesByIds,
    deleteAssetPrices,
} from '../pricesRepository'

const MAINNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'mainnet',
} as const
const TESTNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'testnet',
} as const

const creatorCodec: AssetChainDataCodec = {
    encode: asset => ({
        family: 'algorand',
        creatorAddress: asset.creator.address,
    }),
    decode: data => ({
        creator: {
            address: data.family === 'algorand' ? data.creatorAddress : '',
        },
    }),
}

describe('asset metadata repository', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        registerFakeAssetsAdapter({ chainData: creatorCodec })
    })

    afterEach(() => {
        vi.useRealTimers()
        assetsChainAdapters.reset()
        teardown()
    })

    const readTimestamps = async (
        assetId: string,
    ): Promise<{ firstSeenAt: number | null; updatedAt: number }> => {
        const rows = (await db.all(
            sql`select first_seen_at, updated_at from assets_pera where asset_id = ${assetId}`,
        )) as Array<[number | null, number]>
        return { firstSeenAt: rows[0]![0], updatedAt: rows[0]![1] }
    }

    const makeAsset = (overrides: Partial<PeraAsset> = {}): PeraAsset => ({
        assetId: '31566704',
        decimals: 6,
        creator: { address: 'ABC123' },
        totalSupply: new Decimal('10000000000'),
        name: 'USD Coin',
        unitName: 'USDC',
        url: 'https://usdc.example.com',
        peraMetadata: {
            isDeleted: false,
            verificationTier: 'verified',
            isFavorited: true,
        },
        ...overrides,
    })

    describe('assets', () => {
        it('stores only the half already written once the database is cleared', async () => {
            const write = expect(
                upsertAssets({
                    db,
                    items: [makeAsset()],
                    scope: MAINNET_SCOPE,
                }),
            ).rejects.toThrow(DatabaseClearedError)
            await endDatabaseSessions()
            await write

            expect(await db.select().from(AssetsPeraSchema).all()).toEqual([])
        })

        it('inserts and retrieves assets', async () => {
            await upsertAssets({
                db,
                items: [makeAsset()],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(1)
            expect(result[0].assetId).toBe('31566704')
            expect(result[0].name).toBe('USD Coin')
            expect(result[0].decimals).toBe(6)
            expect(result[0].totalSupply.toString()).toBe('10000000000')
            expect(result[0].creator.address).toBe('ABC123')
        })

        it('reads each base58 id by its exact letter case', async () => {
            const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
            await upsertAssets({
                db,
                items: [
                    makeAsset({ assetId: mint, name: 'Mint' }),
                    makeAsset({ assetId: mint.toLowerCase(), name: 'Twin' }),
                ],
                scope: MAINNET_SCOPE,
            })

            const read = async (assetId: string) =>
                (
                    await getAssetsByIds({
                        db,
                        assetIds: [assetId],
                        scope: MAINNET_SCOPE,
                    })
                ).map(asset => asset.name)

            expect(await read(mint)).toEqual(['Mint'])
            expect(await read(mint.toLowerCase())).toEqual(['Twin'])
        })

        it('reads only unverified and untiered rows when asked for unvetted ones', async () => {
            const tiered = (
                assetId: string,
                verificationTier: 'verified' | 'unverified' | 'suspicious',
            ) =>
                makeAsset({
                    assetId,
                    peraMetadata: { isDeleted: false, verificationTier },
                })
            await upsertAssets({
                db,
                items: [
                    tiered('1', 'verified'),
                    tiered('2', 'unverified'),
                    tiered('3', 'suspicious'),
                ],
                scope: MAINNET_SCOPE,
            })
            await upsertNodeAssets({
                db,
                items: [makeAsset({ assetId: '4', peraMetadata: undefined })],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['1', '2', '3', '4'],
                scope: MAINNET_SCOPE,
                isUnvettedOnly: true,
            })

            expect(result.map(asset => asset.assetId).sort()).toEqual([
                '2',
                '4',
            ])
        })

        it('stores no chain data and reads an empty creator when the chain keeps none', async () => {
            registerFakeAssetsAdapter()
            await upsertAssets({
                db,
                items: [makeAsset()],
                scope: MAINNET_SCOPE,
            })

            const stored = await db.values(
                sql`select chain_data from assets_node where asset_id = '31566704'`,
            )
            const [asset] = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(stored).toEqual([[null]])
            expect(asset!.creator).toEqual({ address: '' })
        })

        it('reads the creator of a joined row through the codec, and an empty one without chain data', () => {
            const row = {
                assetId: '31566704',
                decimals: 6,
                totalSupply: '10000000000',
                name: 'USD Coin',
                unitName: 'USDC',
                url: null,
                metadata: null,
                peraMetadataJson: null,
            }

            expect(
                peraAssetFromJoinRow(
                    {
                        ...row,
                        chainData: JSON.stringify({
                            family: 'algorand',
                            creatorAddress: 'ABC123',
                        }),
                    },
                    MAINNET_SCOPE.chainId,
                )?.creator,
            ).toEqual({ address: 'ABC123' })
            expect(
                peraAssetFromJoinRow(
                    { ...row, chainData: null },
                    MAINNET_SCOPE.chainId,
                )?.creator,
            ).toEqual({ address: '' })
        })

        it('updates existing assets on conflict', async () => {
            await upsertAssets({
                db,
                items: [makeAsset({ name: 'Old Name' })],
                scope: MAINNET_SCOPE,
            })
            await upsertAssets({
                db,
                items: [makeAsset({ name: 'New Name' })],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(1)
            expect(result[0].name).toBe('New Name')
        })

        it('returns empty array for unknown IDs', async () => {
            const result = await getAssetsByIds({
                db,
                assetIds: ['999999'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(0)
        })

        it('keeps first_seen_at at the first sighting across refetches', async () => {
            // The unclassified-recheck window is measured from this column, so
            // a refetch bumping it would keep an asset "newly seen" forever.
            vi.useFakeTimers()
            vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
            await upsertAssets({
                db,
                items: [makeAsset()],
                scope: MAINNET_SCOPE,
            })
            const first = await readTimestamps('31566704')

            vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
            await upsertAssets({
                db,
                items: [makeAsset()],
                scope: MAINNET_SCOPE,
            })
            const second = await readTimestamps('31566704')

            expect(second.firstSeenAt).toBe(first.firstSeenAt)
            expect(second.updatedAt).toBeGreaterThan(first.updatedAt)
        })

        it('returns empty array for empty input', async () => {
            const result = await getAssetsByIds({
                db,
                assetIds: [],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(0)
        })

        it('isolates assets by network', async () => {
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100' })],
                scope: MAINNET_SCOPE,
            })
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100', name: 'Testnet Asset' })],
                scope: TESTNET_SCOPE,
            })

            const mainnet = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })
            const testnet = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: TESTNET_SCOPE,
            })

            expect(mainnet).toHaveLength(1)
            expect(mainnet[0].name).toBe('USD Coin')
            expect(testnet).toHaveLength(1)
            expect(testnet[0].name).toBe('Testnet Asset')
        })

        it('round-trips PeraAssetMetadata correctly', async () => {
            const asset = makeAsset({
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'verified',
                    isFavorited: true,
                    isPriceAlertEnabled: false,
                    logo: 'https://logo.png',
                },
            })

            await upsertAssets({ db, items: [asset], scope: MAINNET_SCOPE })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result[0].peraMetadata?.isFavorited).toBe(true)
            expect(result[0].peraMetadata?.logo).toBe('https://logo.png')
        })

        it('handles multiple assets in a single batch', async () => {
            const items = [
                makeAsset({ assetId: '1', name: 'Asset 1' }),
                makeAsset({ assetId: '2', name: 'Asset 2' }),
                makeAsset({ assetId: '3', name: 'Asset 3' }),
            ]

            await upsertAssets({ db, items, scope: MAINNET_SCOPE })

            const result = await getAssetsByIds({
                db,
                assetIds: ['1', '2', '3'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(3)
        })

        it('does nothing for empty items', async () => {
            await upsertAssets({ db, items: [], scope: MAINNET_SCOPE })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(0)
        })
    })

    describe('updateAssetPeraMetadata', () => {
        it('updates specific metadata fields without overwriting others', async () => {
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: false,
                            isPriceAlertEnabled: false,
                            logo: 'https://logo.png',
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

            await updateAssetPeraMetadata({
                db,
                assetId: '31566704',
                scope: MAINNET_SCOPE,
                updates: { isFavorited: true },
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result[0].peraMetadata?.isFavorited).toBe(true)
            expect(result[0].peraMetadata?.isPriceAlertEnabled).toBe(false)
            expect(result[0].peraMetadata?.logo).toBe('https://logo.png')
        })

        it('updates isPriceAlertEnabled without overwriting isFavorited', async () => {
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: true,
                            isPriceAlertEnabled: false,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

            await updateAssetPeraMetadata({
                db,
                assetId: '31566704',
                scope: MAINNET_SCOPE,
                updates: { isPriceAlertEnabled: true },
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            expect(result[0].peraMetadata?.isFavorited).toBe(true)
            expect(result[0].peraMetadata?.isPriceAlertEnabled).toBe(true)
        })

        it('does nothing when asset does not exist', async () => {
            await updateAssetPeraMetadata({
                db,
                assetId: '999999',
                scope: MAINNET_SCOPE,
                updates: { isFavorited: true },
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['999999'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(0)
        })
    })

    describe('sync merges the cross-chain group by presence', () => {
        const USDC_GROUP = { id: 'usdc', name: 'USD Coin', symbol: 'USDC' }

        const syncWithGroup = (
            crossChainAssetGroup?: typeof USDC_GROUP | null,
        ) =>
            upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            crossChainAssetGroup,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

        const storedGroup = async () =>
            (
                await getAssetsByIds({
                    db,
                    assetIds: ['31566704'],
                    scope: MAINNET_SCOPE,
                })
            )[0]?.peraMetadata?.crossChainAssetGroup

        it('keeps the stored group when a source does not carry one', async () => {
            await syncWithGroup(USDC_GROUP)

            await syncWithGroup(undefined)

            expect(await storedGroup()).toEqual(USDC_GROUP)
        })

        it('clears the stored group when a source says the asset is in none', async () => {
            await syncWithGroup(USDC_GROUP)

            await syncWithGroup(null)

            expect(await storedGroup()).toBeNull()
        })

        it('leaves the group unread when no read has answered for it', async () => {
            await syncWithGroup(undefined)

            expect(await storedGroup()).toBeUndefined()
        })
    })

    describe('sync merges device-specific fields by null-ness', () => {
        it('preserves isFavorited and isPriceAlertEnabled when the sync response omits them (null)', async () => {
            // Initial sync stores asset with defaults
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: false,
                            isPriceAlertEnabled: false,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

            // User toggles favorite and price alert
            await updateAssetPeraMetadata({
                db,
                assetId: '31566704',
                scope: MAINNET_SCOPE,
                updates: { isFavorited: true, isPriceAlertEnabled: true },
            })

            // A non-device-scoped (V1) sync response carries no favorite /
            // price-alert state, so those fields arrive as null/undefined.
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: undefined,
                            isPriceAlertEnabled: undefined,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            // Null incoming values keep the existing local state
            expect(result[0].peraMetadata?.isFavorited).toBe(true)
            expect(result[0].peraMetadata?.isPriceAlertEnabled).toBe(true)
        })

        it('overwrites isFavorited and isPriceAlertEnabled when the sync response includes them (non-null)', async () => {
            // A prior toggle set the device-specific flags locally
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: false,
                            isPriceAlertEnabled: false,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })
            await updateAssetPeraMetadata({
                db,
                assetId: '31566704',
                scope: MAINNET_SCOPE,
                updates: { isFavorited: true, isPriceAlertEnabled: true },
            })

            // A device-scoped (V2) response carries this device's real state:
            // no longer favorited / alerting. Non-null values overwrite.
            await upsertAssets({
                db,
                items: [
                    makeAsset({
                        peraMetadata: {
                            isDeleted: false,
                            verificationTier: 'verified',
                            isFavorited: false,
                            isPriceAlertEnabled: false,
                        },
                    }),
                ],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetsByIds({
                db,
                assetIds: ['31566704'],
                scope: MAINNET_SCOPE,
            })

            // Non-null incoming values win over the stale local toggle values
            expect(result[0].peraMetadata?.isFavorited).toBe(false)
            expect(result[0].peraMetadata?.isPriceAlertEnabled).toBe(false)
        })
    })

    describe('expireAllAssets', () => {
        it('makes every scope stale while keeping the rows and favourites', async () => {
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100' })],
                scope: MAINNET_SCOPE,
            })
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '200' })],
                scope: TESTNET_SCOPE,
            })

            await expireAllAssets({ db })

            const ttlMs = 60 * 60 * 1000
            await expect(
                getStaleOrMissingAssetIds({
                    db,
                    assetIds: ['100'],
                    scope: MAINNET_SCOPE,
                    ttlMs,
                }),
            ).resolves.toEqual(['100'])
            await expect(
                getStaleOrMissingAssetIds({
                    db,
                    assetIds: ['200'],
                    scope: TESTNET_SCOPE,
                    ttlMs,
                }),
            ).resolves.toEqual(['200'])
            const [kept] = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })
            expect(kept?.peraMetadata?.isFavorited).toBe(true)
        })
    })

    describe('deleteAssets / deleteAssetPrices', () => {
        it('deletes node + pera rows for the given ids on the given network', async () => {
            await upsertAssets({
                db,
                items: [
                    makeAsset({ assetId: '100' }),
                    makeAsset({ assetId: '200' }),
                ],
                scope: MAINNET_SCOPE,
            })

            await deleteAssets({ db, assetIds: ['100'], scope: MAINNET_SCOPE })

            const remaining = await getAssetsByIds({
                db,
                assetIds: ['100', '200'],
                scope: MAINNET_SCOPE,
            })
            expect(remaining.map(a => a.assetId)).toEqual(['200'])
        })

        it('does not touch assets on a different network', async () => {
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100' })],
                scope: MAINNET_SCOPE,
            })
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100' })],
                scope: TESTNET_SCOPE,
            })

            await deleteAssets({ db, assetIds: ['100'], scope: MAINNET_SCOPE })

            const mainnet = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })
            const testnet = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: TESTNET_SCOPE,
            })
            expect(mainnet).toHaveLength(0)
            expect(testnet).toHaveLength(1)
        })

        it('is a no-op for an empty id list', async () => {
            await upsertAssets({
                db,
                items: [makeAsset({ assetId: '100' })],
                scope: MAINNET_SCOPE,
            })

            await deleteAssets({ db, assetIds: [], scope: MAINNET_SCOPE })

            const remaining = await getAssetsByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })
            expect(remaining).toHaveLength(1)
        })

        it('deletes prices for the given ids on the given network', async () => {
            await upsertAssetPrices({
                db,
                prices: [
                    { assetId: '100', usdPrice: new Decimal('1.5') },
                    { assetId: '200', usdPrice: new Decimal('2.5') },
                ],
                scope: MAINNET_SCOPE,
            })

            await deleteAssetPrices({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })

            const remaining = await getAssetPricesByIds({
                db,
                assetIds: ['100', '200'],
                scope: MAINNET_SCOPE,
            })
            expect(remaining.map(p => p.assetId)).toEqual(['200'])
        })
    })

    describe('clearDeviceMarks', () => {
        const mark = (
            assetId: string,
            scope: typeof MAINNET_SCOPE | typeof TESTNET_SCOPE,
            updates: Partial<PeraAsset['peraMetadata']>,
        ) => updateAssetPeraMetadata({ db, assetId, scope, updates })
        const marksIn = async (
            scope: typeof MAINNET_SCOPE | typeof TESTNET_SCOPE,
        ) => {
            const rows = await db.select().from(AssetsPeraSchema).all()
            return rows
                .filter(row => row.scope === toScopeKey(scope))
                .map(({ assetId, isFavorited, peraMetadataJson }) => {
                    const meta = JSON.parse(peraMetadataJson ?? '{}')
                    return [
                        assetId,
                        isFavorited,
                        meta.isFavorited,
                        meta.isPriceAlertEnabled,
                    ]
                })
        }

        it('spares a mark that is set while it is held up', async () => {
            let release: () => void = () => undefined
            const held = new Promise<void>(resolve => {
                release = resolve
            })
            const now = vi.spyOn(Date, 'now')
            now.mockReturnValue(1000)
            await mark('1', MAINNET_SCOPE, { isFavorited: true })
            await mark('2', MAINNET_SCOPE, { isFavorited: true })

            const slow = new Proxy(db, {
                get: (target, key) =>
                    key === 'update'
                        ? (...args: Parameters<Database['update']>) => ({
                              set: (values: object) => ({
                                  where: (condition: SQL) => ({
                                      run: async () => {
                                          await held
                                          await target
                                              .update(...args)
                                              .set(values)
                                              .where(condition)
                                              .run()
                                      },
                                  }),
                              }),
                          })
                        : Reflect.get(target, key),
            })
            const clearing = clearDeviceMarks({ db: slow, deployment: 'live' })
            now.mockReturnValue(1001)
            await mark('2', MAINNET_SCOPE, { isPriceAlertEnabled: true })
            release()
            await clearing
            now.mockRestore()

            expect(await marksIn(MAINNET_SCOPE)).toEqual([
                ['1', false, false, false],
                ['2', true, true, true],
            ])
        })

        it('drops both marks of its deployment and nothing else', async () => {
            await mark('1', MAINNET_SCOPE, { isFavorited: true })
            await mark('2', MAINNET_SCOPE, {
                isPriceAlertEnabled: true,
                verificationTier: 'verified',
                description: 'Kept',
            })
            await mark('1', TESTNET_SCOPE, {
                isFavorited: true,
                isPriceAlertEnabled: true,
            })

            await clearDeviceMarks({ db, deployment: 'live' })

            expect(await marksIn(MAINNET_SCOPE)).toEqual([
                ['1', false, false, false],
                ['2', false, false, false],
            ])
            expect(await marksIn(TESTNET_SCOPE)).toEqual([
                ['1', true, true, true],
            ])
            const rows = await db.select().from(AssetsPeraSchema).all()
            const untouched = rows.find(
                row =>
                    row.assetId === '2' &&
                    row.scope === toScopeKey(MAINNET_SCOPE),
            )
            expect(
                JSON.parse(untouched?.peraMetadataJson ?? '{}'),
            ).toMatchObject({
                verificationTier: 'verified',
                description: 'Kept',
            })
        })
    })
})
