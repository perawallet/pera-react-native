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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    toScopeKey,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import {
    TEST_SIGNING_SCHEMES,
    testHdPath,
} from '@perawallet/wallet-core-chain-contract/testing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { HdAccountsUnsupportedError } from '../errors'
import {
    discoverAccounts,
    discoverDelegatedAccounts,
    discoverWalletCandidates,
    isFoundActiveOnlyElsewhere,
    mergeWalletCandidates,
} from '../account-discovery'
import type { GetPublicKey } from '../chain-adapter'
import { recordAuthorities } from '../store/recordAuthority'
import {
    fakeAccountsChain,
    registerFakeHdPath,
    TESTNET_SCOPE,
} from './fakeAccountsChain'
import { addressOn, authorityOf, hdIndexOf, signingKeyOn } from '../credentials'
import type { LocalAccount, WalletAccount } from '../models'
import {
    ALGORAND,
    BASE,
    ETHEREUM,
    familyHdAddress,
    familyHdKeyId,
    registerChainFamilies,
} from './chainFamilies'

vi.mock('../store/recordAuthority', async importOriginal => {
    const actual =
        await importOriginal<typeof import('../store/recordAuthority')>()
    return { ...actual, recordAuthorities: vi.fn(actual.recordAuthorities) }
})

// The chain's activity probe takes the addresses and answers per address; the
// fast-lookup shape these specs were written against maps straight onto it.
const mockFetchAccountFastLookup = vi.fn()

const installFakeChain = () => {
    const { adapter, codec } = fakeAccountsChain()
    vi.mocked(codec.fromPublicKey).mockImplementation(
        (bytes: Uint8Array) => `ADDRESS_${bytes[0]}_${bytes[1]}`,
    )
    vi.mocked(adapter.checkActivity).mockImplementation(async addresses => {
        const results: { address: string; accountExists: boolean }[] =
            await mockFetchAccountFastLookup(addresses)
        return new Map(results.map(r => [r.address, r.accountExists]))
    })
}

const addressOf = (account: WalletAccount) => addressOn(account, TESTNET_SCOPE)

const createMockGetPublicKey = (): GetPublicKey =>
    vi.fn(
        async (params: { account: number; keyIndex: number }) =>
            new Uint8Array([params.account, params.keyIndex]),
    )

