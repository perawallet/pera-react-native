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

// @vitest-environment jsdom
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    createFakeKeystore,
    fakeChildKey,
    fakeSeedKey,
} from '../../../__tests__/fakeKeystore'

const keystore = createFakeKeystore()
const mockCanBackUpMnemonic = vi.fn()

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return { ...original, registerStore: vi.fn() }
})

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: async () => null,
            setItem: async () => {},
            removeItem: async () => {},
        },
        chains: {
            has: () => true,
            get: () => ({
                descriptor: { signing: { standaloneSecret: 'mnemonic' } },
            }),
            list: () => [{ id: 'algorand' }],
            capabilities: () => ({ mnemonicBackup: mockCanBackUpMnemonic() }),
        },
    }),
    getKeystoreStore: () => keystore.store,
}))

const fundedByAddress: Record<string, string[]> = {}
const authorities = new Set<string>()
const unreadAddresses = new Set<string>()
const funding = { isPending: false }
const addressOf = (account: WalletAccount) =>
    account.chains.algorand?.address ?? ''
vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...original,
        useFundedAccountIdsQuery: (candidates: WalletAccount[]) => ({
            fundedAccountIds: candidates
                .filter(account => fundedByAddress[addressOf(account)]?.length)
                .map(({ id }) => id),
            failedAccountIds: candidates
                .filter(account => unreadAddresses.has(addressOf(account)))
                .map(({ id }) => id),
            isPending: funding.isPending,
        }),
        useAuthorityAccountIds: (candidates: WalletAccount[]) =>
            candidates
                .filter(account => authorities.has(addressOf(account)))
                .map(({ id }) => id),
        accountFundedNetworksQueryOptions: ({
            address,
        }: {
            address: string
        }) => ({
            queryKey: ['funded', address],
            queryFn: async () => ({
                fundedNetworks: fundedByAddress[address] ?? [],
                isUnread: unreadAddresses.has(address),
            }),
        }),
        delegationAuthoritiesOf: (addresses: readonly string[]) =>
            new Set(addresses.filter(address => authorities.has(address))),
        otherRegisteredChainIds: () => [],
    }
})

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => {
    const original =
        await importOriginal<
            typeof import('@perawallet/wallet-core-chain-shared')
        >()
    return {
        ...original,
        useAnyEnabledChainHasCapability: () => mockCanBackUpMnemonic(),
    }
})

const coveredByCloudBackup = new Set<string>()
vi.mock('../../../cloud/hooks/useIsAccountCoveredByCloudBackup', () => ({
    useCloudBackupCoverCheck: () => (account: WalletAccount) =>
        coveredByCloudBackup.has(account.id),
    isAccountCoveredByCloudBackup: (account: WalletAccount) =>
        coveredByCloudBackup.has(account.id),
}))

import { useMnemonicBackupStore } from '../../store'
import {
    findAccountsNeedingMnemonicBackup,
    useAccountsNeedingMnemonicBackup,
} from '../useAccountsNeedingMnemonicBackup'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const local = (address: string): WalletAccount => ({
    id: address,
    name: address,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

// Each account's key is a child of its own seed, so a mark on the key counts for the seed.
const keysFor = (addresses: string[]) =>
    addresses.flatMap(address => [
        fakeSeedKey(`seed-${address}`),
        fakeChildKey(`kp-${address}`, `seed-${address}`),
    ])

const reset = () => {
    keystore.setKeys(keysFor(['A', 'B', 'C', 'D', 'E']))
    useMnemonicBackupStore.getState().resetState()
    for (const key of Object.keys(fundedByAddress)) {
        delete fundedByAddress[key]
    }
    authorities.clear()
    unreadAddresses.clear()
    coveredByCloudBackup.clear()
    funding.isPending = false
    mockCanBackUpMnemonic.mockReset()
    mockCanBackUpMnemonic.mockReturnValue(true)
}

// A funded, B unfunded, C funded but backed up, D delegated to, E funded but in a Cloud Backup.
const arrangeWallet = () => {
    fundedByAddress.A = ['mainnet']
    fundedByAddress.C = ['testnet']
    fundedByAddress.E = ['mainnet']
    authorities.add('D')
    coveredByCloudBackup.add('E')
    useMnemonicBackupStore.getState().markBackedUp('kp-C')
    return ['A', 'B', 'C', 'D', 'E'].map(local)
}

describe('useAccountsNeedingMnemonicBackup', () => {
    beforeEach(reset)

    test('lists funded or delegated-to accounts with no backup, in order', () => {
        const accounts = arrangeWallet()

        const { result } = renderHook(() =>
            useAccountsNeedingMnemonicBackup(accounts, SCOPE),
        )

        expect(result.current.accounts.map(a => a.id)).toEqual(['A', 'D'])
    })

    // Zero is shown as "All backed up".
    test('lists an account whose balance was never read', () => {
        unreadAddresses.add('A')

        const { result } = renderHook(() =>
            useAccountsNeedingMnemonicBackup([local('A'), local('B')], SCOPE),
        )

        expect(result.current.accounts.map(a => a.id)).toEqual(['A'])
    })

    test('is pending until funding is known', () => {
        funding.isPending = true

        const { result } = renderHook(() =>
            useAccountsNeedingMnemonicBackup([local('A')], SCOPE),
        )

        expect(result.current.isPending).toBe(true)
        expect(result.current.accounts).toEqual([])
    })

    test('lists nothing when no chain offers mnemonic backup', () => {
        fundedByAddress.A = ['mainnet']
        mockCanBackUpMnemonic.mockReturnValue(false)

        const { result } = renderHook(() =>
            useAccountsNeedingMnemonicBackup([local('A')], SCOPE),
        )

        expect(result.current.accounts).toEqual([])
    })
})

describe('findAccountsNeedingMnemonicBackup', () => {
    beforeEach(reset)

    // A cold start from the Backup widget lands before any funding is cached.
    test('waits for funding it has never read, then lists the same accounts as the hook', async () => {
        const accounts = arrangeWallet()

        const needing = await findAccountsNeedingMnemonicBackup(
            new QueryClient(),
            accounts,
            SCOPE,
        )

        expect(needing.map(account => account.id)).toEqual(['A', 'D'])
    })

    test('lists an account whose balance was never read', async () => {
        unreadAddresses.add('A')

        const needing = await findAccountsNeedingMnemonicBackup(
            new QueryClient(),
            [local('A'), local('B')],
            SCOPE,
        )

        expect(needing.map(account => account.id)).toEqual(['A'])
    })

    test('lists nothing when no chain offers mnemonic backup', async () => {
        fundedByAddress.A = ['mainnet']
        mockCanBackUpMnemonic.mockReturnValue(false)

        await expect(
            findAccountsNeedingMnemonicBackup(
                new QueryClient(),
                [local('A')],
                SCOPE,
            ),
        ).resolves.toEqual([])
    })
})
