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

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    addressCodecs,
    type AddressCodec,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { getAccountCleanupRegistry } from '@perawallet/wallet-core-shared'
import type {
    Connection,
    ConnectionStoreAPI,
} from '@perawallet/wallet-extension-connections'
type FakeAccount = { chains: Record<string, { address: string }> }

const accountsState = vi.hoisted(() => ({
    isHydrated: true,
    isWriteBlocked: false,
    onHydrated: [] as (() => void)[],
    onSettled: [] as (() => void)[],
}))
const persistedConnections = vi.hoisted(() => ({
    list: vi.fn(async (): Promise<Connection[]> => []),
}))

vi.mock('@perawallet/wallet-core-accounts', async () => {
    const { create: createStore } = await import('zustand')
    return {
        useAccountsStore: Object.assign(
            createStore(() => ({ accounts: [] as FakeAccount[] })),
            {
                persist: {
                    hasHydrated: () => accountsState.isHydrated,
                    onFinishHydration: (listener: () => void) => {
                        accountsState.onHydrated.push(listener)
                        return () => {}
                    },
                },
            },
        ),
        isAccountsStoreTrustedForDeletion: () =>
            accountsState.isHydrated && !accountsState.isWriteBlocked,
        whenAccountsHydrationSettled: () =>
            new Promise<void>(resolve => accountsState.onSettled.push(resolve)),
    }
})

vi.mock('@perawallet/wallet-core-signing', () => ({}))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({}))

const { useAccountsStore } = await import('@perawallet/wallet-core-accounts')

// Through the entry only: importing the module directly would register it
// even if the entry stopped loading it.
import {
    disconnectConnectionsForAccount,
    disconnectConnectionsOfRemovedAccounts,
    setActiveConnectionRegistry,
    type ConnectionRegistryClient,
} from '../index'

// Stand-ins for a chain that reads any letter case as one address, and for a
// base58 chain, where case tells two addresses apart.
const HEX_SHAPE = /^0x[0-9a-f]{40}$/i
addressCodecs.register({
    chainId: 'fake-hex' as ChainId,
    isValid: (address: string) => HEX_SHAPE.test(address),
    normalize: (address: string) =>
        HEX_SHAPE.test(address)
            ? `0x${address.slice(2).toUpperCase()}`
            : address,
} as AddressCodec)
addressCodecs.register({
    chainId: 'fake-base58' as ChainId,
    isValid: (address: string) => /^[1-9A-HJ-NP-Za-km-z]{26,44}$/.test(address),
    normalize: (address: string) => address,
} as AddressCodec)

const A = `0x${'AA'.repeat(20)}`
const B = `0x${'BB'.repeat(20)}`
const C = `0x${'CC'.repeat(20)}`
const [KEY_A, KEY_B, KEY_C] = [A, B, C].map(address => address.toLowerCase())
const EVM_MIXED = `0x${'aB'.repeat(20)}`
const BASE58 = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdMVM9zYtAWWM'
const BASE58_VARIANT = BASE58.toLowerCase()

const connection = (id: string, accounts: string[]): Connection => ({
    id,
    kind: 'walletconnect-v2',
    name: id,
    peer: { name: id },
    accounts,
    status: 'active',
    createdAt: 0,
    lastActiveAt: 0,
})

const activateRegistry = () => {
    const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
        async () => {},
    )
    setActiveConnectionRegistry(
        {
            disconnect,
        } as unknown as ConnectionRegistryClient,
        persistedConnections,
    )
    return disconnect
}