describe('discoverAccounts', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        installFakeChain()
        registerFakeHdPath()
    })

    it('throws for a chain whose descriptor declares no HD path', async () => {
        getProvider().chains.reset()

        await expect(
            discoverAccounts({
                scope: TESTNET_SCOPE,
                getPublicKey: createMockGetPublicKey(),
                walletKeyId: 'test-wallet',
            }),
        ).rejects.toThrow(HdAccountsUnsupportedError)
    })

    const createMockFastLookupResponse = (
        addresses: string[],
        existingAddresses: Set<string>,
    ) => {
        return addresses.map(addr => ({
            address: addr,
            accountExists: existingAddresses.has(addr),
        }))
    }

    it('should find accounts with activity and return them in sorted order', async () => {
        mockFetchAccountFastLookup.mockResolvedValue(
            createMockFastLookupResponse(
                ['ADDRESS_0_0', 'ADDRESS_0_1', 'ADDRESS_0_2'],
                new Set(['ADDRESS_0_0', 'ADDRESS_0_2']),
            ),
        )

        registerFakeHdPath({
            account: { gapLimit: 1 },
            keyIndex: { gapLimit: 2 },
        })

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts).toHaveLength(2)
        expect(addressOf(accounts[0])).toBe('ADDRESS_0_0')
        expect(hdIndexOf(accounts[0])?.account).toBe(0)
        expect(hdIndexOf(accounts[0])?.keyIndex).toBe(0)
        expect(addressOf(accounts[1])).toBe('ADDRESS_0_2')
        expect(hdIndexOf(accounts[1])?.account).toBe(0)
        expect(hdIndexOf(accounts[1])?.keyIndex).toBe(2)
    })

    it('probes no batch once aborted, and offers nothing as no probe answered', async () => {
        const controller = new AbortController()
        controller.abort()

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
            signal: controller.signal,
        })

        expect(mockFetchAccountFastLookup).not.toHaveBeenCalled()
        expect(accounts).toEqual([])
    })

    it('finds every account of a seed holding more than fifty, with no cap on the search', async () => {
        const ACTIVE_ACCOUNTS = 60
        const isActive = (address: string) => {
            const [, account, keyIndex] = address.split('_').map(Number)
            return account < ACTIVE_ACCOUNTS && keyIndex === 0
        }
        mockFetchAccountFastLookup.mockImplementation(
            async (addresses: string[]) =>
                addresses.map(address => ({
                    address,
                    accountExists: isActive(address),
                })),
        )

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts.map(account => hdIndexOf(account))).toEqual(
            Array.from({ length: ACTIVE_ACCOUNTS }, (_, account) => ({
                account,
                keyIndex: 0,
            })),
        )
    })

    it('keeps the accounts found before a later batch of the same account index rejects', async () => {
        mockFetchAccountFastLookup.mockImplementation(
            async (addresses: string[]) => {
                if (addresses.includes('ADDRESS_0_5')) {
                    throw new Error('offline')
                }
                return addresses.map(address => ({
                    address,
                    accountExists: address.startsWith('ADDRESS_0_'),
                }))
            },
        )

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts.map(account => hdIndexOf(account))).toEqual(
            [0, 1, 2, 3, 4].map(keyIndex => ({ account: 0, keyIndex })),
        )
    })

    it('returns nothing when every activity probe rejects, rather than the first account', async () => {
        mockFetchAccountFastLookup.mockRejectedValue(new Error('offline'))

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts).toEqual([])
    })

    it('should sort accounts by account index first, then by key index', async () => {
        mockFetchAccountFastLookup.mockResolvedValue([
            { address: 'ADDRESS_1_0', accountExists: true },
            { address: 'ADDRESS_0_0', accountExists: true },
            { address: 'ADDRESS_0_1', accountExists: true },
            { address: 'ADDRESS_1_1', accountExists: true },
            { address: 'ADDRESS_0_2', accountExists: true },
        ])

        registerFakeHdPath({
            account: { gapLimit: 5 },
            keyIndex: { gapLimit: 5 },
        })

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts).toHaveLength(5)
        expect(addressOf(accounts[0])).toBe('ADDRESS_0_0')
        expect(addressOf(accounts[1])).toBe('ADDRESS_0_1')
        expect(addressOf(accounts[2])).toBe('ADDRESS_0_2')
        expect(addressOf(accounts[3])).toBe('ADDRESS_1_0')
        expect(addressOf(accounts[4])).toBe('ADDRESS_1_1')
    })

    it('should stop after account gap limit', async () => {
        mockFetchAccountFastLookup.mockImplementation(async addresses => {
            const hasActivity = addresses.some(
                (addr: string) =>
                    addr === 'ADDRESS_0_0' || addr === 'ADDRESS_2_0',
            )
            return addresses.map((addr: string) => ({
                address: addr,
                accountExists: hasActivity,
            }))
        })

        registerFakeHdPath({
            account: { gapLimit: 5 },
            keyIndex: { gapLimit: 1 },
        })

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts.length).toBeGreaterThan(0)
    })

    it('should return first account if no activity found', async () => {
        mockFetchAccountFastLookup.mockResolvedValue([
            { address: 'ADDRESS_0_0', accountExists: false },
        ])

        registerFakeHdPath({
            account: { gapLimit: 2 },
            keyIndex: { gapLimit: 2 },
        })

        const accounts = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(accounts).toHaveLength(1)
        expect(addressOf(accounts[0])).toBe('ADDRESS_0_0')
        expect(hdIndexOf(accounts[0])?.account).toBe(0)
        expect(hdIndexOf(accounts[0])?.keyIndex).toBe(0)
    })

    it('stamps discovered accounts with an HD custody and their chain entry', async () => {
        mockFetchAccountFastLookup.mockResolvedValue([
            { address: 'ADDRESS_0_0', accountExists: false },
        ])

        registerFakeHdPath({
            account: { gapLimit: 2 },
            keyIndex: { gapLimit: 2 },
        })

        const [account] = await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(account.custody).toEqual({
            kind: 'local',
            seed: 'bip39',
            hd: { account: 0, keyIndex: 0 },
        })
        expect(account.chains).toEqual({
            algorand: {
                address: 'ADDRESS_0_0',
                keyPairId: 'test-wallet-acc0-idx0-dt9',
                enabledAt: expect.any(Number),
                enabledBy: 'created',
            },
        })
        expect(signingKeyOn(account, 'algorand')).toBe(
            fakeAccountsChain().adapter.hdKeyPairId('test-wallet', {
                account: 0,
                keyIndex: 0,
            }),
        )
    })

    it('should use batch API for account activity checks', async () => {
        const addressesChecked: string[] = []
        mockFetchAccountFastLookup.mockImplementation(async addresses => {
            addressesChecked.push(...addresses)
            return addresses.map((addr: string) => ({
                address: addr,
                accountExists: false,
            }))
        })

        registerFakeHdPath({
            account: { gapLimit: 2 },
            keyIndex: { gapLimit: 3 },
        })

        await discoverAccounts({
            scope: TESTNET_SCOPE,
            getPublicKey: createMockGetPublicKey(),
            walletKeyId: 'test-wallet',
        })

        expect(fakeAccountsChain().adapter.checkActivity).toHaveBeenCalledWith(
            expect.any(Array),
            TESTNET_SCOPE,
            undefined,
        )
        const calls = mockFetchAccountFastLookup.mock.calls
        expect(calls.length).toBeGreaterThan(0)
    })
})

