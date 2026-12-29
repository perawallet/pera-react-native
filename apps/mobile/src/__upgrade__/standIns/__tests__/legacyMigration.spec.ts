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

import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { CapturedSnapshot } from '../../../../../../tools/release-fixtures/snapshot'
import { seedBoot } from './seedEnv'

const read = { status: 'read', value: 'AQID' }
const absent = { status: 'absent' }

const LEGACY = {
    data: {
        accounts: [
            { address: 'A', secretKey: read },
            { address: 'W', secretKey: absent },
        ],
        hdWallets: [
            {
                walletId: 'w1',
                entropy: read,
                keys: [{ address: 'H', privateKey: read }],
            },
        ],
    },
    plans: [{ dbName: 'db' }],
}

const PROVEN = [
    { kind: 'account-key' as const, address: 'A' },
    { kind: 'hd-wallet' as const, walletId: 'w1' },
    { kind: 'hd-address-key' as const, walletId: 'w1', address: 'H' },
]

const roots: string[] = []

const bootWith = async (legacy: CapturedSnapshot['legacy']) => {
    roots.push(seedBoot({ mmkv: {}, keychain: {}, databaseSql: '', legacy }))
    return import('../legacyMigration')
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true })
})

describe('the LegacyMigration stand-in', () => {
    it('is for a set that holds a Pera 6 store', async () => {
        expect((await bootWith(LEGACY)).isPera6Set()).toBe(true)
        expect((await bootWith(undefined)).isPera6Set()).toBe(false)
    })

    // The import zeroes the secrets it is handed.
    it('hands out a fresh copy of the payload on every read', async () => {
        const { legacyMigrationModule } = await bootWith(LEGACY)
        const module = legacyMigrationModule()

        const first = (await module.getLegacyData()) as typeof LEGACY.data
        first.accounts[0].secretKey = absent

        await expect(module.getLegacyData()).resolves.toEqual(LEGACY.data)
        await expect(module.getMigrationPlans()).resolves.toEqual(LEGACY.plans)
    })

    it.each(PROVEN.map((ref, index) => [ref.kind, index]))(
        'refuses a wipe that leaves out an %s, and keeps everything',
        async (_kind, index) => {
            const { legacyMigrationModule, legacyState } =
                await bootWith(LEGACY)
            const module = legacyMigrationModule()
            const scope = PROVEN.filter((_ref, at) => at !== index)

            await expect(
                module.wipeMigratedLegacyData(2, scope, ['sandbox']),
            ).rejects.toThrow('unproven secret')

            await expect(module.hasLegacyData()).resolves.toBe(true)
            expect(legacyState()).toEqual(LEGACY)
        },
    )

    it('holds nothing after a wipe of every secret', async () => {
        const { legacyMigrationModule, legacyState } = await bootWith(LEGACY)
        const module = legacyMigrationModule()

        await module.wipeMigratedLegacyData(2, PROVEN, ['sandbox'])

        await expect(module.hasLegacyData()).resolves.toBe(false)
        await expect(module.getMigrationPlans()).resolves.toEqual([])
        expect(legacyState()).toBeUndefined()
    })
})
