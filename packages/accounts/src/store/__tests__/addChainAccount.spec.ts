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

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
    addressCodecs,
    CHAIN_CAPABILITIES,
    keyDerivations,
    type ChainCapabilities,
    type ChainDescriptor,
} from '@perawallet/wallet-core-chain-contract'
import {
    TEST_SIGNING_SCHEMES,
    createFakeChainKeyStore,
    FIXTURE_CHAIN_ID,
    fixtureCodec,
    fixtureDerivation,
    testHdPath,
} from '@perawallet/wallet-core-chain-contract/testing'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { kmsCore } from '@perawallet/wallet-core-kms'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import { accountsChainAdapters } from '../../chain-adapter'
import { buildAccount } from '../../credentials'
import {
    AddressMismatchError,
    DuplicateAccountError,
    WalletCannotDeriveError,
} from '../../errors'
import {
    LaunchAccountModes,
    type HdIndex,
    type WalletAccount,
} from '../../models'
import {
    buildTestAccount,
    TEST_CUSTODY,
    testAccount,
} from '../../__tests__/accountFactory'
import {
    FAKE_CHAIN_ID,
    fakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { useAccountsStore } from '../store'

const ORIGIN: HdIndex = { account: 0, keyIndex: 0 }
const FREE: HdIndex = { account: 1, keyIndex: 0 }

describe('addChainAccount', () => {
    let kms: ReturnType<typeof createFakeChainKeyStore>
    let derive: ReturnType<typeof vi.spyOn>
    let holder: WalletAccount

    const state = () => useAccountsStore.getState()
    const add = (index: HdIndex, name?: string, walletId = 'hd-seed') =>
        state().addChainAccount(walletId, FIXTURE_CHAIN_ID, index, name)

    const fixtureAddressAt = async (index: HdIndex) =>
        (
            await fixtureDerivation.deriveAccount(
                createFakeChainKeyStore(),
                'hd-seed',
                index.account,
                index.keyIndex,
                { scheme: TEST_SIGNING_SCHEMES.ed25519, networkId: 'mainnet' },
            )
        ).address

    beforeEach(() => {
        getKeystoreStore().state.keys = [
            { id: 'hd-seed', type: 'seed', metadata: { scheme: 'bip39' } },
            { id: 'algo25-seed', type: 'seed', metadata: { scheme: 'algo25' } },
            {
                id: 'quantum-seed',
                type: 'seed',
                metadata: { scheme: 'quantum' },
            },
            {
                id: 'hd-key',
                type: 'ed25519',
                metadata: { parentKeyId: 'hd-seed' },
            },
            {
                id: 'algo25-key',
                type: 'ed25519',
                metadata: { parentKeyId: 'algo25-seed' },
            },
            {
                id: 'quantum-key',
                type: 'falcon-1024',
                metadata: { parentKeyId: 'quantum-seed' },
            },
        ] as never
        getProvider().chains.register(
            {
                id: FIXTURE_CHAIN_ID,
                networks: [
                    {
                        id: 'mainnet',
                        tier: 'mainnet',
                        isDefaultForTier: true,
                        status: 'active',
                    },
                    {
                        id: 'testnet',
                        tier: 'testnet',
                        isDefaultForTier: true,
                        status: 'active',
                    },
                ],
                signing: {
                    schemes: [TEST_SIGNING_SCHEMES.ed25519],
                    hdPaths: [testHdPath()],
                    rawKeySchemes: [],
                },
            } as unknown as ChainDescriptor,
            Object.fromEntries(
                CHAIN_CAPABILITIES.map(capability => [capability, false]),
            ) as ChainCapabilities,
        )
        addressCodecs.register(fixtureCodec)
        keyDerivations.register(fixtureDerivation)
        accountsChainAdapters.register({
            ...fakeAccountsChain().adapter,
            chainId: FIXTURE_CHAIN_ID,
        })
        kms = createFakeChainKeyStore()
        derive = vi
            .spyOn(kmsCore, 'deriveFromSeed')
            .mockImplementation(kms.deriveFromSeed)
        useNetworkStore.getState().setMode('live')
        state().resetState()
        holder = testAccount('hd', 'HD-ADDR', { name: 'Main' })
        state().setAccounts([holder])
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe('at an address a watch account holds', () => {
        const OTHER = { address: 'WATCHED' }
        const watchFree = async (others: WalletAccount['chains'] = {}) => {
            const address = await fixtureAddressAt(FREE)
            state().setAccounts([
                buildTestAccount(
                    TEST_CUSTODY.watch,
                    { [FIXTURE_CHAIN_ID]: { address }, ...others },
                    { id: 'w', name: 'Watched' },
                ),
                holder,
            ])
            state().setSelectedAccountId('w')
            return address
        }
        const addOverWatch = (name?: string, index: HdIndex = FREE) =>
            state().addChainAccount(
                'hd-seed',
                FIXTURE_CHAIN_ID,
                index,
                name,
                undefined,
                undefined,
                undefined,
                true,
            )

        test('refuses the account and keeps the watch one by default', async () => {
            await watchFree()

            await expect(add(FREE)).rejects.toBeInstanceOf(
                DuplicateAccountError,
            )

            expect(state().accounts[0]?.custody.kind).toBe('watch')
        })

        test("puts the account in the watch one's place, id and selection", async () => {
            const address = await watchFree()

            const added = await addOverWatch('Mine')

            expect(state().accounts.map(({ id }) => id)).toEqual([
                'w',
                holder.id,
            ])
            expect(state().selectedAccountId).toBe('w')
            expect(added).toBe(state().accounts[0])
            expect(added).toMatchObject({
                name: 'Mine',
                custody: { kind: 'local', seed: 'bip39' },
                chains: {
                    [FIXTURE_CHAIN_ID]: {
                        address,
                        keyPairId: expect.any(String),
                    },
                },
            })
        })

        test('keeps the watch account on the chains the new one is not on, and its name for an unnamed one', async () => {
            await watchFree({ [FAKE_CHAIN_ID]: OTHER })

            const added = await addOverWatch()

            expect(added).toMatchObject({ id: 'w', name: 'Watched' })
            expect(state().accounts).toHaveLength(3)
            expect(state().accounts[1]).toMatchObject({
                custody: { kind: 'watch' },
                chains: { [FAKE_CHAIN_ID]: OTHER },
            })
            expect(state().accounts[1]?.id).not.toBe('w')
        })

        test('still refuses an address a signing account holds', async () => {
            await state().addChainAccount('hd-seed', FIXTURE_CHAIN_ID, FREE)

            await expect(addOverWatch()).rejects.toBeInstanceOf(
                DuplicateAccountError,
            )
        })

        // First in the list, so a selection that only fell back would land here.
        const unrelated = () => testAccount('watch', 'FIRST', { id: 'first' })
        const pinWatch = () => {
            state().setLaunchAccountPreference(LaunchAccountModes.specific, 'w')
            state().setSelectedAccountId('w')
        }
        const watchOrigin = async (others: WalletAccount['chains'] = {}) => {
            state().setAccounts([
                unrelated(),
                holder,
                buildTestAccount(
                    TEST_CUSTODY.watch,
                    {
                        [FIXTURE_CHAIN_ID]: {
                            address: await fixtureAddressAt(ORIGIN),
                        },
                        ...others,
                    },
                    { id: 'w' },
                ),
            ])
            pinWatch()
        }
        const followedTo = (id: string) => ({
            launchAccountMode: LaunchAccountModes.specific,
            launchAccountId: id,
            selectedAccountId: id,
        })

        test('moves a launch pin and the selection to the account already at that position', async () => {
            await watchOrigin()

            await addOverWatch(undefined, ORIGIN)

            expect(state()).toMatchObject(followedTo(holder.id))
            expect(state().accounts.map(({ id }) => id)).toEqual([
                'first',
                holder.id,
            ])
        })

        test('moves them too when the watch account stays on its other networks', async () => {
            await watchOrigin({ [FAKE_CHAIN_ID]: OTHER })

            await addOverWatch(undefined, ORIGIN)

            expect(state()).toMatchObject(followedTo(holder.id))
            expect(state().accounts[2]!.id).toBe('w')
            expect(Object.keys(state().accounts[2]!.chains)).toEqual([
                FAKE_CHAIN_ID,
            ])
        })

        test('tells subscribers once, with the pin and the selection already moved', async () => {
            await watchOrigin()
            const listener = vi.fn()
            const unsubscribe = useAccountsStore.subscribe(listener)

            await addOverWatch(undefined, ORIGIN)
            unsubscribe()

            expect(listener).toHaveBeenCalledOnce()
            expect(listener.mock.calls[0]![0]).toMatchObject(
                followedTo(holder.id),
            )
        })

        test('goes back to last used when the account that took the address is removed', async () => {
            await watchOrigin()
            await addOverWatch(undefined, ORIGIN)
            expect(state()).toMatchObject(followedTo(holder.id))

            state().setAccounts([unrelated()])

            expect(state()).toMatchObject({
                launchAccountMode: LaunchAccountModes.lastUsed,
                launchAccountId: null,
                selectedAccountId: 'first',
            })
        })

        test('gives them to a new account too when the watch account stays on its other networks', async () => {
            await watchFree({ [FAKE_CHAIN_ID]: OTHER })
            state().setAccounts([unrelated(), ...state().accounts])
            pinWatch()

            await addOverWatch()

            expect(state()).toMatchObject(followedTo('w'))
            expect(
                state().accounts.find(({ id }) => id === 'w')?.custody.kind,
            ).toBe('local')
        })
    })

    test('records the given enabler on the entry it adds', async () => {
        await state().addChainAccount(
            'hd-seed',
            FIXTURE_CHAIN_ID,
            ORIGIN,
            undefined,
            undefined,
            'restore',
        )

        expect(state().accounts[0].chains[FIXTURE_CHAIN_ID]?.enabledBy).toBe(
            'restore',
        )
    })

    test('adds the chain entry to the account holding the position', async () => {
        const result = await add(ORIGIN, 'Ignored')

        const [stored] = state().accounts
        expect(state().accounts).toHaveLength(1)
        expect(result).toEqual(stored)
        expect(stored.id).toBe(holder.id)
        expect(stored.name).toBe('Main')
        expect(stored.chains[FAKE_CHAIN_ID]).toEqual(
            holder.chains[FAKE_CHAIN_ID],
        )
        expect(stored.chains[FIXTURE_CHAIN_ID]).toEqual({
            address: await fixtureAddressAt(ORIGIN),
            keyPairId: 'hd-seed-fx-0-0',
            enabledAt: expect.any(Number),
            enabledBy: 'created',
        })
        expect(kms.derivations).toEqual([
            {
                scheme: TEST_SIGNING_SCHEMES.ed25519,
                path: "m/44'/9999'/0'/0/0",
                id: 'hd-seed-fx-0-0',
            },
        ])
    })

    test('creates an account with only that chain at a free position', async () => {
        const result = await add(FREE, 'Second')

        expect(state().accounts).toHaveLength(2)
        expect(state().accounts[0]).toEqual(holder)
        expect(result.name).toBe('Second')
        expect(result.custody).toEqual({
            kind: 'local',
            seed: 'bip39',
            hd: FREE,
        })
        expect(Object.keys(result.chains)).toEqual([FIXTURE_CHAIN_ID])
    })

    test('creates the first account of a held seed no account references', async () => {
        state().setAccounts([])

        const result = await add(ORIGIN, 'First')

        expect(state().accounts).toEqual([result])
        expect(result.custody).toEqual({
            kind: 'local',
            seed: 'bip39',
            hd: ORIGIN,
        })
        expect(result.chains?.[FIXTURE_CHAIN_ID]?.keyPairId).toBe(
            'hd-seed-fx-0-0',
        )
    })

    test('refuses a derived address other than the expected one before any write', async () => {
        const before = state().accounts

        const failure = await state()
            .addChainAccount('hd-seed', FIXTURE_CHAIN_ID, FREE, 'X', 'fx-other')
            .catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(AddressMismatchError)
        expect(state().accounts).toBe(before)
    })

    test('derives the same address after the account is removed and added again', async () => {
        const first = await add(FREE)
        state().setAccounts([holder])

        const again = await add(FREE)

        expect(again.chains[FIXTURE_CHAIN_ID]).toEqual({
            ...first.chains[FIXTURE_CHAIN_ID],
            enabledAt: expect.any(Number),
        })
    })

    test('derives for the chain default testnet in developer mode', async () => {
        useNetworkStore.getState().setMode('developer')

        const result = await add(ORIGIN)

        expect(result.chains[FIXTURE_CHAIN_ID]?.address).toMatch(/^tfx/)
    })

    test.each(['algo25-seed', 'quantum-seed', 'device-1'])(
        'refuses wallet %s before the KMS is called',
        async walletId => {
            state().setAccounts([
                holder,
                buildTestAccount(TEST_CUSTODY.local, {
                    [FAKE_CHAIN_ID]: { address: 'S', keyPairId: 'algo25-key' },
                }),
                buildTestAccount(TEST_CUSTODY.explicit, {
                    [FAKE_CHAIN_ID]: { address: 'Q', keyPairId: 'quantum-key' },
                }),
                testAccount('hardware'),
            ])
            const before = state().accounts

            const failure = await add(ORIGIN, undefined, walletId).catch(
                (error: unknown) => error,
            )

            expect(failure).toBeInstanceOf(WalletCannotDeriveError)
            expect(
                (failure as WalletCannotDeriveError).metadata.messageKey,
            ).toBe('errors.account.generic')
            expect(derive).not.toHaveBeenCalled()
            expect(state().accounts).toBe(before)
        },
    )

    test('refuses an unregistered chain before the KMS is called', async () => {
        await expect(
            state().addChainAccount('hd-seed', 'unregistered' as never, ORIGIN),
        ).rejects.toBeInstanceOf(WalletCannotDeriveError)
        expect(derive).not.toHaveBeenCalled()
    })

    test('names the account that already holds the derived address', async () => {
        const watch = buildAccount({
            custody: { kind: 'watch' },
            chainId: FIXTURE_CHAIN_ID,
            chains: {
                [FIXTURE_CHAIN_ID]: { address: await fixtureAddressAt(FREE) },
            },
        })
        state().setAccounts([holder, watch])
        const before = state().accounts

        const failure = await add(FREE).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(DuplicateAccountError)
        expect(
            (failure as DuplicateAccountError).metadata.params,
        ).toMatchObject({ existingAccountId: watch.id })
        expect(state().accounts).toBe(before)
    })

    test('refuses a second add of the same chain at a position', async () => {
        await add(ORIGIN)

        const failure = await add(ORIGIN).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(DuplicateAccountError)
        expect(
            (failure as DuplicateAccountError).metadata.params,
        ).toMatchObject({ existingAccountId: holder.id })
    })

    test('refuses a holder that already has a different entry on the chain', async () => {
        const withEntry = {
            ...holder,
            chains: {
                ...holder.chains,
                [FIXTURE_CHAIN_ID]: { address: 'fx' + '00'.repeat(20) },
            },
        }
        state().setAccounts([withEntry])
        const before = state().accounts

        const failure = await add(ORIGIN).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(DuplicateAccountError)
        expect(
            (failure as DuplicateAccountError).metadata.params,
        ).toMatchObject({ existingAccountId: holder.id })
        expect(state().accounts).toBe(before)
    })

    test('leaves the accounts unchanged when the KMS rejects', async () => {
        derive.mockRejectedValueOnce(new Error('kms down'))
        const before = state().accounts

        await expect(add(ORIGIN)).rejects.toThrow('kms down')
        expect(state().accounts).toBe(before)
    })
})