describe('discoverDelegatedAccounts', () => {
    it('scans every provided address on the active network and labels results with it', async () => {
        const fetchDelegatedAddresses = vi.mocked(
            fakeAccountsChain().adapter.authority!.fetchDelegatedAddresses,
        )
        fetchDelegatedAddresses.mockImplementation(async authAddress =>
            authAddress === 'EXPLICIT_ADDRESS' ? ['REKEYED_FROM_EXPLICIT'] : [],
        )

        const accounts = await discoverDelegatedAccounts({
            accountAddresses: ['EXPLICIT_ADDRESS', 'OTHER_ADDRESS'],
            scope: TESTNET_SCOPE,
        })

        expect(accounts).toHaveLength(1)
        expect(addressOf(accounts[0])).toBe('REKEYED_FROM_EXPLICIT')
        expect(authorityOf(accounts[0], TESTNET_SCOPE)).toBe('EXPLICIT_ADDRESS')
        expect(accounts[0].custody).toEqual({ kind: 'watch' })
        expect(accounts[0].chains).toEqual({
            algorand: {
                address: 'REKEYED_FROM_EXPLICIT',
                enabledAt: expect.any(Number),
                enabledBy: 'created',
            },
        })
        expect(fetchDelegatedAddresses.mock.calls).toEqual([
            ['EXPLICIT_ADDRESS', TESTNET_SCOPE],
            ['OTHER_ADDRESS', TESTNET_SCOPE],
        ])
    })

    it("records a source's authorities before it returns their accounts", async () => {
        vi.mocked(
            fakeAccountsChain().adapter.authority!.fetchDelegatedAddresses,
        ).mockResolvedValue(['ONE', 'TWO'])
        let finishRecording: () => void = () => {}
        vi.mocked(recordAuthorities)
            .mockClear()
            .mockReturnValueOnce(
                new Promise<void>(resolve => {
                    finishRecording = resolve
                }),
            )
        let isReturned = false

        const discovery = discoverDelegatedAccounts({
            accountAddresses: ['SRC'],
            scope: TESTNET_SCOPE,
        }).then(() => {
            isReturned = true
        })
        await new Promise(resolve => setTimeout(resolve))

        expect(vi.mocked(recordAuthorities).mock.calls).toEqual([
            [{ [toScopeKey(TESTNET_SCOPE)]: { ONE: 'SRC', TWO: 'SRC' } }],
        ])
        expect(isReturned).toBe(false)
        finishRecording()
        await discovery
        expect(isReturned).toBe(true)
    })

    it('scans at most four authorities at once', async () => {
        const fetchDelegatedAddresses = vi.mocked(
            fakeAccountsChain().adapter.authority!.fetchDelegatedAddresses,
        )
        let inFlight = 0
        let peak = 0
        fetchDelegatedAddresses.mockImplementation(async () => {
            inFlight++
            peak = Math.max(peak, inFlight)
            await new Promise(resolve => setTimeout(resolve, 1))
            inFlight--
            return []
        })

        await discoverDelegatedAccounts({
            accountAddresses: Array.from({ length: 10 }, (_, i) => `A${i}`),
            scope: TESTNET_SCOPE,
        })

        expect(fetchDelegatedAddresses).toHaveBeenCalledTimes(10)
        expect(peak).toBe(4)
    })

    it('rejects when any authority scan fails', async () => {
        const fetchDelegatedAddresses = vi.mocked(
            fakeAccountsChain().adapter.authority!.fetchDelegatedAddresses,
        )
        const offline = new Error('offline')
        fetchDelegatedAddresses.mockImplementation(async authAddress => {
            if (authAddress === 'B') throw offline
            return ['REKEYED']
        })

        await expect(
            discoverDelegatedAccounts({
                accountAddresses: ['A', 'B'],
                scope: TESTNET_SCOPE,
            }),
        ).rejects.toBe(offline)
    })
})

