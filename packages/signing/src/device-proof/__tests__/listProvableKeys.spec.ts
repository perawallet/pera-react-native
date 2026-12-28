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
import {
    accountsChainAdapters,
    type AccountCustody,
    type AccountsChainAdapter,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    algorandAccountsAdapter,
    algorandDescriptor,
    algorandDeviceAdapter,
} from '@perawallet/wallet-core-chain-algorand/testing'
import {
    checksumAddress,
    ethereumLocalKeyKinds,
    evmDeviceChains,
} from '@perawallet/wallet-core-chain-ethereum/testing'
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
} from '@perawallet/wallet-core-chain-contract'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    algo25Account,
    hdAccount,
    ledgerAccount,
    multisigAccount,
    quantumAccount,
    watchAccount,
} from '../../__tests__/accounts'
import { seedAuthority } from '../../__tests__/registerAlgorandAccounts'
import { listProvableKeys } from '../listProvableKeys'
import vectors from './proof-vectors.json'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'

const keystore = vi.hoisted(() => ({ keys: [] as object[] }))

vi.mock('@perawallet/wallet-extension-provider', async () => {
    const { createChainRegistry } =
        await import('@perawallet/wallet-core-chain-contract')
    const chains = createChainRegistry()
    const keyValueStorage = {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
    }
    return {
        getKeystoreStore: () => ({ state: keystore }),
        getProvider: () => ({ chains, keyValueStorage }),
    }
})

const NO_CAPABILITIES = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, false]),
) as ChainCapabilities

const EVM_ADDRESS = vectors[2].fields.address as `0x${string}`
const CHECKSUMMED = checksumAddress(EVM_ADDRESS)

const onEveryEvmChain = (
    custody: AccountCustody,
    keyPairId?: string,
): WalletAccount => ({
    id: 'evm',
    name: 'evm',
    custody,
    chains: Object.fromEntries(
        evmDeviceChains.map(({ descriptor }) => [
            descriptor.id,
            { address: CHECKSUMMED, ...(keyPairId && { keyPairId }) },
        ]),
    ),
})

const algorandKey = (address: string) => ({
    chain: 'algorand',
    address,
    chainId: 'algorand',
    keyPairId: `key-${address}`,
})

describe('listProvableKeys', () => {
    beforeEach(() => {
        keystore.keys = []
        const { chains } = getProvider()
        chains.reset()
        deviceChainAdapters.reset()
        accountsChainAdapters.reset()
        chains.register(algorandDescriptor, NO_CAPABILITIES)
        deviceChainAdapters.register(algorandDeviceAdapter)
        accountsChainAdapters.register(algorandAccountsAdapter)
        for (const { descriptor, device } of evmDeviceChains) {
            chains.register(descriptor, NO_CAPABILITIES)
            deviceChainAdapters.register(device)
            accountsChainAdapters.register({
                ...algorandAccountsAdapter,
                chainId: descriptor.id,
                localKeyKinds: ethereumLocalKeyKinds,
            } as AccountsChainAdapter)
        }
    })

    it('lists 25-word and HD keys', () => {
        expect(listProvableKeys([algo25Account('A'), hdAccount('B')])).toEqual([
            algorandKey('A'),
            algorandKey('B'),
        ])
    })

    it.each([
        ['a copy of the primary', TEST_SIGNING_SCHEMES.ed25519, ['A']],
        ['another', TEST_SIGNING_SCHEMES.postQuantum, []],
    ])(
        'compares by value a key kind that declares %s scheme',
        (_, scheme, listed) => {
            accountsChainAdapters.reset()
            accountsChainAdapters.register({
                ...algorandAccountsAdapter,
                localKeyKinds: algorandAccountsAdapter.localKeyKinds.map(
                    kind => ({ ...kind, signingScheme: { ...scheme } }),
                ),
            })

            expect(listProvableKeys([algo25Account('A')])).toEqual(
                listed.map(algorandKey),
            )
        },
    )

    it('lists the own key of an account that another one signs for', () => {
        seedAuthority('A', 'B')

        expect(
            listProvableKeys([algo25Account('A'), watchAccount('B')]),
        ).toEqual([algorandKey('A')])
    })

    it('lists a local joint participant, not the joint account', () => {
        const joint = multisigAccount('JOINT', {
            version: 1,
            threshold: 1,
            addresses: ['A', 'C'],
        })

        expect(listProvableKeys([joint, algo25Account('A')])).toEqual([
            algorandKey('A'),
        ])
    })

    it('lists no watch, Ledger or quantum account, even with a key id', () => {
        const options = { keyPairId: 'key' }
        expect(
            listProvableKeys([
                watchAccount('W', options),
                ledgerAccount('L', 0, {}, options),
                multisigAccount('J', undefined, options),
                quantumAccount('Q'),
                onEveryEvmChain(ledgerAccount('L').custody, 'key'),
                onEveryEvmChain({ kind: 'watch' }, 'key'),
            ]),
        ).toEqual([])
    })

    it('lists no quantum key that is stored as a 25-word one', () => {
        keystore.keys = [
            { id: 'seed', type: 'seed', metadata: { scheme: 'quantum' } },
            {
                id: 'key-Q',
                type: 'falcon-1024',
                metadata: { parentKeyId: 'seed' },
            },
        ]

        expect(listProvableKeys([algo25Account('Q')])).toEqual([])
    })

    it('lists no account without a key on the chain', () => {
        expect(
            listProvableKeys([algo25Account('A', { keyPairId: undefined })]),
        ).toEqual([])
    })

    it('gives one lowercase key for an imported key on every EVM network', () => {
        expect(evmDeviceChains).toHaveLength(7)
        expect(
            listProvableKeys([
                onEveryEvmChain({ kind: 'local', seed: null }, 'evm-key'),
            ]),
        ).toEqual([
            {
                chain: 'evm',
                address: EVM_ADDRESS,
                chainId: evmDeviceChains[0].descriptor.id,
                keyPairId: 'evm-key',
            },
        ])
    })

    it('gives both keys of an account that has two', () => {
        const hd = hdAccount('A')
        const evm = onEveryEvmChain(hd.custody, 'evm-key')

        expect(
            listProvableKeys([
                { ...hd, chains: { ...evm.chains, ...hd.chains } },
            ])
                .map(({ chain }) => chain)
                .sort(),
        ).toEqual(['algorand', 'evm'])
    })

    it('skips a chain whose device adapter has no proof', () => {
        deviceChainAdapters.reset()
        deviceChainAdapters.register({
            ...algorandDeviceAdapter,
            proof: undefined,
        })

        expect(listProvableKeys([algo25Account('A')])).toEqual([])
    })
})