describe('disconnectConnectionsForAccount', () => {
    afterEach(() => {
        setActiveConnectionRegistry(null)
        persistedConnections.list.mockReset()
    })

    it('is registered as an account cleanup by the package entry', () => {
        expect(getAccountCleanupRegistry()).toContain(
            disconnectConnectionsForAccount,
        )
    })

    it('disconnects every connection holding the removed account and leaves the rest', async () => {
        const disconnect = activateRegistry()
        persistedConnections.list.mockResolvedValue([
            connection('only', [A]),
            connection('shared', [B, A]),
            connection('other', [B]),
        ])

        await disconnectConnectionsForAccount({ accountAddress: A })

        expect(disconnect.mock.calls.map(([id]) => id)).toEqual([
            'only',
            'shared',
        ])
    })

    it('keeps the sessions of an address another account still holds', async () => {
        const disconnect = activateRegistry()
        persistedConnections.list.mockResolvedValue([
            connection('walletconnect', ['AAAA']),
            { ...connection('injected', ['AAAA']), kind: 'injected' },
        ])

        await disconnectConnectionsForAccount({
            accountAddress: 'AAAA',
            heldChainIds: ['base'],
        })

        expect(disconnect).not.toHaveBeenCalled()
    })

    it('drops a session an earlier removal revoked though the address is held again', async () => {
        const disconnect = activateRegistry()
        const address = `0x${'AA'.repeat(20)}`
        revokeThrough({ [address.toLowerCase()]: 10 })
        persistedConnections.list.mockResolvedValue([
            { ...connection('before', [address]), kind: 'injected' },
            { ...connection('after', [address]), createdAt: 20 },
        ])

        try {
            await disconnectConnectionsForAccount({
                accountAddress: address,
                heldChainIds: ['algorand'],
            })
        } finally {
            revokeThrough({})
        }

        expect(disconnect.mock.calls).toEqual([['before']])
    })

    it('matches an EVM address whatever its checksum casing', async () => {
        const disconnect = activateRegistry()
        persistedConnections.list.mockResolvedValue([
            connection('evm', [EVM_MIXED]),
        ])

        await disconnectConnectionsForAccount({
            accountAddress: EVM_MIXED.toLowerCase(),
        })

        expect(disconnect).toHaveBeenCalledWith('evm')
    })

    it('leaves the session of a base58 case variant alone', async () => {
        const disconnect = activateRegistry()
        persistedConnections.list.mockResolvedValue([
            connection('removed', [BASE58]),
            connection('variant', [BASE58_VARIANT]),
        ])

        await disconnectConnectionsForAccount({ accountAddress: BASE58 })

        expect(disconnect.mock.calls).toEqual([['removed']])
    })

    it('stops waiting on a disconnect the relay holds up, so removal moves on', async () => {
        vi.useFakeTimers()
        try {
            const disconnect = activateRegistry()
            disconnect.mockImplementation(() => new Promise(() => {}))
            persistedConnections.list.mockResolvedValue([
                connection('stuck', [A]),
            ])

            const removal = disconnectConnectionsForAccount({
                accountAddress: A,
            })
            const settled = expect(removal).rejects.toThrow('timed out')
            await vi.advanceTimersByTimeAsync(3000)

            await settled
            expect(disconnect).toHaveBeenCalledWith('stuck')
        } finally {
            vi.useRealTimers()
        }
    })
})

const setAccounts = (accounts: FakeAccount[]): void => {
    useAccountsStore.setState({ accounts } as never)
}

const revokeThrough = (cutoffs: Record<string, number>): void => {
    useAccountsStore.setState({ connectionRevokedThrough: cutoffs } as never)
}