describe('discoverWalletCandidates', () => {
    const CHAIN_IDS = [ALGORAND, ETHEREUM, BASE]

    const activeOn = (
        families: ReturnType<typeof registerChainFamilies>,
        chainId: typeof ALGORAND,
        addresses: readonly string[],
    ) =>
        families.checkActivity
            .get(chainId)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(probed.map(a => [a, addresses.includes(a)])),
            )

    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('returns an index active only on a non-default chain with the default chains derived address and that chain', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [])
        activeOn(families, ETHEREUM, [])
        activeOn(families, BASE, [familyHdAddress('evm', 2, 0)])

        const { accounts: found, isOriginFallback } =
            await discoverWalletCandidates({
                walletKeyId: 'seed',
                chainIds: CHAIN_IDS,
            })

        expect(isOriginFallback).toBe(false)
        expect(found).toHaveLength(1)
        expect(hdIndexOf(found[0])).toEqual({ account: 2, keyIndex: 0 })
        expect(found[0].chains).toEqual({
            [ALGORAND]: expect.objectContaining({
                address: familyHdAddress('algorand', 2, 0),
                keyPairId: familyHdKeyId('seed', 'algorand', 2, 0),
                enabledBy: 'created',
            }),
            [ETHEREUM]: expect.objectContaining({
                address: familyHdAddress('evm', 2, 0),
                keyPairId: familyHdKeyId('seed', 'evm', 2, 0),
                enabledBy: 'created',
            }),
            [BASE]: expect.objectContaining({
                address: familyHdAddress('evm', 2, 0),
                keyPairId: familyHdKeyId('seed', 'evm', 2, 0),
                enabledBy: 'discovery',
            }),
        })
    })

    it('says a walk stopped at its key index limit, and a further scan from what it found finds the rest', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        const used = Array.from({ length: 30 }, (_, keyIndex) =>
            familyHdAddress('evm', 0, keyIndex),
        )
        activeOn(families, ALGORAND, [])
        activeOn(families, ETHEREUM, used)
        activeOn(families, BASE, [])
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

        const first = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
        })
        const further = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
            heldIndexes: first.accounts.flatMap(
                account => hdIndexOf(account) ?? [],
            ),
            extendLimits: ['key'],
        })
        warn.mockRestore()

        expect(first.reachedLimits).toEqual(['key'])
        expect(first.accounts).toHaveLength(20)
        expect(further.reachedLimits).toEqual([])
        expect(further.accounts.map(a => hdIndexOf(a)?.keyIndex)).toEqual(
            Array.from({ length: 30 }, (_, keyIndex) => keyIndex),
        )
    })

    it('marks a default chain found active as discovered, and one only derived as created', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 0, 0)])
        activeOn(families, BASE, [])

        const { accounts: found } = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
        })

        expect(found[0].chains[ALGORAND]?.enabledBy).toBe('created')
        expect(found[0].chains[ETHEREUM]?.enabledBy).toBe('discovery')
    })

    it('returns the first account alone, marked as a fallback, when nothing is active', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [])
        activeOn(families, ETHEREUM, [])
        activeOn(families, BASE, [])

        const { accounts: found, isOriginFallback } =
            await discoverWalletCandidates({
                walletKeyId: 'seed',
                chainIds: CHAIN_IDS,
            })

        expect(found.map(hdIndexOf)).toEqual([{ account: 0, keyIndex: 0 }])
        expect(Object.keys(found[0].chains)).toEqual([ALGORAND, ETHEREUM])
        expect(isOriginFallback).toBe(true)
    })

    it('returns nothing when no activity probe answered', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        for (const checkActivity of families.checkActivity.values()) {
            checkActivity.mockRejectedValue(new Error('offline'))
        }

        await expect(
            discoverWalletCandidates({
                walletKeyId: 'seed',
                chainIds: CHAIN_IDS,
            }),
        ).resolves.toMatchObject({ accounts: [] })
    })

    it('names a chain whose probe rejects while still returning what the others found', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 1, 0)])
        activeOn(families, ETHEREUM, [])
        families.checkActivity
            .get(BASE)!
            .mockRejectedValue(new Error('rpc down'))

        const { accounts, failedChainIds } = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
        })

        expect(accounts.map(hdIndexOf)).toEqual([{ account: 1, keyIndex: 0 }])
        expect(failedChainIds).toEqual([BASE])
    })

    it('names every chain when none answered', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        for (const checkActivity of families.checkActivity.values()) {
            checkActivity.mockRejectedValue(new Error('offline'))
        }

        await expect(
            discoverWalletCandidates({
                walletKeyId: 'seed',
                chainIds: CHAIN_IDS,
            }),
        ).resolves.toEqual({ accounts: [], failedChainIds: CHAIN_IDS })
    })

    it('reports progress, leaving an index the wallet holds out of the found count', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [
            familyHdAddress('algorand', 0, 0),
            familyHdAddress('algorand', 1, 0),
        ])
        activeOn(families, ETHEREUM, [])
        activeOn(families, BASE, [])
        const onProgress = vi.fn()

        await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
            onProgress,
            isHeld: ({ index }) => index.account === 0,
        })

        expect(onProgress.mock.calls[0]![0]).toMatchObject({
            chainIds: CHAIN_IDS,
            checkedAccountCount: 0,
            foundCount: 0,
        })
        expect(onProgress.mock.calls.at(-1)![0]).toMatchObject({
            // Indexes 0-4, then the two still needed to close the gap.
            checkedAccountCount: 7,
            foundCount: 1,
        })
    })

    it('offers no index that is active only on a path other than the first', async () => {
        const other = testHdPath({
            scheme: TEST_SIGNING_SCHEMES.secp256k1,
            purpose: 84,
            coinType: 60,
        })
        const families = registerChainFamilies(CHAIN_IDS, [], {
            hdPaths: new Map([
                [
                    ETHEREUM,
                    [
                        testHdPath({
                            scheme: TEST_SIGNING_SCHEMES.secp256k1,
                            coinType: 60,
                        }),
                        other,
                    ],
                ],
            ]),
        })
        activeOn(families, ALGORAND, [])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 2, 0, other)])
        activeOn(families, BASE, [])
        const onProgress = vi.fn()

        const { accounts: found, isOriginFallback } =
            await discoverWalletCandidates({
                walletKeyId: 'seed',
                chainIds: CHAIN_IDS,
                onProgress,
            })

        expect(found.map(hdIndexOf)).toEqual([{ account: 0, keyIndex: 0 }])
        expect(isOriginFallback).toBe(true)
        expect(onProgress.mock.calls.at(-1)![0]).toMatchObject({
            foundCount: 0,
        })
    })

    it('probes no batch once aborted', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        const controller = new AbortController()
        controller.abort()

        const { accounts } = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
            signal: controller.signal,
        })

        for (const checkActivity of families.checkActivity.values()) {
            expect(checkActivity).not.toHaveBeenCalled()
        }
        expect(accounts).toEqual([])
    })

    it('orders accounts by path', async () => {
        const families = registerChainFamilies(CHAIN_IDS)
        activeOn(families, ALGORAND, [
            familyHdAddress('algorand', 1, 0),
            familyHdAddress('algorand', 0, 0),
        ])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 0, 1)])
        activeOn(families, BASE, [])

        const { accounts: found } = await discoverWalletCandidates({
            walletKeyId: 'seed',
            chainIds: CHAIN_IDS,
        })

        expect(found.map(hdIndexOf)).toEqual([
            { account: 0, keyIndex: 0 },
            { account: 0, keyIndex: 1 },
            { account: 1, keyIndex: 0 },
        ])
    })
})

