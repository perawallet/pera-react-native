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
import {
    DB_WRITE_CHUNK_SIZE,
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    upsertAssetPrices,
    getAssetPricesByIds,
    recordPriceMisses,
    clearPriceMisses,
    getPriceMissAssetIds,
} from '../pricesRepository'
import { AssetPricesSchema } from '../schema'
import { getStaleOrMissingPriceAssetIds } from '../syncQueries'

const MAINNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'mainnet',
} as const
const TESTNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'testnet',
} as const

describe('asset prices repository', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        vi.useRealTimers()
        teardown()
    })

    describe('asset prices', () => {
        it('inserts and retrieves prices', async () => {
            await upsertAssetPrices({
                db,
                prices: [
                    { assetId: '100', usdPrice: new Decimal('1.50') },
                    { assetId: '200', usdPrice: new Decimal('0.75') },
                ],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetPricesByIds({
                db,
                assetIds: ['100', '200'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(2)
            expect(result.find(r => r.assetId === '100')?.usdPrice).toEqual(
                new Decimal('1.5'),
            )
        })

        it('reads each base58 id by its exact letter case', async () => {
            const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
            await upsertAssetPrices({
                db,
                prices: [
                    { assetId: mint, usdPrice: new Decimal('1') },
                    {
                        assetId: mint.toLowerCase(),
                        usdPrice: new Decimal('2'),
                    },
                ],
                scope: MAINNET_SCOPE,
            })

            const read = async (assetId: string) =>
                (
                    await getAssetPricesByIds({
                        db,
                        assetIds: [assetId],
                        scope: MAINNET_SCOPE,
                    })
                ).map(price => price.usdPrice.toString())

            expect(await read(mint)).toEqual(['1'])
            expect(await read(mint.toLowerCase())).toEqual(['2'])
        })

        it('reads the 24h move back with each price, and none where none was stored', async () => {
            await upsertAssetPrices({
                db,
                prices: [
                    {
                        assetId: '100',
                        usdPrice: new Decimal('1'),
                        usdChange24hPercent: new Decimal('2.13'),
                    },
                    { assetId: '200', usdPrice: new Decimal('3') },
                ],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetPricesByIds({
                db,
                assetIds: ['100', '200'],
                scope: MAINNET_SCOPE,
            })

            expect(
                result.find(r => r.assetId === '100')?.usdChange24hPercent,
            ).toEqual(new Decimal('2.13'))
            expect(
                result.find(r => r.assetId === '200')?.usdChange24hPercent,
            ).toBeUndefined()
        })

        it('stores the 24h move, and a later upsert without one clears it', async () => {
            const readMove = async () =>
                (
                    await db
                        .select({
                            move: AssetPricesSchema.usdChange24hPercent,
                        })
                        .from(AssetPricesSchema)
                        .all()
                )[0]?.move

            await upsertAssetPrices({
                db,
                prices: [
                    {
                        assetId: '100',
                        usdPrice: new Decimal('1'),
                        usdChange24hPercent: new Decimal('-3.18'),
                    },
                ],
                scope: MAINNET_SCOPE,
            })
            expect(await readMove()).toEqual(new Decimal('-3.18'))

            await upsertAssetPrices({
                db,
                prices: [{ assetId: '100', usdPrice: new Decimal('1.1') }],
                scope: MAINNET_SCOPE,
            })
            expect(await readMove()).toBeNull()
        })

        it('reads a non-numeric asset id back byte-identical', async () => {
            // A checksummed ERC-20 address; a decimal-mapped column parsed it as hex.
            const erc20 = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
            await upsertAssetPrices({
                db,
                prices: [{ assetId: erc20, usdPrice: new Decimal('1') }],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetPricesByIds({
                db,
                assetIds: [erc20],
                scope: MAINNET_SCOPE,
            })

            expect(result.map(r => r.assetId)).toEqual([erc20])
        })

        it('updates existing prices on conflict', async () => {
            await upsertAssetPrices({
                db,
                prices: [{ assetId: '100', usdPrice: new Decimal('1.00') }],
                scope: MAINNET_SCOPE,
            })

            await upsertAssetPrices({
                db,
                prices: [{ assetId: '100', usdPrice: new Decimal('2.00') }],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetPricesByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(1)
            expect(result[0].usdPrice).toEqual(new Decimal('2'))
        })

        it('scopes prices to their network', async () => {
            await upsertAssetPrices({
                db,
                prices: [{ assetId: '100', usdPrice: new Decimal('1.25') }],
                scope: MAINNET_SCOPE,
            })
            await upsertAssetPrices({
                db,
                prices: [{ assetId: '100', usdPrice: new Decimal('9.5') }],
                scope: TESTNET_SCOPE,
            })

            const [mainnet, testnet] = await Promise.all(
                [MAINNET_SCOPE, TESTNET_SCOPE].map(scope =>
                    getAssetPricesByIds({ db, assetIds: ['100'], scope }),
                ),
            )

            expect(mainnet.map(r => r.usdPrice)).toEqual([new Decimal('1.25')])
            expect(testnet.map(r => r.usdPrice)).toEqual([new Decimal('9.5')])
        })

        it('keeps the last duplicate price within and across chunks without rounding', async () => {
            const precisePrice = new Decimal('9007199254740993.000000000000001')
            const initialPrice = new Decimal(1)
            await upsertAssetPrices({
                db,
                scope: MAINNET_SCOPE,
                prices: [
                    { assetId: '100', usdPrice: initialPrice },
                    { assetId: '101', usdPrice: initialPrice },
                    { assetId: '100', usdPrice: precisePrice },
                    ...Array.from(
                        { length: DB_WRITE_CHUNK_SIZE - 3 },
                        (_, i) => ({
                            assetId: String(1_000 + i),
                            usdPrice: initialPrice,
                        }),
                    ),
                    { assetId: '101', usdPrice: precisePrice },
                ],
            })

            const rows = await getAssetPricesByIds({
                db,
                assetIds: ['100', '101'],
                scope: MAINNET_SCOPE,
            })

            expect(rows).toHaveLength(2)
            expect(rows).toEqual(
                expect.arrayContaining([
                    { assetId: '100', usdPrice: precisePrice },
                    { assetId: '101', usdPrice: precisePrice },
                ]),
            )
        })

        it('keeps successful chunks when a later chunk fails and accepts a retry', async () => {
            let priceWrites = 0
            const failing = createTestDatabase({
                beforeExec: statement => {
                    if (
                        /^\s*insert into "asset_prices"/i.test(statement) &&
                        ++priceWrites === 2
                    ) {
                        throw new Error('Price write failed')
                    }
                },
            })

            try {
                await runMigrations(failing.db, migrations)
                const prices = Array.from(
                    { length: DB_WRITE_CHUNK_SIZE + 1 },
                    (_, i) => ({
                        assetId: String(1_000 + i),
                        usdPrice: new Decimal(1),
                    }),
                )
                const write = {
                    db: failing.db,
                    scope: MAINNET_SCOPE,
                    prices,
                }
                const read = {
                    db: failing.db,
                    scope: MAINNET_SCOPE,
                    assetIds: prices.map(row => row.assetId),
                }
                const readPrices = async () =>
                    (await getAssetPricesByIds(read)).toSorted((a, b) =>
                        a.assetId.localeCompare(b.assetId),
                    )

                await expect(upsertAssetPrices(write)).rejects.toThrow()
                expect(await readPrices()).toEqual(
                    prices.slice(0, DB_WRITE_CHUNK_SIZE),
                )

                await upsertAssetPrices(write)
                expect(await readPrices()).toEqual(prices)
            } finally {
                failing.teardown()
            }
        })

        it('does nothing for empty prices', async () => {
            await upsertAssetPrices({
                db,
                prices: [],
                scope: MAINNET_SCOPE,
            })

            const result = await getAssetPricesByIds({
                db,
                assetIds: ['100'],
                scope: MAINNET_SCOPE,
            })

            expect(result).toHaveLength(0)
        })
    })

    describe('price misses', () => {
        it('getPriceMissAssetIds returns the recorded ids', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777', '888'],
                scope: TESTNET_SCOPE,
            })

            const result = await getPriceMissAssetIds({
                db,
                assetIds: ['777', '999'],
                scope: TESTNET_SCOPE,
            })

            expect(result).toEqual(['777'])
        })

        it('getPriceMissAssetIds ignores a miss recorded in another scope', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: MAINNET_SCOPE,
            })

            const result = await getPriceMissAssetIds({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            expect(result).toEqual([])
        })

        it('getPriceMissAssetIds drops an id once its miss is cleared', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })
            await clearPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            const result = await getPriceMissAssetIds({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            expect(result).toEqual([])
        })

        it('getPriceMissAssetIds returns an empty list for no ids', async () => {
            const result = await getPriceMissAssetIds({
                db,
                assetIds: [],
                scope: TESTNET_SCOPE,
            })

            expect(result).toEqual([])
        })

        it('defers ids with a fresh miss row when missRetryMs is given', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['777', '888'],
                scope: TESTNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: 10 * 60 * 1000,
            })

            expect(result).toEqual(['888'])
        })

        it('does not defer misses when missRetryMs is omitted', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
                ttlMs: 60_000,
            })

            expect(result).toEqual(['777'])
        })

        it('returns ids again once the miss row is older than missRetryMs', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: -1,
            })

            expect(result).toEqual(['777'])
        })

        it('clearPriceMisses makes an id fetchable again immediately', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            await clearPriceMisses({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['777'],
                scope: TESTNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: 10 * 60 * 1000,
            })

            expect(result).toEqual(['777'])
        })

        it('scopes miss rows to their network', async () => {
            await recordPriceMisses({
                db,
                assetIds: ['888'],
                scope: TESTNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['888'],
                scope: MAINNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: 10 * 60 * 1000,
            })

            expect(result).toEqual(['888'])
        })

        it('defers every miss on a large portfolio (no fixed cap)', async () => {
            const manyIds = Array.from({ length: 600 }, (_, i) => `${1000 + i}`)
            await recordPriceMisses({
                db,
                assetIds: manyIds,
                scope: MAINNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: manyIds,
                scope: MAINNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: 10 * 60 * 1000,
            })

            expect(result).toEqual([])
        })

        it('a fresh price row wins even when a stale-price id also has a fresh miss row', async () => {
            await upsertAssetPrices({
                db,
                prices: [{ assetId: '555', usdPrice: new Decimal('1.0') }],
                scope: MAINNET_SCOPE,
            })
            await recordPriceMisses({
                db,
                assetIds: ['555'],
                scope: MAINNET_SCOPE,
            })

            const result = await getStaleOrMissingPriceAssetIds({
                db,
                assetIds: ['555'],
                scope: MAINNET_SCOPE,
                ttlMs: 60_000,
                missRetryMs: 10 * 60 * 1000,
            })

            expect(result).toEqual([])
        })
    })
})