describe('disconnectConnectionsOfRemovedAccounts', () => {
    afterEach(() => {
        setAccounts([])
        revokeThrough({})
        accountsState.isHydrated = true
        accountsState.isWriteBlocked = false
        accountsState.onHydrated = []
        accountsState.onSettled = []
    })

    it('disconnects every connection granted before one of its addresses was removed', async () => {
        revokeThrough({
            [KEY_A]: 10,
            [EVM_MIXED.toLowerCase()]: 10,
        })
        const store = {
            list: async () => [
                connection('gone', [A]),
                connection('mixed', [B, A]),
                connection('evm', [EVM_MIXED]),
                connection('kept', [B]),
            ],
        } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect.mock.calls.map(([id]) => id)).toEqual([
            'gone',
            'mixed',
            'evm',
        ])
    })

    it('does not revoke a base58 case variant of a removed address', async () => {
        revokeThrough({ [BASE58]: 10 })
        const store = {
            list: async () => [
                connection('removed', [BASE58]),
                connection('variant', [BASE58_VARIANT]),
            ],
        }
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect.mock.calls).toEqual([['removed']])
    })

    it('disconnects nothing for addresses an empty or partial account list lacks', async () => {
        setAccounts([])
        const store = {
            list: async () => [connection('kept', [A])],
        } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect).not.toHaveBeenCalled()
    })

    it('disconnects pre-removal grants after re-adding an account and keeps new grants', async () => {
        revokeThrough({ [KEY_A]: 10 })
        const store = {
            list: async () => [
                connection('old', [A]),
                { ...connection('new', [A]), createdAt: 11 },
            ],
        }
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect.mock.calls).toEqual([['old']])
    })

    it('keeps an older session switched to the account after it came back', async () => {
        revokeThrough({
            [KEY_A]: 10,
            [EVM_MIXED.toLowerCase()]: 10,
        })
        const store = {
            list: async () => [
                {
                    ...connection('switched', [A]),
                    accountsGrantedAt: { [KEY_A]: 11 },
                },
                {
                    ...connection('evm-switched', [EVM_MIXED]),
                    accountsGrantedAt: { [EVM_MIXED.toLowerCase()]: 11 },
                },
                {
                    ...connection('switched-away', [A, B]),
                    createdAt: 20,
                    accountsGrantedAt: { [KEY_A]: 5, [KEY_B]: 20 },
                },
            ],
        }
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect.mock.calls).toEqual([['switched-away']])
    })

    it('keeps going when one disconnect fails', async () => {
        revokeThrough({ [KEY_A]: 10, [KEY_C]: 10 })
        const store = {
            list: async () => [
                connection('first', [A]),
                connection('second', [C]),
            ],
        } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi
            .fn<ConnectionRegistryClient['disconnect']>()
            .mockRejectedValueOnce(new Error('relay down'))
            .mockResolvedValueOnce(undefined)

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect).toHaveBeenCalledWith('second')
    })

    it('waits for the accounts store to rehydrate', async () => {
        accountsState.isHydrated = false
        const store = {
            list: async () => [connection('old', [A])],
        } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        const sweep = disconnectConnectionsOfRemovedAccounts(
            { disconnect },
            store,
        )
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(disconnect).not.toHaveBeenCalled()
        revokeThrough({ [KEY_A]: 10 })
        accountsState.isHydrated = true
        for (const listener of accountsState.onHydrated) listener()
        await sweep

        expect(disconnect).toHaveBeenCalledWith('old')
    })

    it('still finishes when the accounts store fails to rehydrate', async () => {
        accountsState.isHydrated = false
        const store = {
            list: async () => [connection('kept', [A])],
        } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        const sweep = disconnectConnectionsOfRemovedAccounts(
            { disconnect },
            store,
        )
        for (const settle of accountsState.onSettled) settle()

        await expect(sweep).resolves.toBeUndefined()
        expect(disconnect).not.toHaveBeenCalled()
    })

    it('lists and disconnects nothing while the accounts store is write-blocked, then sweeps once it is not', async () => {
        revokeThrough({ [KEY_A]: 10 })
        accountsState.isWriteBlocked = true
        const list = vi.fn(async () => [connection('old', [A])])
        const store = { list } as Pick<ConnectionStoreAPI, 'list'>
        const disconnect = vi.fn<ConnectionRegistryClient['disconnect']>(
            async () => {},
        )

        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(list).not.toHaveBeenCalled()
        expect(disconnect).not.toHaveBeenCalled()

        accountsState.isWriteBlocked = false
        await disconnectConnectionsOfRemovedAccounts({ disconnect }, store)

        expect(disconnect).toHaveBeenCalledWith('old')
    })
})