describe('mergeWalletCandidates', () => {
    const accountAt = (
        account: number,
        chains: Record<string, string>,
    ): LocalAccount =>
        ({
            id: `id-${account}-${Object.keys(chains).join('-')}`,
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account, keyIndex: 0 },
            },
            chains: Object.fromEntries(
                Object.entries(chains).map(([chainId, address]) => [
                    chainId,
                    { address, keyPairId: `key-${account}` },
                ]),
            ),
        }) as unknown as LocalAccount

    it('keeps what the first walk found when the retry finds less', () => {
        const first = {
            accounts: [accountAt(0, { algorand: 'ALGO0' })],
            failedChainIds: ['ethereum' as ChainId],
        }
        const retry = {
            accounts: [],
            failedChainIds: ['algorand', 'ethereum'] as ChainId[],
        }

        expect(mergeWalletCandidates(first, retry)).toEqual({
            ...first,
            isOriginFallback: false,
        })
    })

    it("keeps the later walk's stop at the limits, as it reached at least as far", () => {
        const first = {
            accounts: [accountAt(0, { algorand: 'ALGO0' })],
            failedChainIds: [] as ChainId[],
            reachedLimits: ['key' as const],
        }
        const further = { ...first, reachedLimits: [] }

        expect(mergeWalletCandidates(first, further).reachedLimits).toEqual([])
        expect(mergeWalletCandidates(further, first).reachedLimits).toEqual([
            'key',
        ])
    })

    it('keeps the earlier walk stopping at its limits when a network failed in the retry, as its gap then closes short of them', () => {
        const first = {
            accounts: [accountAt(0, { ethereum: '0x0' })],
            failedChainIds: ['base'] as ChainId[],
            reachedLimits: ['key' as const],
        }
        const retry = {
            accounts: [accountAt(0, { base: '0x0' })],
            failedChainIds: ['ethereum'] as ChainId[],
            reachedLimits: [],
        }

        expect(mergeWalletCandidates(first, retry).reachedLimits).toEqual([
            'key',
        ])
    })

    it("adds the retry's accounts and joins the chains of an index both found, in index order", () => {
        const first = {
            accounts: [
                accountAt(0, { algorand: 'ALGO0' }),
                accountAt(3, { algorand: 'ALGO3' }),
            ],
            failedChainIds: ['ethereum' as ChainId],
        }
        const retry = {
            accounts: [
                accountAt(0, { ethereum: '0x0' }),
                accountAt(2, { ethereum: '0x2' }),
            ],
            failedChainIds: [] as ChainId[],
        }

        const merged = mergeWalletCandidates(first, retry)

        expect(
            merged.accounts.map(account => hdIndexOf(account)?.account),
        ).toEqual([0, 2, 3])
        expect(Object.keys(merged.accounts[0]!.chains).sort()).toEqual([
            'algorand',
            'ethereum',
        ])
        expect(merged.failedChainIds).toEqual([])
    })

    it("keeps a chain found active when the retry couldn't check it", () => {
        const foundOn = (activeChainId: string) => {
            const account = accountAt(0, { algorand: 'ALGO0', ethereum: '0x0' })
            account.chains[activeChainId as ChainId]!.enabledBy = 'discovery'
            return account
        }
        const first = {
            accounts: [foundOn('algorand')],
            failedChainIds: ['ethereum' as ChainId],
        }
        const retry = {
            accounts: [foundOn('ethereum')],
            failedChainIds: ['algorand' as ChainId],
        }

        const [merged] = mergeWalletCandidates(first, retry).accounts

        expect(merged!.chains.algorand?.enabledBy).toBe('discovery')
        expect(merged!.chains.ethereum?.enabledBy).toBe('discovery')
    })

    it('drops the first account offered for want of activity once the other walk finds some', () => {
        const fallback = {
            accounts: [accountAt(0, { algorand: 'ALGO0' })],
            failedChainIds: ['ethereum' as ChainId],
            isOriginFallback: true,
        }
        const active = {
            accounts: [accountAt(2, { ethereum: '0x2' })],
            failedChainIds: [] as ChainId[],
        }

        for (const merged of [
            mergeWalletCandidates(fallback, active),
            mergeWalletCandidates(active, fallback),
        ]) {
            expect(
                merged.accounts.map(account => hdIndexOf(account)?.account),
            ).toEqual([2])
            expect(merged.isOriginFallback).toBe(false)
        }
    })

    it('keeps the fallback account when neither walk found activity, and keeps it a fallback', () => {
        const fallback = {
            accounts: [accountAt(0, { algorand: 'ALGO0' })],
            failedChainIds: ['ethereum' as ChainId],
            isOriginFallback: true,
        }
        const unanswered = {
            accounts: [],
            failedChainIds: ['algorand', 'ethereum'] as ChainId[],
        }

        const merged = mergeWalletCandidates(fallback, unanswered)

        expect(merged.accounts).toEqual(fallback.accounts)
        expect(merged.isOriginFallback).toBe(true)
    })

    it('counts a chain as unchecked only when neither walk heard from it', () => {
        const merged = mergeWalletCandidates(
            {
                accounts: [],
                failedChainIds: ['ethereum', 'base'] as ChainId[],
            },
            {
                accounts: [],
                failedChainIds: ['base', 'algorand'] as ChainId[],
            },
        )

        expect(merged.failedChainIds).toEqual(['base'])
    })
})

