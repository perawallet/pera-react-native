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
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    toScopeKey,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { testAccount } from '../../__tests__/accountFactory'
import {
    fakeAccountsChain,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { addressOn, authorityOf } from '../../credentials/accessors'
import { AccountChainStateSchema, upsertAccountChainState } from '../../db'
import type { WalletAccount } from '../../models'
import { useAccountChainStateStore } from '../accountChainState'
import { hydrateAccountChainStates } from '../hydrateAccountChainStates'
import { recordAuthority } from '../recordAuthority'
import { useAccountsStore } from '../store'

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const addressOf = (account: WalletAccount): string =>
    addressOn(account, MAINNET) as string

describe('hydrateAccountChainStates', () => {
    let db: Database
    let teardown: () => void

    const seedRow = (
        address: string,
        scope: typeof MAINNET,
        authorityAddress: string | null,
    ) =>
        upsertAccountChainState({
            db,
            accountAddress: address,
            scope,
            nativeBalance: new Decimal(1_000_000),
            chainData: {
                family: 'algorand',
                minBalance: new Decimal(100_000),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
                ...(authorityAddress ? { authAddress: authorityAddress } : {}),
            },
        })

    const holdAccount = (): WalletAccount => {
        const account = testAccount('watch')
        useAccountsStore.getState().setAccounts([account])
        return account
    }

    const readPersisted = (): {
        accounts: Record<string, unknown>[]
        authorities?: Record<string, Record<string, string>>
    } =>
        JSON.parse(
            getProvider().keyValueStorage.getItem('accounts-store') as string,
        ).state

    // The first launch after the upgrade: the persisted record still carries
    // authority in the fake chain's legacy fields.
    const launchWithLegacyPayload = async (
        account: WalletAccount,
        fields: {
            authority?: string
            authorityByScope?: Record<string, string>
        },
    ): Promise<void> => {
        getProvider().keyValueStorage.setItem(
            'accounts-store',
            JSON.stringify({
                state: {
                    accounts: [
                        {
                            id: account.id,
                            address: addressOf(account),
                            custody: account.custody,
                            ...fields,
                        },
                    ],
                    selectedAccountAddress: addressOf(account),
                    sortMode: 'manual',
                    manualAccountOrder: [addressOf(account)],
                    launchAccountMode: 'lastUsed',
                    launchAccountAddress: null,
                },
                version: 3,
            }),
        )
        await useAccountsStore.persist.rehydrate()
    }

    // A cold start with no sync: memory-only state is gone, persisted state
    // reloads, and hydration runs against the same database.
    const restart = async (): Promise<void> => {
        useAccountChainStateStore.getState().resetState()
        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
    }

    beforeEach(async () => {
        registerFakeAccountsChain()
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        useAccountsStore.getState().resetState()
        useAccountChainStateStore.getState().resetState()
    })

    afterEach(() => {
        teardown()
    })

    it('gives a legacy account the auth address from its chain-state row', async () => {
        const account = holdAccount()
        await seedRow(addressOf(account), MAINNET, 'AUTH')

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('AUTH')
    })

    it("hands the slice the row's chain_data as stored", async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'AUTH')

        await hydrateAccountChainStates({ db })

        expect(
            useAccountChainStateStore.getState().states[toScopeKey(MAINNET)]?.[
                address
            ],
        ).toEqual({
            family: 'algorand',
            minBalance: new Decimal(100_000),
            status: 'Offline',
            totalAssetsOptedIn: 0,
            totalCreatedAssets: 0,
            totalAppsOptedIn: 0,
            authAddress: 'AUTH',
        })
        expect(fakeAccountsChain().adapter.toChainState).not.toHaveBeenCalled()
    })

    it('seeds a scope with no row from the per-network authority', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, {
            authorityByScope: { [toScopeKey(TESTNET)]: 'T' },
        })

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, TESTNET)).toBe('T')
    })

    it('seeds a lone scalar under the selected scope', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, { authority: 'S' })
        useNetworkStore.getState().setMode('developer')

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, TESTNET)).toBe('S')
        expect(authorityOf(account, MAINNET)).toBeNull()
    })

    it('leaves the persisted authorities object as it was while it settles', async () => {
        const account = holdAccount()
        useNetworkStore.getState().setMode('live')
        const before = { [toScopeKey(MAINNET)]: { gone: 'G' } }
        useAccountsStore.setState({
            authorities: before,
            unscopedAuthorities: { [addressOf(account)]: 'S' },
        })

        await hydrateAccountChainStates({ db })

        expect(before).toEqual({ [toScopeKey(MAINNET)]: { gone: 'G' } })
        expect(useAccountsStore.getState().authorities).toEqual({
            [toScopeKey(MAINNET)]: { [addressOf(account)]: 'S' },
        })
    })

    it('ignores the scalar once a per-network map exists', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, {
            authority: 'SCALAR',
            authorityByScope: { [toScopeKey(TESTNET)]: 'T' },
        })
        useNetworkStore.getState().setMode('live')

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, TESTNET)).toBe('T')
        expect(authorityOf(account, MAINNET)).toBeNull()
    })

    it('keeps a migrated authority across two launches without a sync', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, {
            authority: 'S',
            authorityByScope: { [toScopeKey(TESTNET)]: 'T' },
        })
        await hydrateAccountChainStates({ db })

        await restart()
        await restart()

        expect(authorityOf(account, TESTNET)).toBe('T')
    })

    it('keeps a lone scalar on the scope it resolved to, after the network changes', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, { authority: 'S' })
        useNetworkStore.getState().setMode('developer')
        await hydrateAccountChainStates({ db })
        useNetworkStore.getState().setMode('live')

        await restart()

        expect(authorityOf(account, TESTNET)).toBe('S')
        expect(authorityOf(account, MAINNET)).toBeNull()
    })

    it('never persists the stripped record without its authority', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, {
            authorityByScope: { [toScopeKey(TESTNET)]: 'T' },
        })

        await hydrateAccountChainStates({ db })

        const persisted = readPersisted()
        expect(persisted.accounts[0]).not.toHaveProperty('authorityByScope')
        expect(persisted.authorities).toEqual({
            [toScopeKey(TESTNET)]: { [addressOf(account)]: 'T' },
        })
    })

    it('keeps an authority recorded outside a sync across a restart', async () => {
        const account = holdAccount()
        recordAuthority(TESTNET, addressOf(account), 'LEDGER')
        await hydrateAccountChainStates({ db })

        await restart()

        expect(authorityOf(account, TESTNET)).toBe('LEDGER')
    })

    it('lets the row beat the record, and drops the record it supersedes', async () => {
        const account = holdAccount()
        await launchWithLegacyPayload(account, {
            authorityByScope: { [toScopeKey(MAINNET)]: 'M' },
        })
        await seedRow(addressOf(account), MAINNET, null)

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBeNull()
        expect(useAccountsStore.getState().authorities).toEqual({})
    })

    it('drops a record no held account owns', async () => {
        holdAccount()
        recordAuthority(TESTNET, 'GONE', 'AUTH')

        await hydrateAccountChainStates({ db })

        expect(useAccountsStore.getState().authorities).toEqual({})
    })

    it('drops a lone scalar no held account owns', async () => {
        holdAccount()
        useAccountsStore.setState({ unscopedAuthorities: { GONE: 'AUTH' } })

        await hydrateAccountChainStates({ db })

        expect(useAccountsStore.getState().authorities).toEqual({})
        expect(useAccountsStore.getState().unscopedAuthorities).toEqual({})
    })

    it('keeps a lone scalar unscoped until the accounts store rehydrates', async () => {
        const account = holdAccount()
        const hasHydrated = vi
            .spyOn(useAccountsStore.persist, 'hasHydrated')
            .mockReturnValue(false)
        useAccountsStore.setState({
            accounts: [],
            unscopedAuthorities: { [addressOf(account)]: 'S' },
        })

        await hydrateAccountChainStates({ db })
        hasHydrated.mockRestore()

        expect(useAccountsStore.getState().unscopedAuthorities).toEqual({
            [addressOf(account)]: 'S',
        })
        useAccountsStore.setState({ accounts: [account] })
        await hydrateAccountChainStates({ db })
        expect(authorityOf(account, MAINNET)).toBe('S')
        expect(useAccountsStore.getState().unscopedAuthorities).toEqual({})
    })

    it('keeps an entry held before hydration', async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'FROM_ROW')
        useAccountChainStateStore
            .getState()
            .setAccountChainState(MAINNET, address, {
                family: 'algorand',
                minBalance: new Decimal(0),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
                authAddress: 'LIVE',
            })

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('LIVE')
    })

    it('skips a row with an unreadable network and hydrates the rest', async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'AUTH')
        await db
            .insert(AccountChainStateSchema)
            .values({
                accountAddress: address,
                scope: 'bogus' as ChainScopeKey,
                nativeBalance: new Decimal(0),
                chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
                updatedAt: Date.now(),
            })
            .run()

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('AUTH')
    })

    it('resolves without throwing when the database rejects the read', async () => {
        teardown()

        await expect(hydrateAccountChainStates({ db })).resolves.toBeUndefined()
        expect(useAccountChainStateStore.getState().states).toEqual({})
        teardown = () => {}
    })

    describe('settling authorities', () => {
        const SETTLE_ID = 'accounts-store/settle-authorities'
        let events: MigrationOutcomeEvent[]

        const settleEvents = () =>
            events.filter(event => event.migrationId === SETTLE_ID)

        beforeEach(async () => {
            events = []
            setMigrationOutcomeSink(event => events.push(event))
            await useAccountsStore.persist.rehydrate()
        })

        afterEach(() => {
            setMigrationOutcomeSink(null)
            vi.restoreAllMocks()
        })

        it("reports a failed write when the accounts store can't persist the settled authorities", async () => {
            holdAccount()
            recordAuthority(TESTNET, 'GONE', 'AUTH')

            const storage = getProvider().keyValueStorage
            const original = storage.setItem.bind(storage)
            vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
                if (key === 'accounts-store') throw new Error('disk full')
                original(key, value)
            })

            await expect(
                hydrateAccountChainStates({ db }),
            ).resolves.toBeUndefined()

            expect(settleEvents()).toEqual([
                expect.objectContaining({
                    mechanism: 'persisted-store',
                    migrationId: SETTLE_ID,
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'write-failed',
                }),
            ])
        })

        it('skips the write when the settle changes nothing', async () => {
            const account = holdAccount()
            recordAuthority(TESTNET, addressOf(account), 'AUTH')
            await hydrateAccountChainStates({ db })
            const setItem = vi.spyOn(getProvider().keyValueStorage, 'setItem')

            await hydrateAccountChainStates({ db })

            expect(setItem).not.toHaveBeenCalledWith(
                'accounts-store',
                expect.anything(),
            )
        })

        it('reports nothing for the settle when the write succeeds', async () => {
            await hydrateAccountChainStates({ db })

            expect(settleEvents()).toEqual([])
        })
    })
})
