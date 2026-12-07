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
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { Decimal } from 'decimal.js'

// Stores register once, at import, and vitest clears mock calls before every
// test, so registrations are kept here rather than on a vi.fn().
const registeredStores = vi.hoisted(
    () =>
        [] as Parameters<
            typeof import('@perawallet/wallet-core-shared').registerStore
        >[0][],
)

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...original,
        registerStore: (entry: (typeof registeredStores)[number]) => {
            registeredStores.push(entry)
        },
    }
})

import { getProvider } from '@perawallet/wallet-extension-provider'
import { migrateSwapsState, useSwapsStore } from '../store'

describe('swaps/store', () => {
    beforeEach(() => {
        useSwapsStore.getState().resetState()
        useSwapsStore.getState().setIsLocalCurrencyInput(false)
    })

    test('store initializes with defaults', () => {
        const { result } = renderHook(() => useSwapsStore())

        expect(result.current.fromAsset).toBeNull()
        expect(result.current.toAsset).toBeNull()
    })

    test('setAccountPair pins the pair to the account it was picked for', () => {
        useSwapsStore.getState().setAccountPair({
            accountId: 'account-2',
            chainId: 'ethereum',
            fromAsset: 'native',
            toAsset: '0xusdc',
        })

        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'ethereum',
            fromAsset: 'native',
            toAsset: '0xusdc',
            accountId: 'account-2',
            pairAccountId: 'account-2',
        })
    })

    test('setAccountPair keeps a receive asset on another network when given one', () => {
        const base = { chainId: 'base', networkId: 'mainnet' } as const
        useSwapsStore.getState().setAccountPair({
            accountId: 'account-2',
            chainId: 'ethereum',
            fromAsset: 'native',
            toAsset: 'native',
            toAssetScope: base,
        })

        expect(useSwapsStore.getState().toAssetScope).toEqual(base)
    })

    test('setSourceChainId unpins the pair from its account', () => {
        const store = useSwapsStore.getState()
        store.setAccountPair({
            accountId: 'account-2',
            chainId: 'ethereum',
            fromAsset: 'native',
        })

        store.setSourceChainId('algorand')

        expect(useSwapsStore.getState().pairAccountId).toBeNull()
    })

    test('setSourceChainId clears the pair and where it was going', () => {
        const store = useSwapsStore.getState()
        store.setFromAsset('1234')
        store.setToAsset('5678')

        store.setSourceChainId('ethereum')

        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'ethereum',
            fromAsset: null,
            toAsset: null,
            toAssetScope: null,
        })
    })

    test('setSourceAsset pays on the new chain and clears where it was going', () => {
        const store = useSwapsStore.getState()
        store.setSlippage('0.5')
        store.setToAsset('5678')

        store.setSourceAsset('ethereum', 'native')

        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: 'ethereum',
            fromAsset: 'native',
            toAsset: null,
            toAssetScope: null,
            slippage: '0.5',
        })
        useSwapsStore.getState().setSlippage(null)
    })

    describe('flipAcrossChains', () => {
        const ALGO_SCOPE = {
            chainId: 'algorand',
            networkId: 'mainnet',
        } as const

        test('moves the swap to the receive chain with the pair reversed', () => {
            useSwapsStore.getState().flipAcrossChains({
                sourceChainId: 'ethereum',
                fromAsset: 'native',
                toAsset: '0',
                toAssetScope: ALGO_SCOPE,
                payAmount: new Decimal('7'),
            })

            expect(useSwapsStore.getState()).toMatchObject({
                sourceChainId: 'ethereum',
                fromAsset: 'native',
                toAsset: '0',
                toAssetScope: ALGO_SCOPE,
                flippedPayAmount: {
                    chainId: 'ethereum',
                    assetId: 'native',
                    amount: new Decimal('7'),
                },
            })
        })

        test('carries nothing without a pay amount', () => {
            useSwapsStore.getState().flipAcrossChains({
                sourceChainId: 'ethereum',
                fromAsset: 'native',
                toAsset: '0',
                toAssetScope: ALGO_SCOPE,
                payAmount: null,
            })

            expect(useSwapsStore.getState().flippedPayAmount).toBeNull()
        })

        test('hands the carried amount over once', () => {
            useSwapsStore.getState().flipAcrossChains({
                sourceChainId: 'ethereum',
                fromAsset: 'native',
                toAsset: '0',
                toAssetScope: ALGO_SCOPE,
                payAmount: new Decimal('7'),
            })

            expect(
                useSwapsStore
                    .getState()
                    .takeFlippedPayAmount('ethereum', 'native'),
            ).toEqual(new Decimal('7'))
            expect(
                useSwapsStore
                    .getState()
                    .takeFlippedPayAmount('ethereum', 'native'),
            ).toBeNull()
        })

        test.each([
            ['another chain', 'base', 'native'],
            ['another asset', 'ethereum', '0xusdc'],
        ] as const)(
            'keeps the carried amount when a form on %s asks for it',
            (_, chainId, assetId) => {
                useSwapsStore.getState().flipAcrossChains({
                    sourceChainId: 'ethereum',
                    fromAsset: 'native',
                    toAsset: '0',
                    toAssetScope: ALGO_SCOPE,
                    payAmount: new Decimal('7'),
                })

                expect(
                    useSwapsStore
                        .getState()
                        .takeFlippedPayAmount(chainId, assetId),
                ).toBeNull()
                expect(
                    useSwapsStore.getState().flippedPayAmount?.amount,
                ).toEqual(new Decimal('7'))
            },
        )

        test('picking a source chain or asset forgets an untaken amount', () => {
            const flip = () =>
                useSwapsStore.getState().flipAcrossChains({
                    sourceChainId: 'ethereum',
                    fromAsset: 'native',
                    toAsset: '0',
                    toAssetScope: ALGO_SCOPE,
                    payAmount: new Decimal('7'),
                })

            flip()
            useSwapsStore.getState().setSourceChainId('algorand')
            expect(useSwapsStore.getState().flippedPayAmount).toBeNull()

            flip()
            useSwapsStore.getState().setSourceAsset('algorand', '0')
            expect(useSwapsStore.getState().flippedPayAmount).toBeNull()
        })

        test('resetState forgets an untaken amount', () => {
            useSwapsStore.getState().flipAcrossChains({
                sourceChainId: 'ethereum',
                fromAsset: 'native',
                toAsset: '0',
                toAssetScope: ALGO_SCOPE,
                payAmount: new Decimal('7'),
            })

            useSwapsStore.getState().resetState()

            expect(useSwapsStore.getState().flippedPayAmount).toBeNull()
        })
    })

    test('resetAssetPair restores the default pair and keeps the account', () => {
        useSwapsStore.getState().setAccountPair({
            accountId: 'account-2',
            chainId: 'ethereum',
            fromAsset: 'native',
            toAsset: '0xusdc',
        })

        useSwapsStore.getState().resetAssetPair()

        expect(useSwapsStore.getState()).toMatchObject({
            sourceChainId: null,
            fromAsset: null,
            toAsset: null,
            pairAccountId: null,
            accountId: 'account-2',
        })
    })

    test('resetState forgets the account', () => {
        useSwapsStore.getState().setAccountId('account-2')

        useSwapsStore.getState().resetState()

        expect(useSwapsStore.getState().accountId).toBeNull()
    })

    test('setAccountId leaves the pair alone', () => {
        useSwapsStore.getState().setSourceAsset('ethereum', 'native')

        useSwapsStore.getState().setAccountId('account-2')

        expect(useSwapsStore.getState()).toMatchObject({
            accountId: 'account-2',
            sourceChainId: 'ethereum',
            fromAsset: 'native',
        })
    })

    test('resetState forgets the chosen source chain', () => {
        useSwapsStore.getState().setSourceChainId('ethereum')

        useSwapsStore.getState().resetState()

        expect(useSwapsStore.getState().sourceChainId).toBeNull()
    })

    test('setFromAsset updates fromAsset state', () => {
        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setFromAsset('1234')
        })

        expect(result.current.fromAsset).toBe('1234')
    })

    test('setToAsset updates toAsset state', () => {
        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setToAsset('5678')
        })

        expect(result.current.toAsset).toBe('5678')
    })

    test('slippage defaults to null', async () => {
        const { useSwapsStore } = await import('../store')

        const { result } = renderHook(() => useSwapsStore())

        expect(result.current.slippage).toBeNull()
    })

    test('setSlippage updates slippage state', async () => {
        const { useSwapsStore } = await import('../store')

        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setSlippage('1.5')
        })

        expect(result.current.slippage).toBe('1.5')

        act(() => {
            result.current.setSlippage(null)
        })

        expect(result.current.slippage).toBeNull()
    })

    test('isLocalCurrencyInput defaults to false', () => {
        const { result } = renderHook(() => useSwapsStore())

        expect(result.current.isLocalCurrencyInput).toBe(false)
    })

    test('setIsLocalCurrencyInput toggles the swap-scoped preference', () => {
        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setIsLocalCurrencyInput(true)
        })

        expect(result.current.isLocalCurrencyInput).toBe(true)

        act(() => {
            result.current.setIsLocalCurrencyInput(false)
        })

        expect(result.current.isLocalCurrencyInput).toBe(false)
    })

    test('resetState preserves isLocalCurrencyInput', () => {
        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setIsLocalCurrencyInput(true)
        })

        act(() => {
            result.current.resetState()
        })

        expect(result.current.isLocalCurrencyInput).toBe(true)
    })

    test('resetState resets assets but preserves slippage', async () => {
        const { useSwapsStore } = await import('../store')

        const { result } = renderHook(() => useSwapsStore())

        act(() => {
            result.current.setFromAsset('1234')
            result.current.setToAsset('5678')
            result.current.setSlippage('2.5')
        })

        act(() => {
            result.current.resetState()
        })

        expect(result.current.fromAsset).toBeNull()
        expect(result.current.toAsset).toBeNull()
        expect(result.current.slippage).toBe('2.5')
    })

    test('registers resetState and clearStorage with the store registry', () => {
        const registration = registeredStores.find(
            r => r.name === 'swaps-store',
        )
        expect(registration).toBeDefined()

        act(() => {
            useSwapsStore.getState().setFromAsset('999')
        })
        act(() => registration!.resetState())
        expect(useSwapsStore.getState().fromAsset).toBeNull()
        expect(() => registration!.clearStorage()).not.toThrow()
    })

    test('rehydrates the settings persisted before the native-asset default moved to the chain adapter', async () => {
        getProvider().keyValueStorage.setItem(
            'swaps-store',
            JSON.stringify({
                state: { slippage: '1.5', isLocalCurrencyInput: true },
                version: 0,
            }),
        )

        await useSwapsStore.persist.rehydrate()

        expect(useSwapsStore.getState()).toMatchObject({
            slippage: '1.5',
            isLocalCurrencyInput: true,
            fromAsset: null,
        })
    })

    test('drops a persisted slippage the router refuses when rehydrating', async () => {
        getProvider().keyValueStorage.setItem(
            'swaps-store',
            JSON.stringify({
                state: { slippage: '0', isLocalCurrencyInput: true },
                version: 0,
            }),
        )

        await useSwapsStore.persist.rehydrate()

        expect(useSwapsStore.getState()).toMatchObject({
            slippage: null,
            isLocalCurrencyInput: true,
        })
    })

    test('setToAsset keeps the scope the asset lives on, and forgets it when none is given', () => {
        const scope = { chainId: 'ethereum', networkId: 'mainnet' } as const

        useSwapsStore.getState().setToAsset('native', scope)
        expect(useSwapsStore.getState()).toMatchObject({
            toAsset: 'native',
            toAssetScope: scope,
        })

        useSwapsStore.getState().setToAsset('31566704')
        expect(useSwapsStore.getState().toAssetScope).toBeNull()
    })

    test('resetState clears the receive scope', () => {
        useSwapsStore.getState().setToAsset('native', {
            chainId: 'ethereum',
            networkId: 'mainnet',
        })

        useSwapsStore.getState().resetState()

        expect(useSwapsStore.getState()).toMatchObject({
            toAssetScope: null,
        })
    })
})

describe('migrateSwapsState', () => {
    test.each(['0', '1.234', '1.'])(
        'drops the slippage "%s" the router would refuse',
        slippage => {
            expect(
                migrateSwapsState({ slippage, isLocalCurrencyInput: false }, 0)
                    .slippage,
            ).toBeNull()
        },
    )

    test('keeps a slippage the router accepts', () => {
        expect(
            migrateSwapsState(
                { slippage: '0.5', isLocalCurrencyInput: false },
                0,
            ).slippage,
        ).toBe('0.5')
    })

    test('keeps the local currency input choice', () => {
        expect(
            migrateSwapsState({ slippage: null, isLocalCurrencyInput: true }, 0)
                .isLocalCurrencyInput,
        ).toBe(true)
    })

    test('copes with no persisted state', () => {
        expect(migrateSwapsState(null, 0)).toEqual({
            slippage: null,
            isLocalCurrencyInput: false,
        })
    })
})