describe('isFoundActiveOnlyElsewhere', () => {
    const accountOn = (
        chains: Partial<Record<ChainId, 'discovery' | 'created'>>,
    ): WalletAccount =>
        ({
            chains: Object.fromEntries(
                Object.entries(chains).map(([chainId, enabledBy]) => [
                    chainId,
                    { address: `${chainId}-address`, enabledBy },
                ]),
            ),
        }) as unknown as WalletAccount

    it('is true when every account was found active only on other chains', () => {
        const accounts = [
            accountOn({ algorand: 'created', ethereum: 'discovery' }),
            accountOn({ algorand: 'created', base: 'discovery' }),
        ]

        expect(
            isFoundActiveOnlyElsewhere(accounts, 'algorand' as ChainId),
        ).toBe(true)
    })

    it('is false when any account was found active on the chain', () => {
        const accounts = [
            accountOn({ algorand: 'created', ethereum: 'discovery' }),
            accountOn({ algorand: 'discovery' }),
        ]

        expect(
            isFoundActiveOnlyElsewhere(accounts, 'algorand' as ChainId),
        ).toBe(false)
    })

    it('is false for an account discovery did not find active anywhere', () => {
        const accounts = [
            accountOn({ algorand: 'created', ethereum: 'created' }),
        ]

        expect(
            isFoundActiveOnlyElsewhere(accounts, 'algorand' as ChainId),
        ).toBe(false)
    })

    it('is false for an account with no entry on the chain, whose address another account holds', () => {
        const accounts = [accountOn({ ethereum: 'discovery' })]

        expect(
            isFoundActiveOnlyElsewhere(accounts, 'algorand' as ChainId),
        ).toBe(false)
    })

    it('is false with no accounts', () => {
        expect(isFoundActiveOnlyElsewhere([], 'algorand' as ChainId)).toBe(
            false,
        )
    })
})
