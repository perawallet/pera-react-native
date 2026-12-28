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

import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { runMigrations, type MigrationConfig } from '../migrator'
import { migrations } from '../migrations'
import { createTestDatabase } from '../test-utils'

const MIGRATION_TAG = '0031_history_text_asset_ids'
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const migrationsBefore = (tag: string): MigrationConfig =>
    Object.fromEntries(Object.entries(migrations).filter(([t]) => t < tag))

type Documents = [
    id: string,
    assetJson: string | null,
    balanceImpactsJson: string | null,
    chainData: string,
]

// The same row as written with numeric ids and as written today.
const documents = (
    id: string,
    assetId: (numeric: number) => number | string,
): Documents => [
    id,
    JSON.stringify({
        assetId: assetId(31566704),
        name: 'USD "Coin" é',
        unitName: 'USDC',
        decimals: 6,
    }),
    JSON.stringify([
        {
            assetId: assetId(0),
            unitName: 'ALGO',
            fractionDecimals: 6,
            amount: '-1000',
        },
        {
            assetId: '10458941',
            unitName: 'USDCa',
            fractionDecimals: 6,
            amount: '5',
        },
        {
            assetId: assetId(31566704),
            unitName: 'USDC',
            fractionDecimals: 6,
            amount: '12',
        },
    ]),
    JSON.stringify({
        algorand: {
            confirmedRound: 12345,
            applicationId: null,
            swapGroupDetail: {
                assetInId: assetId(31566704),
                assetInDecimals: 6,
                assetOutId: assetId(0),
                amountIn: '1',
                amountOut: '2',
            },
            groupId: 'GROUP',
        },
    }),
]

const UNTOUCHED: Documents[] = [
    [
        'TEXT',
        JSON.stringify({ assetId: MINT, unitName: 'USDC', decimals: 6 }),
        JSON.stringify([
            { assetId: MINT, amount: '1' },
            { assetId: MINT.toLowerCase(), amount: '2' },
        ]),
        JSON.stringify({
            algorand: {
                swapGroupDetail: { assetInId: MINT, assetOutId: '007' },
            },
        }),
    ],
    ['NULLS', null, null, '{"algorand":{"swapGroupDetail":null}}'],
    ['BROKEN', '{"assetId":1', '[{"assetId":1}', '{"algorand":'],
    ['EMPTY', '{}', '[]', '{}'],
    ['NOT_OBJECTS', null, '["x",{"assetId":1}]', '{}'],
]

describe('history text asset ids migration', () => {
    let teardown: (() => void) | undefined

    afterEach(() => {
        teardown?.()
        teardown = undefined
    })

    const migrate = async (rows: Documents[]): Promise<Documents[]> => {
        const test = createTestDatabase()
        teardown = test.teardown
        const { db } = test
        await runMigrations(db, migrationsBefore(MIGRATION_TAG))
        for (const [id, assetJson, balanceImpactsJson, chainData] of rows) {
            await db.run(sql`
                INSERT INTO transactions (
                    id, scope, tx_type, sender, status, fee,
                    asset_json, balance_impacts_json, chain_data, updated_at
                )
                VALUES (
                    ${id}, 'algorand/mainnet', 'axfer', 'SENDER', 'confirmed', '1000',
                    ${assetJson}, ${balanceImpactsJson}, ${chainData}, 1
                )
            `)
        }

        await runMigrations(db, migrations)

        return db.values<Documents>(sql`
            SELECT id, asset_json, balance_impacts_json, chain_data
            FROM transactions ORDER BY rowid
        `)
    }

    it('writes numeric ids as the text a row stored today holds', async () => {
        const rows = await migrate([documents('OLD', numeric => numeric)])

        expect(rows).toEqual([documents('OLD', String)])
    })

    it('leaves text ids, NULL columns and broken documents as they are', async () => {
        const rows = await migrate([
            documents('OLD', numeric => numeric),
            ...UNTOUCHED,
        ])

        expect(rows).toEqual([documents('OLD', String), ...UNTOUCHED])
    })
})
