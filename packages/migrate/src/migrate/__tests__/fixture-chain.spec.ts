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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { fixtureAuthorityAt } from '@perawallet/wallet-core-chain-fixture/authorities'
import {
    FIXTURE_CHAIN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureMigrationAdapter } from '@perawallet/wallet-core-chain-fixture/migrate'
import { readAbsent, readValue } from '@perawallet/wallet-core-shared'
import type { LegacyAccount } from '@perawallet/wallet-extension-platform'

const { accountsStore } = vi.hoisted(() => {
    const store = {
        accounts: [] as WalletAccount[],
        manualOrder: [] as string[],
        setAccounts: (accounts: WalletAccount[]) => {
            store.accounts = accounts
        },
        setManualAccountOrder: (order: string[]) => {
            store.manualOrder = order
        },
    }
    return { accountsStore: store }
})

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: { getState: () => accountsStore },
    chainAccountOf: (account: WalletAccount, chainId: 'fixturehex') =>
        account.chains[chainId as keyof WalletAccount['chains']],
    isDelegatedAccount: () => false,
    isWatchAccount: (account: WalletAccount) =>
        account.custody.kind === 'watch',
    migrationAccountKindOf: (account: WalletAccount) => account.custody.kind,
}))

// Stands in for the keystore: a local account holds its key.
vi.mock('../legacyAccountKey', () => ({
    walletAccountHoldsLegacyKey: (account: WalletAccount) =>
        account.custody.kind === 'local',
}))

vi.mock('../../store', () => ({
    useMigrationGateStore: {
        getState: () => ({ removedAccountAddresses: [] }),
    },
}))

import { migrationChainAdapters } from '../../chain-adapter'
import { runMigrationLoop } from '../runMigrationLoop'

const KEYED = `fx${'a'.repeat(40)}`
const WATCHED = `fx${'b'.repeat(40)}`
const AUTHORITY = `fx${'c'.repeat(40)}`

const legacyAccount = (overrides: Partial<LegacyAccount>): LegacyAccount =>
    ({
        address: KEYED,
        name: '',
        type: 'standard',
        preferredOrder: 0,
        isBackedUp: false,
        secretKey: readValue(new Uint8Array(32).fill(1)),
        hdSeedId: null,
        ledger: null,
        joint: null,
        authAddress: null,
        ...overrides,
    }) as LegacyAccount

describe('legacy migration onto a chain of another family', () => {
    beforeEach(() => {
        accountsStore.accounts = []
        migrationChainAdapters.reset()
        migrationChainAdapters.register(fixtureMigrationAdapter)
    })

    it("imports each account through the chain's adapter", async () => {
        // The store's part of an import: the new record is in it on return.
        const importAccount = vi.fn(async () => {
            const imported: WalletAccount = {
                id: 'keyed',
                name: '',
                custody: { kind: 'local', seed: null },
                chains: {
                    [FIXTURE_CHAIN_ID]: { address: KEYED, keyPairId: 'key' },
                },
            }
            accountsStore.setAccounts([...accountsStore.accounts, imported])
            return imported
        })

        const result = await runMigrationLoop({
            chainId: FIXTURE_CHAIN_ID,
            accounts: [
                legacyAccount({ name: 'Savings', preferredOrder: 1 }),
                legacyAccount({
                    address: WATCHED,
                    type: 'watch',
                    secretKey: readAbsent(),
                    authAddress: AUTHORITY,
                }),
            ],
            hdSeeds: [],
            importAccount,
            createHdWalletAccount: vi.fn(),
            createHDWalletKey: vi.fn(),
            hasSeedWithEntropy: () => false,
        })

        expect(importAccount).toHaveBeenCalledOnce()
        expect(result).toMatchObject({
            imported: 2,
            failed: [],
            results: {
                [KEYED]: 'carried-over-with-key',
                [WATCHED]: 'carried-over-without-key',
            },
        })
        expect(accountsStore.accounts.map(({ name }) => name)).toContain(
            'Savings',
        )
        expect(fixtureAuthorityAt(fixtureScope(), WATCHED)).toBe(AUTHORITY)
    })
})
