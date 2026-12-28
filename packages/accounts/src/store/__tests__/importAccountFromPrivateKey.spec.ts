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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
    CHAIN_CAPABILITIES,
    keyDerivations,
    type ChainCapabilities,
    type ChainDescriptor,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'
import {
    AddressMismatchError,
    DuplicateAccountError,
    RawKeyImportUnsupportedError,
} from '../../errors'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { testAccount } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    EVM_KEY_ID,
    EVM_KEY_PUBLIC,
    POLYGON,
    registerChainFamilies,
    type ChainFamilies,
} from '../../__tests__/chainFamilies'
import { useAccountsStore } from '../store'

const HARDHAT_0_ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const KEY_ID = 'raw-hardhat-0'

const fakeKms = vi.hoisted(() => ({
    entries: new Map<string, Uint8Array>(),
    importRawKey: vi.fn(),
    getKey: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    kmsCore: fakeKms,
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    selectChainNetworkId: () => 'mainnet',
}))

const capabilities = (privateKeys: boolean): ChainCapabilities =>
    Object.fromEntries(
        CHAIN_CAPABILITIES.map(capability => [
            capability,
            capability === 'privateKeys' && privateKeys,
        ]),
    ) as ChainCapabilities

const registerChain = (privateKeys: boolean) => {
    getProvider().chains.reset()
    getProvider().chains.register(
        {
            id: FAKE_CHAIN_ID,
            signing: {
                schemes: [TEST_SIGNING_SCHEMES.secp256k1],
                derivationPaths: {},
                rawKeySchemes: [TEST_SIGNING_SCHEMES.secp256k1],
                standaloneSecret: 'privateKey',
            },
        } as unknown as ChainDescriptor,
        capabilities(privateKeys),
    )
}

const privateKey = () => Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const isZero = (bytes: Uint8Array) => bytes.every(b => b === 0)

describe('importAccountFromPrivateKey', () => {
    const sawNonZeroBytes: boolean[] = []
    const importRawKey = vi.fn()

    beforeEach(() => {
        sawNonZeroBytes.length = 0
        fakeKms.entries.clear()
        fakeKms.importRawKey.mockReset()
        fakeKms.importRawKey.mockImplementation(
            async (bytes: Uint8Array, request: { id: string }) => {
                fakeKms.entries.set(request.id, new Uint8Array(bytes))
                return { keyPairId: request.id, publicKey: new Uint8Array(65) }
            },
        )
        importRawKey.mockReset()
        importRawKey.mockImplementation(
            async (kms: typeof fakeKms, bytes: Uint8Array) => {
                sawNonZeroBytes.push(!isZero(bytes))
                const { keyPairId } = await kms.importRawKey(bytes, {
                    scheme: TEST_SIGNING_SCHEMES.secp256k1,
                    id: KEY_ID,
                })
                return { keyPairId, address: HARDHAT_0_ADDRESS }
            },
        )
        keyDerivations.reset()
        keyDerivations.register({
            chainId: FAKE_CHAIN_ID,
            deriveAccount: vi.fn(),
            importRawKey,
        })
        registerChain(true)
        useAccountsStore.getState().resetState()
    })

    test('adds a standalone account holding one chain entry for the imported key', async () => {
        const account = await useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, privateKey(), 'Hardhat')

        expect(account.custody).toEqual({ kind: 'local', seed: null })
        expect(account.name).toBe('Hardhat')
        expect(account.chains).toEqual({
            [FAKE_CHAIN_ID]: {
                address: HARDHAT_0_ADDRESS,
                keyPairId: KEY_ID,
                enabledAt: expect.any(Number),
                enabledBy: 'created',
            },
        })
        expect(useAccountsStore.getState().accounts).toEqual([account])
    })

    test('refuses a second import of the same key without removing the entry the first account uses', async () => {
        const first = await useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, privateKey())

        const second = useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, privateKey())

        await expect(second).rejects.toBeInstanceOf(DuplicateAccountError)
        await expect(second).rejects.toMatchObject({
            metadata: { params: { existingAccountId: first.id } },
        })
        expect(getProvider().key.store.remove).not.toHaveBeenCalled()
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
    })

    test('refuses an address a watch account holds, naming it, and removes the entry it just made', async () => {
        const watch = testAccount('watch', HARDHAT_0_ADDRESS)
        useAccountsStore.getState().setAccounts([watch])

        const result = useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, privateKey())

        await expect(result).rejects.toMatchObject({
            metadata: { params: { existingAccountId: watch.id } },
        })
        expect(getProvider().key.store.remove).toHaveBeenCalledWith(KEY_ID)
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
    })

    test('refuses a key whose address is not the expected one, removing the entry it just made', async () => {
        const key = privateKey()

        const result = useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, key, 'X', '0xother')

        await expect(result).rejects.toBeInstanceOf(AddressMismatchError)
        expect(getProvider().key.store.remove).toHaveBeenCalledWith(KEY_ID)
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(isZero(key)).toBe(true)
    })

    test('throws a keyed error before the KMS when the chain imports no raw keys', async () => {
        registerChain(false)
        const key = privateKey()

        const result = useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, key)

        await expect(result).rejects.toBeInstanceOf(
            RawKeyImportUnsupportedError,
        )
        await expect(result).rejects.toMatchObject({
            metadata: { messageKey: 'errors.account.generic' },
        })
        expect(importRawKey).not.toHaveBeenCalled()
        expect(fakeKms.importRawKey).not.toHaveBeenCalled()
        expect(isZero(key)).toBe(true)
    })

    test('zeroes the input buffer after a successful import', async () => {
        const key = privateKey()

        await useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, key)

        expect(sawNonZeroBytes).toEqual([true])
        expect(isZero(key)).toBe(true)
    })

    test('zeroes the input buffer when the import is refused', async () => {
        await useAccountsStore
            .getState()
            .importAccountFromPrivateKey(FAKE_CHAIN_ID, privateKey())
        const key = privateKey()

        await expect(
            useAccountsStore
                .getState()
                .importAccountFromPrivateKey(FAKE_CHAIN_ID, key),
        ).rejects.toBeInstanceOf(DuplicateAccountError)

        expect(sawNonZeroBytes).toEqual([true, true])
        expect(isZero(key)).toBe(true)
    })

    test('zeroes the input buffer when the chain derivation throws', async () => {
        importRawKey.mockRejectedValueOnce(new Error('kms down'))
        const key = privateKey()

        await expect(
            useAccountsStore
                .getState()
                .importAccountFromPrivateKey(FAKE_CHAIN_ID, key),
        ).rejects.toThrow('kms down')

        expect(isZero(key)).toBe(true)
    })
})

