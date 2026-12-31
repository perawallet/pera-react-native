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

import { expect, vi, type Mock } from 'vitest'
import {
    accountsChainAdapters,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { multisigChainAdapters } from '@perawallet/wallet-core-multisig'
import {
    FakeBackupKinds,
    registerFakeBackupAdapter,
} from '../../../__tests__/fakeBackupAdapter'
import type { BackupChainAdapter } from '../../../chain-adapter'
import type { PulledAccount } from '../../restore/pullBackupItems'
import type { CloudBackupImportDeps, ImportAccountsStore } from '../types'

type StoreAction =
    | 'addChainAccount'
    | 'enableChain'
    | 'importAccountFromPrivateKey'
    | 'discoverChains'

export type FakeImportDeps = CloudBackupImportDeps & {
    actions: Record<StoreAction, Mock>
    heldAccounts: () => WalletAccount[]
}

export const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

/** What every builder records on an entry from a record written before enablement was. */
export const CREATED = { enabledAt: expect.any(Number), enabledBy: 'created' }

export const A_HEX_96 = 'aa'.repeat(96)
export const ENTROPY_HEX = 'bb'.repeat(32)

export const isValidAddressMock = vi.fn((_address?: string) => true)
export const deriveMultisigAddressMock = vi.fn()

export const registerCodec = (chainId: ChainId): void => {
    addressCodecs.register({
        chainId,
        isValid: isValidAddressMock,
        areEqual: (a: string, b: string) => a === b,
    } as never)
}

const derivedAddress = (account: number, keyIndex: number): string =>
    account === 0 && keyIndex === 0 ? 'FIRST' : `ADDR-${account}-${keyIndex}`

const registerAdapters = (
    overrides: Partial<BackupChainAdapter> = {},
): void => {
    isValidAddressMock.mockReset().mockReturnValue(true)
    deriveMultisigAddressMock.mockReset()
    addressCodecs.reset()
    registerCodec('algorand')
    registerCodec('ethereum')
    registerFakeBackupAdapter({
        // The first-derived (acc0/idx0) child is the seed's own reference.
        seedReference: vi.fn(async () => 'FIRST'),
        deriveHdAccount: vi.fn(
            async (_kms, seedKeyId, { account, keyIndex }) => ({
                keyPairId: `derived-${seedKeyId}-${account}-${keyIndex}`,
                publicKey: new Uint8Array([account, keyIndex]),
                address: derivedAddress(account, keyIndex),
            }),
        ),
        ...overrides,
    })
    multisigChainAdapters.reset()
    multisigChainAdapters.register({
        chainId: 'algorand',
        deriveAddress: deriveMultisigAddressMock,
    } as never)
    accountsChainAdapters.reset()
    accountsChainAdapters.register({
        chainId: 'algorand',
        hdKeyPairId: (
            seedKeyId: string,
            { account, keyIndex }: { account: number; keyIndex: number },
        ) => `${seedKeyId}/${account}/${keyIndex}`,
        // Stands in for the chain's record encoding of the parameters.
        multisigNative: {
            withParameters: (_native: unknown, parameters: unknown) => ({
                family: 'algorand',
                multisig: parameters,
            }),
        },
    } as never)
}

/** An account the wallet already holds; its id is its address. */
export const held = (
    address: string,
    custody: WalletAccount['custody'] = { kind: 'watch' },
): WalletAccount => ({
    id: address,
    custody,
    chains: {
        algorand: {
            address,
            ...(custody.kind === 'local'
                ? { keyPairId: `key-${address}` }
                : {}),
        },
    },
})

/** A write to the store from outside the import. */
export const storeAccounts = (...added: WalletAccount[]): void => {
    useAccountsStore.setState({
        accounts: [...useAccountsStore.getState().accounts, ...added],
    })
}

/** The real accounts store, with its async actions faked. */
export const createFakeImportDeps = ({
    accounts = [],
    heldSeedIds = [],
    adapter,
}: {
    accounts?: WalletAccount[]
    heldSeedIds?: string[]
    adapter?: Partial<BackupChainAdapter>
} = {}): FakeImportDeps => {
    registerAdapters(adapter)
    useAccountsStore.getState().resetState()
    useAccountsStore.setState({ accounts })

    const actions: FakeImportDeps['actions'] = {
        addChainAccount: vi.fn(),
        enableChain: vi.fn(),
        importAccountFromPrivateKey: vi.fn(),
        discoverChains: vi.fn(async (_accountId: string) => []),
    }

    return {
        scope: SCOPE,
        // A new object per call, as zustand's `getState()` is after a write.
        store: (): ImportAccountsStore => {
            const { accounts: current, writeAccountOverWatch } =
                useAccountsStore.getState()
            return {
                accounts: current,
                writeAccountOverWatch,
                ...(actions as unknown as Pick<
                    ImportAccountsStore,
                    StoreAction
                >),
            }
        },
        kms: {
            keyStore: {} as never,
            seedKeys: new Map(heldSeedIds.map(id => [id, {}])),
            hasSeedWithEntropy: vi.fn((seedKeyId: string) =>
                heldSeedIds.includes(seedKeyId),
            ),
            persistHDMasterKey: vi.fn(async () => {}),
            removeKeyAndChildren: vi.fn(async () => {}),
        },
        importAccount: vi.fn(async () => {
            const account = held('ALGO25_ADDR', { kind: 'local', seed: null })
            storeAccounts(account)
            return account
        }),
        updateAccount: vi.fn(),
        restorePasskeyPrfRoots: vi.fn(async () => {}),
        actions,
        heldAccounts: () => useAccountsStore.getState().accounts,
    }
}

export const watchAccount = (address: string): PulledAccount => ({
    address,
    group: address,
    addressPayload: { type: 'watch', address, customName: null },
    secretsPayload: null,
})

export const watchChainEntry = (address: string): PulledAccount => ({
    address,
    group: address,
    chain: 'ethereum',
    addressPayload: { type: 'watch', address, customName: 'Eth watch' },
    secretsPayload: null,
})

export const LEDGER_DEVICE = {
    manufacturer: 'ledger',
    deviceId: 'DE:AD:BE:EF',
    deviceName: 'Ledger Nano X',
    transportType: 'ble',
} as const

export const hardwareEntry = (
    address: string,
    chain: 'algorand' | 'ethereum' | 'base',
): PulledAccount => ({
    address,
    group: address,
    chain,
    addressPayload: {
        type: 'hardware',
        address,
        deviceId: LEDGER_DEVICE.deviceId,
        deviceName: LEDGER_DEVICE.deviceName,
        accountIndex: 0,
        manufacturer: LEDGER_DEVICE.manufacturer,
        transportType: LEDGER_DEVICE.transportType,
        customName: 'My Ledger',
    },
    secretsPayload: null,
})

export const hdSeedEntry = (): PulledAccount => ({
    address: 'FIRST',
    group: 'FIRST',
    addressPayload: { type: 'hdSeed', address: 'FIRST' },
    secretsPayload: {
        type: 'hdSeed',
        seed: A_HEX_96,
        entropy: ENTROPY_HEX,
        address: 'FIRST',
    },
})

export const hdChainEntry = (
    address = '0xeth',
    keyIndex = 1,
    customName: string | null = 'Eth One',
): PulledAccount => ({
    address,
    group: `FIRST/0/${keyIndex}`,
    chain: 'ethereum',
    addressPayload: {
        type: 'hdChain',
        address,
        seedFirstDerivedAddress: 'FIRST',
        account: 0,
        keyIndex,
        customName,
    },
    secretsPayload: null,
})

export const hdWalletEntry = (): PulledAccount => ({
    address: 'ADDR-0-1',
    group: 'FIRST/0/1',
    addressPayload: {
        type: FakeBackupKinds.hdAccount,
        address: 'ADDR-0-1',
        seedFirstDerivedAddress: 'FIRST',
        publicKey: 'bb',
        account: 0,
        change: 0,
        keyIndex: 1,
        derivationType: 9,
        customName: 'Algo One',
    },
    secretsPayload: null,
})
