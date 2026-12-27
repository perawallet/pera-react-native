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

import { queryKeyReferencesScope } from '@perawallet/wallet-core-chain-contract'
import { describe, test, expect, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'

// This package's vitest.setup.ts mocks @perawallet/wallet-extension-platform-driver
// but not @perawallet/wallet-extension-provider, so importing the real (unmocked)
// chain-shared module below — needed to test against the real
// NETWORK_PARTITIONED_QUERY_MODULES rather than a fabricated one — would otherwise
// reach getProvider()'s real implementation and fail resolving react-native-mmkv
// (a native module vitest can't load). Scoped to this file rather than the shared
// setup: nothing else in this package's suite imports raw chain-shared code.
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
    }),
}))

import { NETWORK_PARTITIONED_QUERY_MODULES } from '@perawallet/wallet-core-chain-shared'
import {
    MODULE_PREFIX,
    isAssetQuery,
    invalidateAssetQueries,
    invalidateAssetQueriesForScope,
    getAssetPricesQueryKey,
    getAssetPriceHistoryQueryKey,
    getAssetMarketDataQueryKey,
    getAssetDetailsQueryKey,
    getRemoteAssetDetailsQueryKey,
    getAssetAuthoritiesQueryKey,
    isAssetPriceHistoryQuery,
    getAssetsQueryKey,
    hashAssetIds,
} from '../querykeys'

describe('hashAssetIds', () => {
    test('is stable for the same list', () => {
        expect(hashAssetIds(['1', '2', '3'])).toBe(
            hashAssetIds(['1', '2', '3']),
        )
    })

    test('distinguishes different ids', () => {
        expect(hashAssetIds(['1', '2'])).not.toBe(hashAssetIds(['1', '3']))
    })

    test('distinguishes reordered ids', () => {
        expect(hashAssetIds(['1', '2'])).not.toBe(hashAssetIds(['2', '1']))
    })

    test('distinguishes lists that concatenate alike', () => {
        expect(hashAssetIds(['1', '23'])).not.toBe(hashAssetIds(['12', '3']))
    })

    test('distinguishes a subset from its superset', () => {
        expect(hashAssetIds(['1', '2'])).not.toBe(hashAssetIds(['1', '2', '3']))
    })

    test('is fixed width regardless of list size', () => {
        const many = Array.from({ length: 20_000 }, (_, i) => String(i))

        expect(hashAssetIds(many).length).toBeLessThan(32)
    })

    test('does not collide across a large sweep of realistic id lists', () => {
        const digests = new Set<string>()
        for (let start = 0; start < 2000; start++) {
            digests.add(
                hashAssetIds(
                    Array.from({ length: 50 }, (_, i) => String(start + i)),
                ),
            )
        }

        expect(digests.size).toBe(2000)
    })
})

