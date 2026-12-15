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

import { describe, expect, it, vi } from 'vitest'
import phishingLists from '../../../../../packages/site-safety/src/bundled/phishing-lists.json'

// The real encoder is chain-algorand's, which needs a device runtime.
vi.mock('../../data/addresses', async () => ({
    encodeAlgorandAddress: (await import('algosdk')).encodeAddress,
}))
vi.mock('@perawallet/wallet-core-database', () => ({
    forEachWriteChunk: vi.fn(),
    getDatabase: vi.fn(),
    initializeDatabase: vi.fn(),
    deleteDatabase: vi.fn(),
    migrations: {},
}))

const {
    LARGE_DATABASE_BUDGET_MS,
    PRODUCTION_DATABASE_PROFILE,
    findBudgetProblems,
    findFillProblems,
    migrationTimings,
} = await import('../largeDatabase')

describe('migrationTimings', () => {
    it('times the first migration from the start and each next from the one before', () => {
        const timings = migrationTimings(
            [
                { tag: '0027_a', createdAt: 1_300 },
                { tag: '0028_b', createdAt: 4_800 },
            ],
            1_000,
        )

        expect(timings).toEqual([
            { tag: '0027_a', ms: 300 },
            { tag: '0028_b', ms: 3_500 },
        ])
    })

    it('never reports a negative time for a clock that stepped back', () => {
        expect(
            migrationTimings([{ tag: '0027_a', createdAt: 900 }], 1_000),
        ).toEqual([{ tag: '0027_a', ms: 0 }])
    })
})

describe('findBudgetProblems', () => {
    const timings = [
        { tag: '0027_a', ms: 300 },
        { tag: '0028_b', ms: 9_000 },
    ]

    it('is empty at or under the budget', () => {
        expect(findBudgetProblems(10_000, timings, 10_000)).toEqual([])
    })

    it('names the total, the budget and the slowest migration over it', () => {
        expect(findBudgetProblems(12_500, timings, 10_000)).toEqual([
            'launch took 12500 ms, over the 10000 ms budget; slowest migration 0028_b took 9000 ms',
        ])
    })

    it('still fails when no migration ran and the open itself was slow', () => {
        expect(findBudgetProblems(12_500, [], 10_000)).toEqual([
            'launch took 12500 ms, over the 10000 ms budget',
        ])
    })

    it('has a budget under the iOS launch watchdog', () => {
        expect(LARGE_DATABASE_BUDGET_MS).toBeLessThan(20_000)
    })
})

describe('PRODUCTION_DATABASE_PROFILE', () => {
    it('writes at least as many phishing rows as the bundled snapshot holds', () => {
        const lines = (value: string) =>
            value.split('\n').filter(line => line.length > 0).length
        const sources: Array<Record<string, string>> = Object.values(
            phishingLists.sources,
        )
        const domains = sources.reduce(
            (total, source) =>
                total +
                lines(source.deny) +
                lines(source.allow) +
                lines(source.impersonationTargets),
            0,
        )
        const addresses = sources.reduce(
            (total, source) => total + lines(source.addresses),
            0,
        )

        expect(
            PRODUCTION_DATABASE_PROFILE.phishingDomains,
        ).toBeGreaterThanOrEqual(domains)
        expect(
            PRODUCTION_DATABASE_PROFILE.phishingAddresses,
        ).toBeGreaterThanOrEqual(addresses)
    })
})

describe('findFillProblems', () => {
    const { accounts, assets, heavyAccountHoldings, holdingsPerAccount } =
        PRODUCTION_DATABASE_PROFILE
    const filled = {
        assets_node: assets,
        assets_pera: assets,
        asset_prices: assets,
        account_chain_state: accounts,
        account_asset_holdings:
            heavyAccountHoldings + (accounts - 1) * holdingsPerAccount,
        transactions: PRODUCTION_DATABASE_PROFILE.transactions,
        account_transactions: PRODUCTION_DATABASE_PROFILE.transactions,
        name_cache: PRODUCTION_DATABASE_PROFILE.nameCacheEntries,
        phishing_list_domains: PRODUCTION_DATABASE_PROFILE.phishingDomains,
        phishing_list_addresses: PRODUCTION_DATABASE_PROFILE.phishingAddresses,
    }

    it('passes a fill that reached the profile', () => {
        expect(findFillProblems(filled, PRODUCTION_DATABASE_PROFILE)).toEqual(
            [],
        )
    })

    it('names a table that came up short', () => {
        const problems = findFillProblems(
            { ...filled, transactions: 10 },
            PRODUCTION_DATABASE_PROFILE,
        )

        expect(problems).toEqual([
            'transactions has 10 rows, the profile asks for 20000',
        ])
    })
})
