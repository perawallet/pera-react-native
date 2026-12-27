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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    migrations,
    runMigrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import type { AssetPriceAnswer } from '../../chain-adapter'
import { registerFakeAssetsAdapter } from '../../__tests__/fakeAssetsChain'

const mocks = vi.hoisted(() => ({ db: undefined as unknown as Database }))

vi.mock('@perawallet/wallet-core-database', async importActual => ({
    ...(await importActual<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => mocks.db,
}))

import {
    AssetPricesSchema,
    getAssetPricesByIds,
    getPriceMissAssetIds,
} from '../../db'
import { fetchAndPersistPrices } from '../price-syncer'

const TOKEN = '123'
const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
const assetRef = { chainId: 'algorand', assetId: TOKEN } as const
const PRICED: AssetPriceAnswer[] = [{ assetRef, usdPrice: new Decimal(2) }]
const NO_PRICE: AssetPriceAnswer[] = [{ assetRef, usdPrice: null }]
const UNANSWERED: AssetPriceAnswer[] = []
const nativeRef = { chainId: 'algorand', assetId: '0' } as const
const NATIVE_PRICED: AssetPriceAnswer[] = [
    { assetRef: nativeRef, usdPrice: new Decimal('0.2') },
]
const NATIVE_NO_PRICE: AssetPriceAnswer[] = [
    { assetRef: nativeRef, usdPrice: null },
]

const AFTER_TTL_MS = 60_000
const AFTER_MISS_RETRY_MS = 11 * 60_000

describe('a stored price, over a migrated database', () => {
    let teardown: () => void
    let token: () => Promise<AssetPriceAnswer[]>
    let native: AssetPriceAnswer[]

    const pass = async (answer: AssetPriceAnswer[]) => {
        token = async () => answer
        await fetchAndPersistPrices([TOKEN], scope)
    }
    const isStored = async () =>
        (await getAssetPricesByIds({ assetIds: [TOKEN], scope })).length > 0

    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_000 })
        const test = createTestDatabase()
        teardown = test.teardown
        mocks.db = test.db
        await runMigrations(test.db, migrations)
        native = NATIVE_PRICED
        registerFakeAssetsAdapter({
            getPrices: async refs =>
                refs[0]?.assetId === TOKEN ? token() : native,
        })
        await pass(PRICED)
        vi.advanceTimersByTime(AFTER_TTL_MS)
    })

    afterEach(() => {
        vi.useRealTimers()
        teardown()
    })

    describe('stored again', () => {
        const updatedAt = async () =>
            (
                await mocks.db
                    .select({
                        assetId: AssetPricesSchema.assetId,
                        updatedAt: AssetPricesSchema.updatedAt,
                    })
                    .from(AssetPricesSchema)
                    .all()
            )
                .sort((a, b) => a.assetId.localeCompare(b.assetId))
                .map(row => row.updatedAt)
        const withChange = (
            usdPrice: string,
            usdChange24hPercent?: string,
        ): AssetPriceAnswer[] => [
            {
                assetRef,
                usdPrice: new Decimal(usdPrice),
                ...(usdChange24hPercent !== undefined && {
                    usdChange24hPercent: new Decimal(usdChange24hPercent),
                }),
            },
        ]

        it('reports no change at the same value, however it is written, and still moves its age', async () => {
            const before = await updatedAt()
            token = async () => withChange('2.00')

            await expect(
                fetchAndPersistPrices([TOKEN], scope),
            ).resolves.toEqual({ hasChanges: false })

            const after = await updatedAt()
            expect(after).toHaveLength(2)
            after.forEach((at, index) =>
                expect(at).toBe(before[index]! + AFTER_TTL_MS),
            )
        })

        it('reports a change when the price moved', async () => {
            token = async () => withChange('2.01')

            await expect(
                fetchAndPersistPrices([TOKEN], scope),
            ).resolves.toEqual({ hasChanges: true })
        })

        it('reports a change when only the 24h move appeared, changed or went', async () => {
            const results: boolean[] = []
            for (const change of ['1.5', '1.50', '1.6', undefined, undefined]) {
                token = async () => withChange('2', change)
                results.push(
                    (await fetchAndPersistPrices([TOKEN], scope)).hasChanges,
                )
                vi.advanceTimersByTime(AFTER_TTL_MS)
            }

            expect(results).toEqual([true, false, true, true, false])
        })

        it('reports a change when only the native price moved', async () => {
            native = [{ assetRef: nativeRef, usdPrice: new Decimal('0.3') }]

            await expect(
                fetchAndPersistPrices([TOKEN], scope),
            ).resolves.toEqual({ hasChanges: true })
        })
    })

    it('goes on a second "no price" answer a miss retry after the first', async () => {
        await pass(NO_PRICE)
        expect(await isStored()).toBe(true)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)

        await pass(NO_PRICE)

        expect(await isStored()).toBe(false)
    })

    it('outlives a source that prices nothing for longer than a miss retry, and goes once it prices again', async () => {
        native = NATIVE_NO_PRICE
        await pass(NO_PRICE)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        await pass(NO_PRICE)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        await pass(NO_PRICE)
        expect(await isStored()).toBe(true)

        native = NATIVE_PRICED
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        await pass(NO_PRICE)

        expect(await isStored()).toBe(false)
    })

    it('outlives two overlapping passes that both get "no price"', async () => {
        const answers: ((answer: AssetPriceAnswer[]) => void)[] = []
        token = () => new Promise(resolve => answers.push(resolve))
        const passes = [
            fetchAndPersistPrices([TOKEN], scope),
            fetchAndPersistPrices([TOKEN], scope),
        ]
        await vi.waitFor(() => expect(answers).toHaveLength(2))

        answers[0]?.(NO_PRICE)
        await passes[0]
        answers[1]?.(NO_PRICE)
        await passes[1]

        expect(await isStored()).toBe(true)
    })

    it('outlives a pass that asked before another one recorded the same fault', async () => {
        let answerNative = () => {}
        const nativeAsked = new Promise<void>(onAsked => {
            registerFakeAssetsAdapter({
                getPrices: async refs => {
                    if (refs[0]?.assetId === TOKEN) return NO_PRICE
                    await new Promise<void>(resolve => {
                        answerNative = resolve
                        onAsked()
                    })
                    return []
                },
            })
        })
        const slow = fetchAndPersistPrices([TOKEN], scope)
        await nativeAsked
        registerFakeAssetsAdapter({
            getPrices: async refs =>
                refs[0]?.assetId === TOKEN ? NO_PRICE : [],
        })
        await fetchAndPersistPrices([TOKEN], scope)
        answerNative()
        await slow

        expect(await isStored()).toBe(true)
    })

    it('outlives a "no price" answer to a request made before a priced one landed', async () => {
        await pass(NO_PRICE)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        let answer = (_: AssetPriceAnswer[]) => {}
        const asked = new Promise<void>(onAsked => {
            token = () =>
                new Promise(resolve => {
                    answer = resolve
                    onAsked()
                })
        })
        const slow = fetchAndPersistPrices([TOKEN], scope)
        await asked

        await pass(PRICED)
        answer(NO_PRICE)
        await slow

        expect(await isStored()).toBe(true)
    })

    it('outlives an unanswered id followed by one "no price", and goes on the next', async () => {
        await pass(UNANSWERED)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        await pass(NO_PRICE)
        expect(await isStored()).toBe(true)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)

        await pass(NO_PRICE)

        expect(await isStored()).toBe(false)
    })

    it('goes on two "no price" answers with an unanswered id between them', async () => {
        await pass(NO_PRICE)
        vi.advanceTimersByTime(AFTER_MISS_RETRY_MS)
        await pass(UNANSWERED)
        expect(await isStored()).toBe(true)
        vi.advanceTimersByTime(AFTER_TTL_MS)

        await pass(NO_PRICE)

        expect(await isStored()).toBe(false)
    })

    it('records a miss for an unanswered id only when no price is stored', async () => {
        await pass(UNANSWERED)
        expect(
            await getPriceMissAssetIds({ assetIds: [TOKEN], scope }),
        ).toEqual([])

        registerFakeAssetsAdapter({ getPrices: async () => [] })
        await fetchAndPersistPrices(['456'], scope)

        expect(
            await getPriceMissAssetIds({ assetIds: ['456'], scope }),
        ).toEqual(['456'])
    })
})