describe('getAssetsQueryKey', () => {
    test('keeps the ids out of the key so hashing it stays O(1)', () => {
        const key = getAssetsQueryKey(
            Array.from({ length: 20_000 }, (_, i) => String(i)),
            { chainId: 'algorand', networkId: 'mainnet' } as const,
        )

        expect(JSON.stringify(key).length).toBeLessThan(100)
    })

    test('is derivable from the ids alone, so cache seeding still matches', () => {
        expect(
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toEqual(
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        )
        expect(
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).not.toEqual(
            getAssetsQueryKey(['456'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        )
    })

    test('gives fetchMissing reads their own entry under the DB-only prefix', () => {
        const scope = {
            chainId: 'algorand',
            networkId: 'mainnet',
        } as const
        const dbOnly = getAssetsQueryKey(['123'], scope)
        const fetching = getAssetsQueryKey(['123'], scope, {
            fetchMissing: true,
        })

        expect(fetching).not.toEqual(dbOnly)
        expect(fetching.slice(0, dbOnly.length)).toEqual(dbOnly)
    })

    test('partitions by scope', () => {
        expect(
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).not.toEqual(
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'testnet',
            } as const),
        )
    })
})

describe('isAssetQuery', () => {
    test('returns true for any key whose first element is the module prefix', () => {
        expect(isAssetQuery([MODULE_PREFIX, 'prices', 'usd'])).toBe(true)
        expect(
            isAssetQuery(
                getAssetPricesQueryKey(['123'], {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const),
            ),
        ).toBe(true)
    })

    test('returns false for keys from other modules', () => {
        expect(isAssetQuery(['accounts', '123'])).toBe(false)
        expect(isAssetQuery([])).toBe(false)
    })

    // A key that skips the prefix is unreachable by invalidateAssetQueries — and
    // the authorities query has staleTime: Infinity, so nothing else would ever
    // refresh a cleared freeze address.
    test('every key factory in this module is reachable by the invalidator', () => {
        const keys = [
            getAssetPricesQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
            getAssetPriceHistoryQueryKey('123', '7d', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
            getAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
            getRemoteAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
            getAssetAuthoritiesQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
            getAssetsQueryKey(['123'], {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ]

        for (const key of keys) {
            expect(isAssetQuery(key), JSON.stringify(key)).toBe(true)
        }
    })
})

describe('invalidateAssetQueries', () => {
    test('invalidates only queries whose key begins with the module prefix', () => {
        const queryClient = new QueryClient()
        const spy = vi.spyOn(queryClient, 'invalidateQueries')

        invalidateAssetQueries(queryClient)

        expect(spy).toHaveBeenCalledWith({
            predicate: expect.any(Function),
        })

        const predicate = spy.mock.calls[0][0]!.predicate!
        expect(predicate({ queryKey: [MODULE_PREFIX, 'x'] } as never)).toBe(
            true,
        )
        expect(predicate({ queryKey: ['accounts'] } as never)).toBe(false)
    })
})

describe('invalidateAssetQueriesForScope', () => {
    const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
    const BASE = { chainId: 'base', networkId: 'mainnet' } as const
    const stored = getAssetPricesQueryKey(['1'], MAINNET)
    const acrossScopes = [MODULE_PREFIX, 'stored-across-scopes', []]
    const networkReads = [
        getAssetPriceHistoryQueryKey('1', 'one-day', MAINNET),
        getAssetMarketDataQueryKey('1', MAINNET),
        getAssetAuthoritiesQueryKey('1', MAINNET),
    ]
    const otherNetwork = [
        getAssetPricesQueryKey(['1'], BASE),
        getAssetMarketDataQueryKey('1', BASE),
    ]

    test.each([
        { includeNetworkReads: false, expected: [stored, acrossScopes] },
        {
            includeNetworkReads: true,
            expected: [stored, acrossScopes, ...networkReads],
        },
    ])(
        "marks the network's queries stale with network reads: $includeNetworkReads",
        ({ includeNetworkReads, expected }) => {
            const queryClient = new QueryClient()
            for (const key of [
                stored,
                acrossScopes,
                ...networkReads,
                ...otherNetwork,
            ]) {
                queryClient.setQueryData(key, 'data')
            }

            invalidateAssetQueriesForScope(queryClient, MAINNET, {
                includeNetworkReads,
            })

            expect(
                queryClient
                    .getQueryCache()
                    .getAll()
                    .filter(query => query.state.isInvalidated)
                    .map(query => query.queryKey),
            ).toEqual(expected)
        },
    )
})

describe('detail query keys', () => {
    test('getAssetDetailsQueryKey includes id and scope', () => {
        expect(
            getAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toEqual([
            MODULE_PREFIX,
            'detail',
            {
                assetId: '123',
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
            },
        ])
    })

    test('getRemoteAssetDetailsQueryKey is distinct from the canonical entry', () => {
        expect(
            getRemoteAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toEqual([
            MODULE_PREFIX,
            'detail-remote',
            {
                assetId: '123',
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
            },
        ])
        expect(
            getRemoteAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).not.toEqual(
            getAssetDetailsQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        )
    })

    test.each([
        ['getAssetDetailsQueryKey', getAssetDetailsQueryKey],
        ['getRemoteAssetDetailsQueryKey', getRemoteAssetDetailsQueryKey],
    ])('%s partitions the same asset id by scope', (_, getKey) => {
        expect(
            getKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).not.toEqual(
            getKey('123', {
                chainId: 'algorand',
                networkId: 'testnet',
            } as const),
        )
    })

    test('getAssetAuthoritiesQueryKey includes the authorities namespace', () => {
        expect(
            getAssetAuthoritiesQueryKey('123', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toEqual([
            MODULE_PREFIX,
            'authorities',
            {
                assetId: '123',
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
            },
        ])
    })

    test('getAssetPriceHistoryQueryKey includes asset id, period, and scope', () => {
        expect(
            getAssetPriceHistoryQueryKey('123', '7d', {
                chainId: 'algorand',
                networkId: 'mainnet',
            } as const),
        ).toEqual([
            MODULE_PREFIX,
            'prices',
            'history',
            {
                assetID: '123',
                period: '7d',
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
            },
        ])
    })
})

describe('getAssetMarketDataQueryKey', () => {
    test('keys the entry by asset and scope and is not a price-history key', () => {
        const key = getAssetMarketDataQueryKey('123', {
            chainId: 'algorand',
            networkId: 'mainnet',
        } as const)

        expect(key.slice(0, 2)).toEqual([MODULE_PREFIX, 'prices'])
        expect(isAssetPriceHistoryQuery(key)).toBe(false)
        expect(key[3]).toEqual({
            assetID: '123',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
        })
    })
})

describe('isAssetPriceHistoryQuery', () => {
    test('matches the asset price-history key', () => {
        const key = getAssetPriceHistoryQueryKey('123', 'one-week', {
            chainId: 'algorand',
            networkId: 'mainnet',
        } as const)

        expect(isAssetPriceHistoryQuery(key)).toBe(true)
    })

    test('rejects the sibling prices key and other asset keys', () => {
        // ['assets','prices','usd',…] shares two segments — the third must gate it.
        expect(
            isAssetPriceHistoryQuery(
                getAssetPricesQueryKey(['123'], {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const),
            ),
        ).toBe(false)
        expect(
            isAssetPriceHistoryQuery(
                getAssetsQueryKey(['123'], {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const),
            ),
        ).toBe(false)
        expect(isAssetPriceHistoryQuery(['accounts', 'balance-history'])).toBe(
            false,
        )
    })
})

describe('custom-network sweep', () => {
    test('every network-scoped key references its scope, which clearCustomNetworkCache matches on', () => {
        const custom = {
            chainId: 'algorand',
            networkId: 'custom',
        } as const
        const keys = [
            getAssetPricesQueryKey(['123'], custom),
            getAssetPriceHistoryQueryKey('123', '7d', custom),
            getAssetDetailsQueryKey('123', custom),
            getRemoteAssetDetailsQueryKey('123', custom),
            getAssetAuthoritiesQueryKey('123', custom),
            getAssetsQueryKey(['123'], custom),
        ]

        for (const key of keys) {
            expect(
                queryKeyReferencesScope(key, custom),
                JSON.stringify(key),
            ).toBe(true)
        }
    })
})

describe('NETWORK_PARTITIONED_QUERY_MODULES (chain-shared)', () => {
    test('includes this package MODULE_PREFIX, so clearCustomNetworkCache sweeps its custom-network entries', () => {
        // chain-shared/clearCustomNetworkCache.ts duplicates this package's
        // MODULE_PREFIX rather than importing it (importing back would cycle
        // — assets depends on chain-shared). This test is the drift guard: if
        // MODULE_PREFIX is ever renamed here, this fails in this package,
        // where the rename is happening, instead of silently going stale on
        // the chain-shared side.
        expect(NETWORK_PARTITIONED_QUERY_MODULES.has(MODULE_PREFIX)).toBe(true)
    })
})
