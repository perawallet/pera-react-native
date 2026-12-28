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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import type { AccountStateSnapshot } from '../../chain-adapter'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    FAKE_CHAIN_ID,
    MAINNET_SCOPE,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { authorityOf } from '../../credentials'
import { useAccountChainStateStore } from '../../store'
import { useLedgerAccountPreview } from '../useLedgerAccountPreview'

const NATIVE_ASSET_ID = '0'

/** The native balance in base units (6 decimals); holdings beside it in base units. */
const onChainState = (
    nativeBaseUnits: number,
    holdings: { assetId: string; amount: number; isFrozen?: boolean }[] = [],
    authorityAddress: string | null = null,
): AccountStateSnapshot => ({
    nativeBalance: new Decimal(nativeBaseUnits).div(1_000_000),
    nativeBalanceBaseUnits: new Decimal(nativeBaseUnits),
    minBalance: new Decimal(0),
    authorityAddress,
    chainState: { family: 'evm', nonce: { latest: 0, pending: 0 } },
    holdings: [
        {
            assetId: NATIVE_ASSET_ID,
            amount: new Decimal(nativeBaseUnits),
        },
        ...holdings.map(({ assetId, amount, isFrozen }) => ({
            assetId,
            amount: new Decimal(amount),
            ...(isFrozen === undefined
                ? {}
                : { native: { family: 'algorand' as const, isFrozen } }),
        })),
    ],
    observedCursor: null,
})

const mocks = vi.hoisted(() => ({
    useOnChainAccountStateQuery: vi.fn(),
    useDelegatedAddressesQuery: vi.fn(),
    useAssetsQuery: vi.fn(),
    useAssetPricesQuery: vi.fn(),
    useCurrency: vi.fn(),
}))

vi.mock('../useOnChainAccountStateQuery', () => ({
    useOnChainAccountStateQuery: mocks.useOnChainAccountStateQuery,
}))
vi.mock('../useDelegatedAddressesQuery', () => ({
    useDelegatedAddressesQuery: mocks.useDelegatedAddressesQuery,
}))
vi.mock('@perawallet/wallet-core-assets', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-assets')
    >('@perawallet/wallet-core-assets')
    return {
        ...actual,
        useAssetsQuery: mocks.useAssetsQuery,
        useAssetPricesQuery: mocks.useAssetPricesQuery,
    }
})
vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: mocks.useCurrency,
}))

beforeEach(() => {
    registerFakeAccountsChain()
    useAccountChainStateStore.getState().resetState()
    vi.clearAllMocks()
    mocks.useCurrency.mockReturnValue({
        usdToPreferred: (usd: Decimal) => usd, // 1:1 USD for tests
    })
    mocks.useAssetsQuery.mockReturnValue({ data: new Map(), isPending: false })
    mocks.useAssetPricesQuery.mockReturnValue({
        data: new Map([
            [
                NATIVE_ASSET_ID,
                { assetId: NATIVE_ASSET_ID, usdPrice: new Decimal(2) },
            ],
        ]),
        isPending: false,
    })
    mocks.useDelegatedAddressesQuery.mockReturnValue({
        delegatedAddresses: [],
        isLoading: false,
        isError: false,
    })
})