describe('importAccountFromPrivateKey across the chains of a family', () => {
    let families: ChainFamilies
    const state = () => useAccountsStore.getState()
    const importOn = (
        chainId: typeof ETHEREUM,
        options?: Parameters<
            ReturnType<typeof state>['importAccountFromPrivateKey']
        >[4],
    ) =>
        state().importAccountFromPrivateKey(
            chainId,
            privateKey(),
            undefined,
            undefined,
            options,
        )
    const probed = () =>
        [...families.checkActivity].filter(
            ([, probe]) => probe.mock.calls.length > 0,
        )

    beforeEach(() => {
        families = registerChainFamilies()
        fakeKms.getKey.mockReset()
        fakeKms.getKey.mockImplementation((id: string) =>
            id === EVM_KEY_ID ? { id, publicKey: EVM_KEY_PUBLIC } : null,
        )
        state().resetState()
    })

    test('yields one account with exactly the chains that have activity, as discovered', async () => {
        families.active.add(ETHEREUM).add(POLYGON)

        const account = await importOn(ETHEREUM)

        expect(state().accounts).toEqual([account])
        expect(Object.keys(account.chains).sort()).toEqual(
            [ETHEREUM, POLYGON].sort(),
        )
        for (const chainId of [ETHEREUM, POLYGON]) {
            expect(account.chains[chainId]).toEqual({
                address: EVM_KEY_ADDRESS,
                keyPairId: EVM_KEY_ID,
                enabledAt: expect.any(Number),
                enabledBy: 'discovery',
            })
        }
        expect(families.checkActivity.get(ALGORAND)).not.toHaveBeenCalled()
    })

    test('leaves the chain it was imported on off when only another chain of its family has activity', async () => {
        families.active.add(POLYGON)

        const account = await importOn(ETHEREUM)

        expect(Object.keys(account.chains)).toEqual([POLYGON])
        expect(account.chains[POLYGON]).toMatchObject({
            keyPairId: EVM_KEY_ID,
            enabledBy: 'discovery',
        })
        expect(getProvider().key.store.remove).not.toHaveBeenCalledWith(
            EVM_KEY_ID,
        )
    })

    test('keeps only the chain it was imported on, as created, when nothing has activity', async () => {
        const account = await importOn(ETHEREUM)

        expect(Object.keys(account.chains)).toEqual([ETHEREUM])
        expect(account.chains[ETHEREUM]?.enabledBy).toBe('created')
    })

    test('probes nothing when the import chain is the only eligible one', async () => {
        families = registerChainFamilies([ALGORAND, ETHEREUM])

        await importOn(ETHEREUM)

        expect(probed()).toEqual([])
    })

    test('enables a new chain on the account already holding the key, instead of adding another', async () => {
        const first = await importOn(ETHEREUM, { shouldDiscover: false })

        const second = await importOn(BASE)

        expect(second.id).toBe(first.id)
        expect(state().accounts).toHaveLength(1)
        expect(second.chains[BASE]).toMatchObject({
            address: EVM_KEY_ADDRESS,
            keyPairId: EVM_KEY_ID,
            enabledBy: 'user',
        })
    })

    test('enables nothing new and adds no account when the key is imported again', async () => {
        families.active.add(ETHEREUM).add(POLYGON)
        const first = await importOn(ETHEREUM)

        await expect(importOn(ETHEREUM)).rejects.toBeInstanceOf(
            DuplicateAccountError,
        )

        expect(state().accounts).toEqual([first])
    })

    test('records the given enabler and probes nothing when discovery is off', async () => {
        families.active.add(POLYGON)

        const account = await importOn(ETHEREUM, {
            shouldDiscover: false,
            enabledBy: 'restore',
        })

        expect(account.chains).toEqual({
            [ETHEREUM]: {
                address: EVM_KEY_ADDRESS,
                keyPairId: EVM_KEY_ID,
                enabledAt: expect.any(Number),
                enabledBy: 'restore',
            },
        })
        expect(probed()).toEqual([])
    })
})