describe('useLedgerAccountPreview', () => {
    it('composes native balance and total fiat value', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(3_000_000),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.isLoading).toBe(false)
        expect(result.current.preview?.nativeBalance.toString()).toBe('3')
        expect(result.current.preview?.totalFiatValue?.toString()).toBe('6')
        expect(result.current.preview?.assets).toHaveLength(1)
        expect(result.current.preview?.assets[0].isNative).toBe(true)
        expect(result.current.preview?.assets[0].unitName).toBe('ALGO')
        expect(result.current.preview?.assets[0].decimals).toBe(6)
        expect(result.current.preview?.assets[0].usdPrice?.toString()).toBe('2')
    })

    it('reports the restriction a holding carries and none for the native asset', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(1_000_000, [
                { assetId: '31', amount: 1, isFrozen: true },
                { assetId: '32', amount: 1, isFrozen: false },
                { assetId: '33', amount: 1 },
            ]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.preview?.assets.map(a => a.restriction)).toEqual([
            null,
            'transferBlocked',
            null,
            null,
        ])
    })

    it('includes ASA holdings with metadata, fiat value and verification tier', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0, [
                { assetId: '31566704', amount: 1_500_000, isFrozen: false },
            ]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useAssetsQuery.mockReturnValue({
            data: new Map([
                [
                    '31566704',
                    {
                        assetId: '31566704',
                        name: 'USDC',
                        unitName: 'USDC',
                        decimals: 6,
                        peraMetadata: {
                            verificationTier: 'verified',
                            logo: 'https://logo',
                        },
                    },
                ],
            ]),
            isPending: false,
        })
        mocks.useAssetPricesQuery.mockReturnValue({
            data: new Map([
                ['0', { assetId: '0', usdPrice: new Decimal(0) }],
                ['31566704', { assetId: '31566704', usdPrice: new Decimal(1) }],
            ]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        const usdc = result.current.preview?.assets.find(
            a => a.assetId === '31566704',
        )
        expect(usdc?.amount.toString()).toBe('1.5')
        expect(usdc?.fiatValue?.toString()).toBe('1.5')
        expect(usdc?.verificationTier).toBe('verified')
        expect(usdc?.name).toBe('USDC')
        expect(usdc?.decimals).toBe(6)
        expect(usdc?.usdPrice?.toString()).toBe('1')
    })

    it('flags holdings with missing asset metadata instead of pretending decimals=0', () => {
        // Arrange
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0, [
                { assetId: '99999999', amount: 42, isFrozen: false },
            ]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        // useAssetsQuery returns an empty Map (beforeEach default) — no metadata for 99999999

        // Act
        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        // Assert
        const asa = result.current.preview?.assets.find(
            a => a.assetId === '99999999',
        )
        expect(asa?.name).toBe('99999999')
        expect(asa?.unitName).toBe('')
        expect(asa?.verificationTier).toBe('unverified')
        expect(asa?.hasKnownDecimals).toBe(false)
        expect(asa?.fiatValue?.toString()).toBe('0')
        expect(asa?.isNative).toBe(false)
    })

    it('excludes unknown-decimals holdings from fiat totals even when a price exists', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0, [
                { assetId: '99999999', amount: 42, isFrozen: false },
            ]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useAssetPricesQuery.mockReturnValue({
            data: new Map([
                ['0', { assetId: '0', usdPrice: new Decimal(2) }],
                ['99999999', { assetId: '99999999', usdPrice: new Decimal(1) }],
            ]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        // A price times a base-unit amount would be garbage — the holding
        // must contribute nothing to fiat until its decimals are known.
        const asa = result.current.preview?.assets.find(
            a => a.assetId === '99999999',
        )
        expect(asa?.fiatValue?.toString()).toBe('0')
        expect(result.current.preview?.totalFiatValue?.toString()).toBe('0')
    })

    it('marks ALGO and metadata-backed holdings as having known decimals', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(1_000_000, [
                { assetId: '31566704', amount: 1_500_000, isFrozen: false },
            ]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useAssetsQuery.mockReturnValue({
            data: new Map([
                [
                    '31566704',
                    {
                        assetId: '31566704',
                        name: 'USDC',
                        unitName: 'USDC',
                        decimals: 6,
                    },
                ],
            ]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(
            result.current.preview?.assets.map(a => a.hasKnownDecimals),
        ).toEqual([true, true])
    })

    it('reports delegatedTo when the account is rekeyed', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0, [], 'AUTHADDR'),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: ['SOMEONE'],
            isLoading: false,
            isError: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.preview?.delegation).toEqual({
            kind: 'delegatedTo',
            authorityAddress: 'AUTHADDR',
        })
    })

    it('records the on-chain authority in the chain-state slice', () => {
        const account = buildTestAccount(TEST_CUSTODY.watch, {
            [FAKE_CHAIN_ID]: { address: 'ADDR' },
        })
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0, [], 'AUTHADDR'),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        renderHook(() => useLedgerAccountPreview('ADDR', MAINNET_SCOPE))

        expect(authorityOf(account, MAINNET_SCOPE)).toBe('AUTHADDR')
    })

    it('reports canSignFor when accounts are rekeyed to it and it is not rekeyed', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useDelegatedAddressesQuery.mockReturnValue({
            delegatedAddresses: ['R1', 'R2'],
            isLoading: false,
            isError: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.preview?.delegation).toEqual({
            kind: 'canSignFor',
            addresses: ['R1', 'R2'],
        })
    })

    it('reports rekey none when neither applies', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(0),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.preview?.delegation).toEqual({ kind: 'none' })
    })

    it('surfaces loading and error from the on-chain query', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: undefined,
            isLoading: true,
            isError: false,
            refetch: vi.fn(),
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )
        expect(result.current.isLoading).toBe(true)
        expect(result.current.preview).toBeUndefined()

        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: undefined,
            isLoading: false,
            isError: true,
            refetch: vi.fn(),
        })
        const { result: errResult } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )
        expect(errResult.current.isError).toBe(true)
    })

    it.each([
        ['failed', { delegatedAddresses: undefined, isError: true }],
        ['failed to refresh', { delegatedAddresses: [], isError: true }],
        [
            'is paused offline',
            { delegatedAddresses: undefined, isError: false },
        ],
    ])(
        'reports the delegation as unknown when its lookup %s',
        (_name, lookup) => {
            mocks.useOnChainAccountStateQuery.mockReturnValue({
                data: onChainState(0),
                isLoading: false,
                isError: false,
                refetch: vi.fn(),
            })
            mocks.useDelegatedAddressesQuery.mockReturnValue({
                ...lookup,
                isLoading: false,
            })

            const { result } = renderHook(() =>
                useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
            )

            expect(result.current.preview?.delegation).toEqual({
                kind: 'unknown',
            })
        },
    )

    it('leaves an unpriced holding and the total unknown instead of zero', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(1_000_000, [{ assetId: '31', amount: 5 }]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useAssetsQuery.mockReturnValue({
            data: new Map([['31', { assetId: '31', decimals: 0 }]]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        const unpriced = result.current.preview?.assets[1]
        expect(unpriced?.usdPrice).toBeUndefined()
        expect(unpriced?.fiatValue).toBeNull()
        expect(result.current.preview?.totalFiatValue).toBeNull()
    })

    it('keeps the total when the only unpriced asset has a zero balance', () => {
        mocks.useOnChainAccountStateQuery.mockReturnValue({
            data: onChainState(1_000_000, [{ assetId: '31', amount: 0 }]),
            isLoading: false,
            isError: false,
            refetch: vi.fn(),
        })
        mocks.useAssetsQuery.mockReturnValue({
            data: new Map([['31', { assetId: '31', decimals: 0 }]]),
            isPending: false,
        })

        const { result } = renderHook(() =>
            useLedgerAccountPreview('ADDR', MAINNET_SCOPE),
        )

        expect(result.current.preview?.totalFiatValue?.toString()).toBe('2')
    })
})
