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

import { useRef } from 'react'
import { renderHook, act, waitFor } from '@test-utils/render'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { useSwapForm } from '../useSwapForm'
import type { Nullable } from '@perawallet/wallet-core-shared'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const mockSetFromAsset = vi.fn()
const mockSetSourceAsset = vi.fn()
const mockSetAccountPair = vi.fn()
const mockSetSelectedAccountId = vi.fn()
let mockPairAccountId: string | null = null
const mockSetToAsset = vi.fn()
const mockFlipAcrossChains = vi.fn()
const mockTakeFlippedPayAmount = vi.fn()
const mockSetSlippage = vi.fn()
const mockResetQuoteMutation = vi.fn()
const mockCreateQuotes = vi.fn()
const mockSetIsLocalCurrencyInput = vi.fn()
const mockResetAssetPair = vi.fn()
const mockInfoToast = vi.fn()
const mockErrorToast = vi.fn()
const mockSuccessToast = vi.fn()

// Captured so a test can run the cleanup React Navigation would run on blur.
let focusEffectCleanup: Nullable<() => void> = null
let mockIsFocused = false
vi.mock('@react-navigation/native', () => ({
    useFocusEffect: (effect: () => () => void) => {
        focusEffectCleanup = effect()
    },
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ isFocused: () => mockIsFocused }),
}))

const mockHaptics = vi.hoisted(() => ({ error: vi.fn(), light: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: mockSuccessToast,
        errorToast: mockErrorToast,
        infoToast: mockInfoToast,
        showToast: vi.fn(),
    }),
}))

const {
    mockRequestBottomSheet,
    mockRegisterTabResume,
    mockClearTabResume,
    mockCompleteTabResume,
} = vi.hoisted(() => ({
    mockRequestBottomSheet: vi.fn(),
    mockRegisterTabResume: vi.fn(),
    mockClearTabResume: vi.fn(),
    mockCompleteTabResume: vi.fn(),
}))

vi.mock('@utils/tabResumeIntent', () => ({
    registerTabResumeIntent: mockRegisterTabResume,
    clearTabResumeIntent: mockClearTabResume,
    completeTabResume: mockCompleteTabResume,
}))

let mockFromAsset = '0'
let mockToAsset = '31566704'
let mockSlippage: Nullable<string> = null
let mockIsQuoteOrdered = false
let mockUnfetchedAssetId: Nullable<string> = null

const mockFunnel = vi.hoisted(() => ({
    amountEntered: vi.fn(),
    quoted: vi.fn(),
    blocked: vi.fn(),
    reviewed: vi.fn(),
    reviewClosed: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-swaps', async () => ({
    swapFunnel: mockFunnel,
    // The real selection rule, by path: the package barrel drags in stores
    // the global shared mock can't satisfy.
    peraFeeInSourceAsset: (
        await vi.importActual<
            typeof import('../../../../../../../../packages/swaps/src/utils/swapFees')
        >('../../../../../../../../packages/swaps/src/utils/swapFees')
    ).peraFeeInSourceAsset,
    pickBestByAmountOut: (
        await vi.importActual<
            typeof import('../../../../../../../../packages/swaps/src/utils/swapQuoteHelpers')
        >('../../../../../../../../packages/swaps/src/utils/swapQuoteHelpers')
    ).pickBestByAmountOut,
    swapQuoteFailureOf: (
        await vi.importActual<
            typeof import('../../../../../../../../packages/swaps/src/utils/routerErrors')
        >('../../../../../../../../packages/swaps/src/utils/routerErrors')
    ).swapQuoteFailureOf,
    isSwapQuoteOrdered: () => mockIsQuoteOrdered,
    useSwaps: () => ({
        fromAsset: mockFromAsset,
        toAsset: mockToAsset,
        slippage: mockSlippage,
        isLocalCurrencyInput: false,
        setFromAsset: mockSetFromAsset,
        setToAsset: mockSetToAsset,
        setSourceAsset: mockSetSourceAsset,
        pairAccountId: mockPairAccountId,
        setAccountPair: mockSetAccountPair,
        flipAcrossChains: mockFlipAcrossChains,
        takeFlippedPayAmount: mockTakeFlippedPayAmount,
        setSlippage: mockSetSlippage,
        setIsLocalCurrencyInput: mockSetIsLocalCurrencyInput,
        resetAssetPair: mockResetAssetPair,
    }),
    useCreateQuotesMutation: () => ({
        mutateAsync: mockCreateQuotes,
        isPending: false,
        isError: false,
        reset: mockResetQuoteMutation,
    }),
    swapAdapterFor: () => ({
        holdingReserve: () => new Decimal(100_000),
    }),
    useSwapFeeReservesQuery: (scopes: unknown[]) => {
        mockUseSwapFeeReservesQuery(scopes)
        return { reserves: scopes.map(() => mockFeeReserve), isPending: false }
    },
    useSwapAccount: () => mockSwapAccount,
    canSwapCrossChain: () => true,
    swapPayoutAddressOn: (...args: unknown[]) => mockPayoutAddressOn(...args),
}))
const mockPayoutAddressOn = vi.fn()
let mockAccounts: unknown[] = []

const accountAt = (address: string, id = 'account-1') => ({
    id,
    chains: { algorand: { address } },
})
let mockSwapAccount = accountAt('TESTADDRESS123')
let mockPayBalance: Nullable<Decimal> = new Decimal('5000000')
let mockIsPayBalanceFetched = true
let mockIsPayBalanceError = false
let mockUnheldAssetId: Nullable<string> = null
let mockSpendableMax: Nullable<Decimal> = new Decimal('5000000')
let mockFeeReserve: Decimal | undefined = new Decimal(100_000)
let mockIsSpendablePending = false
const mockUseSpendableBalanceQuery = vi.fn()
const mockUseSwapFeeReservesQuery = vi.fn()
vi.mock('@perawallet/wallet-core-transactions', () => ({
    useSpendableBalanceQuery: (input: unknown) => {
        mockUseSpendableBalanceQuery(input)
        return {
            data: mockSpendableMax ? { max: mockSpendableMax } : undefined,
            isPending: mockIsSpendablePending,
        }
    },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => mockAccounts,
    addressOn: (account: { chains: { algorand?: { address: string } } }) =>
        account.chains.algorand?.address,
    useSelectedAccountId: () => ({
        setSelectedAccountId: mockSetSelectedAccountId,
    }),
    useAccountAssetBalanceQuery: (_account: unknown, assetId: string) => ({
        data:
            mockPayBalance && assetId !== mockUnheldAssetId
                ? { amount: mockPayBalance }
                : null,
        isFetched: mockIsPayBalanceFetched,
        isError: mockIsPayBalanceError,
    }),
    useAccountBalancesInvalidator: () => ({
        invalidate: vi.fn(),
    }),
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    nativeAssetFor: () => ({ assetId: '0', decimals: 6 }),
    useAssetsQuery: (
        _scope: unknown,
        ids: string[],
        options?: { fetchMissing?: boolean },
    ) => ({
        data: new Map([
            // Picked from the receive list: known only to the entry it filled.
            ...(options?.fetchMissing
                ? ([
                      [
                          '999',
                          {
                              assetId: '999',
                              name: 'Not Held',
                              unitName: 'NOHD',
                              decimals: 3,
                          },
                      ],
                  ] as const)
                : []),
            [
                '0',
                {
                    assetId: '0',
                    name: 'Algorand',
                    unitName: 'ALGO',
                    decimals: 6,
                },
            ],
            [
                '123',
                {
                    assetId: '123',
                    name: 'Test Asset',
                    unitName: 'TEST',
                    decimals: 2,
                },
            ],
            [
                '456',
                {
                    assetId: '456',
                    name: 'Other Asset',
                    unitName: 'OTHR',
                    decimals: 6,
                },
            ],
            [
                '31566704',
                {
                    assetId: '31566704',
                    name: 'USD Coin',
                    unitName: 'USDC',
                    decimals: 6,
                },
            ],
        ]),
        isFetched: !ids.includes(mockUnfetchedAssetId ?? ''),
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
    useNetworkStore: { getState: () => ({ network: 'mainnet' }) },
    chainDisplayNameOf: (chainId: string) =>
        chainId === 'ethereum' ? 'Ethereum' : 'Algorand',
}))

vi.mock('../../../utils/formatSwapLimit', () => ({
    formatSwapLimit: (limit: Decimal) => limit.toString(),
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    logEvent: vi.fn(),
    useDeviceIdLookup: () => () => 'test-device-id',
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

vi.mock('../../SwapAssetSelectionContent', () => ({
    SwapAssetSelectionContent: () => null,
}))

const ETH_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const
type MockReceiveTarget = {
    receiveScope: { chainId: string; networkId: string }
    isCrossChain: boolean
    receivingAddress: Nullable<string>
    shouldEnableReceiveChain: boolean
}
const sameScopeTarget = (): MockReceiveTarget => ({
    receiveScope: SCOPE,
    isCrossChain: false,
    receivingAddress: 'TESTADDRESS123',
    shouldEnableReceiveChain: false,
})
let mockReceiveTarget: MockReceiveTarget
vi.mock('../../../hooks/useSwapReceiveTarget', () => ({
    useSwapReceiveTarget: () => mockReceiveTarget,
}))
let mockSourceChainIds: string[] = ['algorand']
vi.mock('../../../hooks/useSwapSourceChains', () => ({
    useSwapSourceChains: () => mockSourceChainIds,
}))

vi.mock('../../SwapConfigurationContent', () => ({
    SwapConfigurationContent: () => null,
}))

vi.mock('../../SwapProviderContent', () => ({
    SwapProviderContent: () => null,
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const { baseUnitsToDisplayUnits, displayUnitsToBaseUnits } =
        await vi.importActual<
            typeof import('@packages/shared/src/utils/unit-conversion')
        >('@packages/shared/src/utils/unit-conversion')
    return {
        ...(await vi.importActual<
            typeof import('@packages/shared/src/errors/base')
        >('@packages/shared/src/errors/base')),
        ALGO_ASSET_NAME: 'ALGO',
        isAlgoAssetName: (value: string) => value === 'ALGO',
        isDecimalEqual: (a: Nullable<Decimal>, b: Nullable<Decimal>) => {
            if (a === b) return true
            if (a === null || b === null) return false
            return a.equals(b)
        },
        useDebouncedValue: <T,>(
            value: T,
            _delay?: number,
            isEqual?: (a: T, b: T) => boolean,
        ) => {
            const settled = useRef(value)
            if (!isEqual?.(value, settled.current)) settled.current = value
            return settled.current
        },
        isPeraNetworkError: () => false,
        isNotFoundError: () => false,
        isChainRefusedError: () => false,
        isDeviceAttestationRefusedError: () => false,
        baseUnitsToDisplayUnits,
        displayUnitsToBaseUnits,
    }
})

vi.mock('../../SwapConfirmationContent', () => ({
    SwapConfirmationContent: () => null,
}))

const ALGO_USDC_QUOTE = {
    provider: 'tinyman',
    amountOut: new Decimal('7000000'),
    assetIn: { assetId: '0', unitName: 'ALGO', decimals: 6 },
    assetOut: { assetId: '31566704', unitName: 'USDC', decimals: 6 },
}

describe('useSwapForm', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCreateQuotes.mockResolvedValue([])
        mockFromAsset = '0'
        mockToAsset = '31566704'
        mockSlippage = null
        mockIsQuoteOrdered = false
        mockUnfetchedAssetId = null
        mockPairAccountId = null
        mockSourceChainIds = ['algorand']
        mockSwapAccount = accountAt('TESTADDRESS123')
        mockAccounts = []
        mockPayoutAddressOn.mockReset()
        mockPayBalance = new Decimal('5000000')
        mockSpendableMax = new Decimal('5000000')
        mockFeeReserve = new Decimal(100_000)
        mockIsSpendablePending = false
        mockUnheldAssetId = null
        mockIsPayBalanceFetched = true
        mockIsPayBalanceError = false
        focusEffectCleanup = null
        mockIsFocused = false
        mockReceiveTarget = sameScopeTarget()
        mockTakeFlippedPayAmount.mockReturnValue(null)
    })

    it.each([
        ['tinyman', false],
        ['vestige', true],
    ])(
        'shows provider choice based on distinct providers (second is %s)',
        async (provider, canChoose) => {
            const assetIn = { assetId: '0', unitName: 'ALGO', decimals: 6 }
            const assetOut = {
                assetId: '31566704',
                unitName: 'USDC',
                decimals: 6,
            }
            mockCreateQuotes.mockResolvedValue([
                {
                    provider: 'tinyman',
                    amountOut: new Decimal('7000000'),
                    assetIn,
                    assetOut,
                },
                {
                    provider,
                    amountOut: new Decimal('6000000'),
                    assetIn,
                    assetOut,
                },
            ])
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(5))
            })

            expect(result.current.selectedQuote?.provider).toBe('tinyman')
            expect(result.current.canChooseProvider).toBe(canChoose)
        },
    )

    it('quotes a pay asset the wallet does not hold', async () => {
        mockFromAsset = '999'
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        expect(mockCreateQuotes).toHaveBeenCalledWith(
            expect.objectContaining({ sourceAmount: new Decimal('5000') }),
        )
    })

    it("resolves a manually chosen provider to that provider's best offer", async () => {
        const assetIn = { assetId: '0', unitName: 'ALGO', decimals: 6 }
        const assetOut = { assetId: '31566704', unitName: 'USDC', decimals: 6 }
        mockCreateQuotes.mockResolvedValue([
            {
                provider: 'tinyman',
                amountOut: new Decimal('9000000'),
                assetIn,
                assetOut,
            },
            {
                provider: 'vestige-v4',
                amountOut: new Decimal('6000000'),
                assetIn,
                assetOut,
            },
            {
                provider: 'vestige-v4',
                amountOut: new Decimal('8000000'),
                assetIn,
                assetOut,
            },
        ])
        const { result } = renderHook(() => useSwapForm(SCOPE))
        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })
        mockRequestBottomSheet.mockResolvedValueOnce('vestige-v4')

        await act(async () => {
            await result.current.handleOpenProvider()
        })

        expect(result.current.selectedQuote?.provider).toBe('vestige-v4')
        expect(result.current.selectedQuote?.amountOut?.toString()).toBe(
            '8000000',
        )
    })

    describe('while a new receive asset is still loading', () => {
        const TINYMAN = { ...ALGO_USDC_QUOTE, amountOut: new Decimal(9e6) }
        const VESTIGE = {
            ...ALGO_USDC_QUOTE,
            provider: 'vestige-v4',
            amountOut: new Decimal(8e6),
        }

        const switchPairFromAChosenProvider = async () => {
            mockCreateQuotes.mockResolvedValue([TINYMAN, VESTIGE])
            const renders: ReturnType<typeof useSwapForm>[] = []
            const view = renderHook(() => {
                const form = useSwapForm(SCOPE)
                renders.push(form)
                return form
            })
            await act(async () => {
                view.result.current.handlePayAmountChange(new Decimal(5))
            })
            mockRequestBottomSheet.mockResolvedValueOnce('vestige-v4')
            await act(async () => {
                await view.result.current.handleOpenProvider()
            })
            expect(view.result.current.providerSelectionMode).toBe('manual')
            mockRequestBottomSheet.mockClear()
            renders.length = 0

            mockToAsset = '456'
            mockUnfetchedAssetId = '456'
            await act(async () => {
                view.rerender()
            })
            return { ...view, renders }
        }

        it("shows none of the old pair's quote and can't confirm it", async () => {
            const { result, renders } = await switchPairFromAChosenProvider()

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(renders.length).toBeGreaterThan(0)
            expect(
                renders.map(form => [
                    form.selectedQuote,
                    form.receiveAmount,
                    form.canSwap,
                ]),
            ).toEqual(renders.map(() => [null, null, false]))
            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })

        it('starts the new pair on Auto once its quotes land', async () => {
            const { result, rerender } = await switchPairFromAChosenProvider()

            mockUnfetchedAssetId = null
            await act(async () => {
                rerender()
            })

            await waitFor(() => expect(result.current.canSwap).toBe(true))
            expect(result.current.providerSelectionMode).toBe('auto')
            expect(result.current.selectedQuote?.provider).toBe('tinyman')
        })

        it('carries neither amount across a flip', async () => {
            const { result } = await switchPairFromAChosenProvider()

            await act(async () => {
                result.current.handleSwapDirection()
            })

            expect(result.current.payAmount).toBeNull()
            expect(result.current.receiveAmount).toBeNull()
        })
    })

    describe('receiving on another chain', () => {
        beforeEach(() => {
            mockToAsset = '0'
            mockReceiveTarget = {
                ...sameScopeTarget(),
                receiveScope: ETH_SCOPE,
                isCrossChain: true,
                receivingAddress: '0xETH',
            }
        })

        it('notes the network the swap will enable on the account', () => {
            mockReceiveTarget = {
                ...mockReceiveTarget,
                shouldEnableReceiveChain: true,
            }

            const { result } = renderHook(() => useSwapForm(SCOPE))

            expect(result.current.enableNetworkNote).toBe(
                'swap.form.enable_network_note',
            )
        })

        it('disables the flip and says why when the account cannot pay on the receive chain', () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => result.current.handleSwapDirection())

            expect(result.current.flipUnavailableReason).toBe(
                'swap.form.flip_unavailable_body',
            )
            expect(result.current.isChainShown).toBe(true)
            expect(result.current.enableNetworkNote).toBeNull()
            expect(mockInfoToast).toHaveBeenCalledWith(
                'swap.form.flip_unavailable_title',
                'swap.form.flip_unavailable_body',
            )
            expect(mockSetFromAsset).not.toHaveBeenCalled()
            expect(mockFlipAcrossChains).not.toHaveBeenCalled()
            expect(mockHaptics.light).not.toHaveBeenCalled()
        })

        it('carries the quoted receive amount onto the flipped chain', async () => {
            mockSourceChainIds = ['algorand', 'ethereum']
            mockFromAsset = '31566704'
            mockToAsset = '0'
            mockCreateQuotes.mockResolvedValue([
                {
                    provider: 'tinyman',
                    amountOut: new Decimal('7000000'),
                    assetIn: {
                        assetId: '31566704',
                        unitName: 'USDC',
                        decimals: 6,
                    },
                    assetOut: { assetId: '0', unitName: 'ALGO', decimals: 6 },
                },
            ])
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(5))
            })
            act(() => result.current.handleSwapDirection())

            expect(mockFlipAcrossChains).toHaveBeenCalledWith({
                sourceChainId: 'ethereum',
                fromAsset: '0',
                toAsset: '31566704',
                toAssetScope: SCOPE,
                payAmount: new Decimal(7),
            })
        })

        it('flips onto the receive chain when the account can pay there', () => {
            mockSourceChainIds = ['algorand', 'ethereum']
            const { result } = renderHook(() => useSwapForm(SCOPE))

            expect(result.current.flipUnavailableReason).toBeNull()
            act(() => result.current.handleSwapDirection())

            expect(mockFlipAcrossChains).toHaveBeenCalledWith({
                sourceChainId: 'ethereum',
                fromAsset: '0',
                toAsset: '0',
                toAssetScope: SCOPE,
                payAmount: null,
            })
            expect(mockHaptics.light).toHaveBeenCalledTimes(1)
            expect(mockInfoToast).not.toHaveBeenCalled()
            expect(mockSetFromAsset).not.toHaveBeenCalled()
        })

        it('hides the receive asset from the pay picker on its own chain only', async () => {
            mockRequestBottomSheet.mockResolvedValueOnce(undefined)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                await result.current.handleOpenPayAssetSelection()
            })

            const { contents } = mockRequestBottomSheet.mock.calls[0][0]
            expect(contents.props.excludeAsset).toEqual({
                chainId: 'ethereum',
                assetId: '0',
            })
        })

        it('keeps the scope of a receive asset picked on another chain', async () => {
            mockReceiveTarget = sameScopeTarget()
            mockRequestBottomSheet.mockResolvedValueOnce({
                assetId: '0',
                scope: ETH_SCOPE,
                side: 'receive',
            })
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                await result.current.handleOpenReceiveAssetSelection()
            })

            expect(mockSetToAsset).toHaveBeenCalledWith('0', ETH_SCOPE)
        })

        it('reserves no first holding, since the receive asset locks nothing on the pay chain', () => {
            mockToAsset = '31566704'
            mockUnheldAssetId = '31566704'

            renderHook(() => useSwapForm(SCOPE))

            expect(mockUseSpendableBalanceQuery).toHaveBeenLastCalledWith(
                expect.objectContaining({ fee: new Decimal(100_000) }),
            )
        })
    })

    it('takes the pay amount a cross-chain flip carried to this chain and asset', () => {
        mockTakeFlippedPayAmount.mockReturnValue(new Decimal(7))

        const { result } = renderHook(() => useSwapForm(SCOPE))

        expect(result.current.payAmount).toEqual(new Decimal(7))
    })

    it('requests a quote for the pay amount a cross-chain flip carried', async () => {
        mockTakeFlippedPayAmount.mockReturnValue(new Decimal(7))

        renderHook(() => useSwapForm(SCOPE))

        await waitFor(() => expect(mockCreateQuotes).toHaveBeenCalled())
        expect(mockCreateQuotes.mock.calls[0][0].sourceAmount).toEqual(
            new Decimal('7000000'),
        )
    })

    it('asks for the carried pay amount on its own chain and pay asset', () => {
        renderHook(() => useSwapForm(SCOPE))

        expect(mockTakeFlippedPayAmount).toHaveBeenCalledWith('algorand', '0')
    })

    it('leaves the direction swap on for a pair on one chain', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        expect(result.current.flipUnavailableReason).toBeNull()
        expect(result.current.isChainShown).toBe(false)
        expect(result.current.enableNetworkNote).toBeNull()
    })

    it('names the chains once the account can pay from more than one', () => {
        mockSourceChainIds = ['algorand', 'ethereum']

        const { result } = renderHook(() => useSwapForm(SCOPE))

        expect(result.current.isChainShown).toBe(true)
        expect(result.current.enableNetworkNote).toBeNull()
    })

    it('moves the swap to the chain of a pay asset picked there', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: 'native',
            scope: ETH_SCOPE,
            side: 'pay',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetSourceAsset).toHaveBeenCalledWith('ethereum', 'native')
        expect(mockSetFromAsset).not.toHaveBeenCalled()
    })

    it('moves the swap to the chain of a pay asset chosen from Swap To', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: 'native',
            scope: ETH_SCOPE,
            side: 'pay',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenReceiveAssetSelection()
        })

        expect(mockSetSourceAsset).toHaveBeenCalledWith('ethereum', 'native')
        expect(mockSetToAsset).not.toHaveBeenCalled()
    })

    it('keeps the source chain for a pay asset picked on it', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '31566704',
            scope: SCOPE,
            side: 'pay',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetFromAsset).toHaveBeenCalledWith('31566704')
        expect(mockSetSourceAsset).not.toHaveBeenCalled()
    })

    it('initializes with null amounts and canSwap false', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        expect(result.current.payAmount).toBeNull()
        expect(result.current.receiveAmount).toBeNull()
        expect(result.current.selectedQuote).toBeNull()
        expect(result.current.canSwap).toBe(false)
    })

    it('returns asset IDs from swap store', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        expect(result.current.payAssetId).toBe('0')
        expect(result.current.receiveAssetId).toBe('31566704')
    })

    it('handlePayAmountChange updates payAmount', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        expect(result.current.payAmount).toEqual(new Decimal(5))
    })

    it('plays the light haptic when the assets are flipped', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleSwapDirection()
        })

        expect(mockHaptics.light).toHaveBeenCalledTimes(1)
    })

    it('clears both amounts when a pair is flipped before any quote', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(10))
        })
        act(() => {
            result.current.handleSwapDirection()
        })

        expect(result.current.payAmount).toBeNull()
        expect(result.current.receiveAmount).toBeNull()
    })

    it('handleSwapDirection swaps assets and amounts', () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(10))
        })

        act(() => {
            result.current.handleSwapDirection()
        })

        expect(mockSetFromAsset).toHaveBeenCalledWith('31566704')
        expect(mockSetToAsset).toHaveBeenCalledWith('0')
        expect(mockResetQuoteMutation).toHaveBeenCalled()
    })

    // The typed amount is denominated in the pay asset, so it cannot survive
    // the pay asset changing: quoting the old number against the new asset
    // produces a wrong quote.
    it('handleOpenPayAssetSelection resets both amounts and the quote when a new asset is picked', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '123',
            scope: SCOPE,
            side: 'pay',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetFromAsset).toHaveBeenCalledWith('123')
        expect(result.current.payAmount).toBeNull()
        expect(result.current.receiveAmount).toBeNull()
        expect(result.current.selectedQuote).toBeNull()
        expect(mockResetQuoteMutation).toHaveBeenCalled()
    })

    it('pays from the account picked with the asset, pinning the pair to it and leaving the selected account', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '123',
            scope: SCOPE,
            side: 'pay',
            accountId: 'account-2',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetAccountPair).toHaveBeenCalledWith({
            accountId: 'account-2',
            chainId: SCOPE.chainId,
            fromAsset: '123',
            toAsset: '31566704',
            toAssetScope: null,
        })
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        expect(mockSetFromAsset).not.toHaveBeenCalled()
    })

    it("drops the receive side when another account's pick moves the swap to another network", async () => {
        const ethereum = { chainId: 'ethereum', networkId: 'mainnet' } as const
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: 'native',
            scope: ethereum,
            side: 'pay',
            accountId: 'account-2',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetAccountPair).toHaveBeenCalledWith({
            accountId: 'account-2',
            chainId: 'ethereum',
            fromAsset: 'native',
        })
    })

    describe("another account's pick while receiving on another chain", () => {
        const second = accountAt('SECOND', 'account-2')

        beforeEach(() => {
            mockAccounts = [mockSwapAccount, second]
            mockReceiveTarget = {
                ...sameScopeTarget(),
                receiveScope: ETH_SCOPE,
                isCrossChain: true,
                receivingAddress: '0xETH',
            }
            mockRequestBottomSheet.mockResolvedValueOnce({
                assetId: '123',
                scope: SCOPE,
                side: 'pay',
                accountId: second.id,
            })
        })

        it('keeps the receive side when the picked account can be paid out there', async () => {
            mockPayoutAddressOn.mockReturnValue('0xSECOND')
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                await result.current.handleOpenPayAssetSelection()
            })

            expect(mockPayoutAddressOn).toHaveBeenCalledWith(
                second,
                mockAccounts,
                'ethereum',
            )
            expect(mockSetAccountPair).toHaveBeenCalledWith({
                accountId: second.id,
                chainId: SCOPE.chainId,
                fromAsset: '123',
                toAsset: '31566704',
                toAssetScope: ETH_SCOPE,
            })
        })

        it("drops the receive side when the picked account can't be paid out there", async () => {
            mockPayoutAddressOn.mockReturnValue(undefined)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                await result.current.handleOpenPayAssetSelection()
            })

            expect(mockSetAccountPair).toHaveBeenCalledWith({
                accountId: second.id,
                chainId: SCOPE.chainId,
                fromAsset: '123',
            })
        })
    })

    it('keeps the swap account when the asset was picked on it', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '123',
            scope: SCOPE,
            side: 'pay',
            accountId: 'account-1',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetFromAsset).toHaveBeenCalledWith('123')
        expect(mockSetAccountPair).not.toHaveBeenCalled()
    })

    it('handleOpenPayAssetSelection no-ops when picker is dismissed', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(undefined)
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockSetFromAsset).not.toHaveBeenCalled()
    })

    it('handleOpenPayAssetSelection does not re-quote the stale amount against the new asset', async () => {
        mockCreateQuotes.mockResolvedValue([])
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '123',
            scope: SCOPE,
            side: 'pay',
        })

        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        expect(mockCreateQuotes).toHaveBeenCalledTimes(1)

        mockFromAsset = '123'
        await act(async () => {
            await result.current.handleOpenPayAssetSelection()
        })

        expect(mockCreateQuotes).toHaveBeenCalledTimes(1)
    })

    // Pair-history and top-pair taps write the pair straight into the store,
    // so the reset has to react to the store change, not just the sheet flow.
    it('clears the amounts when the pay asset changes outside the form', () => {
        const { result, rerender } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(5))
        })
        expect(result.current.payAmount).toEqual(new Decimal(5))

        mockFromAsset = '123'
        rerender()

        expect(result.current.payAmount).toBeNull()
        expect(result.current.receiveAmount).toBeNull()
    })

    it('restores a resumed amount only once the store holds its pay asset', () => {
        // In a fresh tab the route's pay asset lands after mount, and that
        // change resets the amounts, so applying earlier would be wiped.
        const { result, rerender } = renderHook(() =>
            useSwapForm(SCOPE, {
                chainId: SCOPE.chainId,
                assetId: '123',
                amount: new Decimal('2.5'),
            }),
        )
        expect(result.current.payAmount).toBeNull()

        mockFromAsset = '123'
        rerender()

        expect(result.current.payAmount).toEqual(new Decimal('2.5'))
    })

    it('applies a resumed amount once, not again on a later return to its asset', () => {
        mockFromAsset = '123'
        const { result, rerender } = renderHook(() =>
            useSwapForm(SCOPE, {
                chainId: SCOPE.chainId,
                assetId: '123',
                amount: new Decimal('2.5'),
            }),
        )
        expect(result.current.payAmount).toEqual(new Decimal('2.5'))

        mockFromAsset = '0'
        rerender()
        mockFromAsset = '123'
        rerender()

        expect(result.current.payAmount).toBeNull()
    })

    it('leaves a resumed amount for another chain unapplied, even on a matching asset id', () => {
        mockFromAsset = '123'
        const { result } = renderHook(() =>
            useSwapForm(SCOPE, {
                chainId: 'ethereum',
                assetId: '123',
                amount: new Decimal('2.5'),
            }),
        )

        expect(result.current.payAmount).toBeNull()
    })

    describe('resumed from the extension popup', () => {
        beforeEach(() => {
            mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
            mockRequestBottomSheet.mockResolvedValue({ kind: 'cancelled' })
        })

        it('reopens the confirmation once, on a fresh quote', async () => {
            const { result } = renderHook(() =>
                useSwapForm(SCOPE, {
                    chainId: SCOPE.chainId,
                    assetId: '0',
                    amount: new Decimal(5),
                }),
            )
            await act(async () => {})

            expect(result.current.selectedQuote).not.toBeNull()
            expect(mockRequestBottomSheet).toHaveBeenCalledOnce()
        })

        it('waits for the pay balance before reopening the confirmation', async () => {
            mockIsPayBalanceFetched = false
            renderHook(() =>
                useSwapForm(SCOPE, {
                    chainId: SCOPE.chainId,
                    assetId: '0',
                    amount: new Decimal(5),
                }),
            )
            await act(async () => {})

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })

        it('leaves the confirmation closed once the user edits the amount', async () => {
            const { result } = renderHook(() =>
                useSwapForm(SCOPE, {
                    chainId: SCOPE.chainId,
                    assetId: '0',
                    amount: new Decimal(5),
                }),
            )
            act(() => {
                result.current.handlePayAmountChange(new Decimal(3))
            })
            await act(async () => {})

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })
    })

    it('plays no error haptic when a flip carries an amount past the new pay asset holding', async () => {
        mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
        mockPayBalance = new Decimal(100)
        const { result, rerender } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })
        mockPayBalance = new Decimal(3)
        act(() => {
            result.current.handleSwapDirection()
        })
        mockFromAsset = '31566704'
        mockToAsset = '0'
        rerender()

        expect(result.current.hasInsufficientBalance).toBe(true)
        expect(mockHaptics.light).toHaveBeenCalledTimes(1)
        expect(mockHaptics.error).not.toHaveBeenCalled()
    })

    it('handleSwapDirection carries the amounts across the pair change', async () => {
        mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
        const { result, rerender } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })
        expect(result.current.receiveAmount).toEqual(new Decimal(7))

        act(() => {
            result.current.handleSwapDirection()
        })
        mockFromAsset = '31566704'
        mockToAsset = '0'
        rerender()

        // receiveAmount is quote-derived and repopulates asynchronously; the
        // carried pay amount is what the pair-change reset must not clobber.
        expect(result.current.payAmount).toEqual(new Decimal(7))
    })

    it('handleOpenReceiveAssetSelection triggers quote re-fetch when pay amount exists', async () => {
        mockCreateQuotes.mockResolvedValue([])
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '456',
            scope: SCOPE,
            side: 'receive',
        })

        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        expect(mockCreateQuotes).toHaveBeenCalledTimes(1)

        mockToAsset = '456'
        await act(async () => {
            await result.current.handleOpenReceiveAssetSelection()
        })

        expect(mockCreateQuotes).toHaveBeenCalledTimes(2)
    })

    it('handleOpenReceiveAssetSelection clears receive amount and quote when an asset is picked', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: '456',
            scope: SCOPE,
            side: 'receive',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenReceiveAssetSelection()
        })

        expect(mockSetToAsset).toHaveBeenCalledWith('456', SCOPE)
        expect(result.current.receiveAmount).toBeNull()
        expect(result.current.selectedQuote).toBeNull()
        expect(mockResetQuoteMutation).toHaveBeenCalled()
    })

    it('keeps the quote when the current receive asset is picked again', async () => {
        mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
        mockRequestBottomSheet.mockResolvedValueOnce({
            assetId: mockToAsset,
            scope: SCOPE,
            side: 'receive',
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))
        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        await act(async () => {
            await result.current.handleOpenReceiveAssetSelection()
        })

        expect(result.current.receiveAmount).toEqual(new Decimal(7))
        expect(result.current.isQuoteFetching).toBe(false)
        expect(mockSetToAsset).not.toHaveBeenCalled()
        expect(mockCreateQuotes).toHaveBeenCalledTimes(1)
    })

    it('keeps a failed quote and its retry when the amount is edited to an equal one', async () => {
        mockCreateQuotes.mockRejectedValueOnce(new Error('down'))
        mockCreateQuotes.mockImplementation(() => new Promise(() => {}))
        const { result } = renderHook(() => useSwapForm(SCOPE))
        await act(async () => {
            result.current.handlePayAmountChange(new Decimal('10'))
        })
        const failure = result.current.quoteFailure
        expect(failure).not.toBeNull()

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal('10.'))
        })

        expect(result.current.quoteFailure).toEqual(failure)
        expect(result.current.isQuoteFetching).toBe(false)
        expect(mockCreateQuotes).toHaveBeenCalledTimes(1)
    })

    it('handleOpenReceiveAssetSelection no-ops when picker is dismissed', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(undefined)
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenReceiveAssetSelection()
        })

        expect(mockSetToAsset).not.toHaveBeenCalled()
    })

    it('fills MAX with everything spendable after the chain fee reserve', () => {
        mockSpendableMax = new Decimal('4900000')
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleMaxPress()
        })

        expect(mockUseSpendableBalanceQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                fee: new Decimal(100_000),
                scope: SCOPE,
            }),
        )
        expect(result.current.payAmount).toEqual(new Decimal('4.9'))
    })

    it('fills a picked percentage of the spendable amount, rounded down to base units', async () => {
        mockSpendableMax = new Decimal('4900001')
        mockRequestBottomSheet.mockResolvedValueOnce({
            slippageTolerance: null,
            balancePercentage: 50,
            useLocalCurrency: false,
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(result.current.payAmount).toEqual(new Decimal('2.45'))
    })

    it('tells the user instead of filling 0 when the fee reserve takes the whole balance', () => {
        mockSpendableMax = new Decimal(0)
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleMaxPress()
        })

        expect(result.current.payAmount).toBeNull()
        expect(mockInfoToast).toHaveBeenCalled()
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('holds the native MAX until its fee reserve is priced', () => {
        mockFeeReserve = undefined

        renderHook(() => useSwapForm(SCOPE))

        expect(mockUseSpendableBalanceQuery).toHaveBeenLastCalledWith(undefined)
    })

    it("prices a token's MAX on its whole balance without reading the native fee reserve", () => {
        mockFromAsset = '123'

        renderHook(() => useSwapForm(SCOPE))

        expect(mockUseSwapFeeReservesQuery).toHaveBeenLastCalledWith([])
        expect(mockUseSpendableBalanceQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({
                asset: { chainId: 'algorand', assetId: '123' },
                fee: new Decimal(0),
            }),
        )
    })

    it('reserves the first holding of a receive asset the account does not hold', () => {
        mockUnheldAssetId = '31566704'

        renderHook(() => useSwapForm(SCOPE))

        expect(mockUseSpendableBalanceQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ fee: new Decimal(200_000) }),
        )
    })

    describe('a Pera fee charged in the pay asset', () => {
        const SOURCE_ASSET = { chainId: 'algorand', assetId: '0' }
        const quoteFor = (
            { sourceAmount }: { sourceAmount: Decimal },
            feeAsset = SOURCE_ASSET,
        ) => ({
            provider: 'tinyman',
            amountOut: new Decimal('7000000'),
            assetIn: { assetId: '0', unitName: 'ALGO', decimals: 6 },
            assetOut: { assetId: '31566704', unitName: 'USDC', decimals: 6 },
            request: { sourceAsset: SOURCE_ASSET, sourceAmount },
            fees: [
                {
                    kind: 'pera',
                    asset: feeAsset,
                    amount: sourceAmount.mul('0.003').floor(),
                },
            ],
        })

        beforeEach(() => {
            mockSpendableMax = new Decimal('1000000')
            mockCreateQuotes.mockImplementation(
                async (request: { sourceAmount: Decimal }) => [
                    quoteFor(request),
                ],
            )
        })

        afterEach(() => {
            mockCreateQuotes.mockResolvedValue([])
        })

        it('takes the fee off MAX once and re-quotes the smaller amount', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handleMaxPress()
            })

            expect(result.current.payAmount).toEqual(new Decimal('0.997'))
            expect(mockCreateQuotes).toHaveBeenCalledTimes(2)
            expect(mockCreateQuotes.mock.calls[1][0].sourceAmount).toEqual(
                new Decimal('997000'),
            )
        })

        it('leaves a percentage with room for the fee alone', async () => {
            mockRequestBottomSheet.mockResolvedValueOnce({
                slippageTolerance: null,
                balancePercentage: 50,
                useLocalCurrency: false,
            })
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                await result.current.handleOpenConfig()
            })

            expect(result.current.payAmount).toEqual(new Decimal('0.5'))
            expect(mockCreateQuotes).toHaveBeenCalledOnce()
        })

        it('leaves a typed amount as typed', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(1))
            })

            expect(result.current.payAmount).toEqual(new Decimal(1))
        })

        it('ignores a fee charged in another asset', async () => {
            mockCreateQuotes.mockImplementation(
                async (request: { sourceAmount: Decimal }) => [
                    quoteFor(request, {
                        chainId: 'algorand',
                        assetId: '31566704',
                    }),
                ],
            )
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handleMaxPress()
            })

            expect(result.current.payAmount).toEqual(new Decimal(1))
        })

        it('clears the amount and says why when the fee takes all of it', async () => {
            mockCreateQuotes.mockImplementation(
                async (request: { sourceAmount: Decimal }) => [
                    {
                        ...quoteFor(request),
                        fees: [
                            {
                                kind: 'pera',
                                asset: SOURCE_ASSET,
                                amount: request.sourceAmount,
                            },
                        ],
                    },
                ],
            )
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handleMaxPress()
            })

            expect(result.current.payAmount).toBeNull()
            expect(mockInfoToast).toHaveBeenCalled()
        })
    })

    describe('a MAX fill once the user confirms', () => {
        beforeEach(() => {
            mockCreateQuotes.mockImplementation(
                async (request: { sourceAmount: Decimal }) => [
                    {
                        ...ALGO_USDC_QUOTE,
                        request: {
                            sourceAsset: { chainId: 'algorand', assetId: '0' },
                            sourceAmount: request.sourceAmount,
                        },
                        fees: [],
                    },
                ],
            )
        })

        afterEach(() => {
            mockCreateQuotes.mockResolvedValue([])
        })

        const fillMaxAndConfirm = async (
            sheet: Promise<unknown>,
        ): Promise<{
            result: { current: ReturnType<typeof useSwapForm> }
            rerender: () => void
            confirming: Promise<void>
        }> => {
            mockRequestBottomSheet.mockReturnValueOnce(sheet)
            const { result, rerender } = renderHook(() => useSwapForm(SCOPE))
            await act(async () => {
                result.current.handleMaxPress()
            })
            let confirming: Promise<void> = Promise.resolve()
            await act(async () => {
                // Typed void, but async: the sheet's promise is still open here.
                confirming = Promise.resolve(result.current.handleOpenConfirm())
            })
            return { result, rerender, confirming }
        }

        it('keeps the amount while the swap it sends takes the spendable balance', async () => {
            let closeSheet: (result: unknown) => void = () => {}
            const { result, rerender, confirming } = await fillMaxAndConfirm(
                new Promise(resolve => {
                    closeSheet = resolve
                }),
            )

            mockSpendableMax = new Decimal(0)
            rerender()

            expect(result.current.payAmount).toEqual(new Decimal(5))
            expect(mockInfoToast).not.toHaveBeenCalled()

            await act(async () => {
                closeSheet({ kind: 'confirm', isPaidOutLater: false })
                await confirming
            })

            expect(mockSuccessToast).toHaveBeenCalled()
            expect(mockInfoToast).not.toHaveBeenCalled()
        })

        it('keeps the amount after a failed swap whose reserve is still in flight', async () => {
            const { result, rerender, confirming } = await fillMaxAndConfirm(
                Promise.resolve({ kind: 'error', message: 'reverted' }),
            )
            await act(async () => {
                await confirming
            })

            mockSpendableMax = new Decimal(0)
            rerender()

            expect(result.current.payAmount).toEqual(new Decimal(5))
            expect(mockInfoToast).not.toHaveBeenCalled()
        })

        it('follows the balance again once the confirmation closes unsent', async () => {
            const { result, rerender, confirming } = await fillMaxAndConfirm(
                Promise.resolve({ kind: 'cancelled' }),
            )
            await act(async () => {
                await confirming
            })

            mockSpendableMax = new Decimal(0)
            rerender()

            expect(result.current.payAmount).toBeNull()
            expect(mockInfoToast).toHaveBeenCalled()
        })
    })

    it('clears the amounts and the asset pair when the swap account changes', async () => {
        const { result, rerender } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handleMaxPress()
        })
        expect(result.current.payAmount).not.toBeNull()

        mockSwapAccount = accountAt('OTHERADDRESS456')
        rerender()

        expect(result.current.payAmount).toBeNull()
        expect(result.current.receiveAmount).toBeNull()
        expect(mockResetAssetPair).toHaveBeenCalledTimes(1)
    })

    it('keeps the pair, not the amounts, when switching to the account it was picked for', async () => {
        const { result, rerender } = renderHook(() => useSwapForm(SCOPE))
        act(() => {
            result.current.handlePayAmountChange(new Decimal(5))
        })

        mockPairAccountId = 'account-2'
        mockSwapAccount = accountAt('OTHERADDRESS456', 'account-2')
        rerender()

        expect(result.current.payAmount).toBeNull()
        expect(mockResetAssetPair).not.toHaveBeenCalled()
    })

    it('clears the form when the screen loses focus', async () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handlePayAmountChange(new Decimal(5))
        })
        expect(result.current.payAmount).toEqual(new Decimal(5))

        act(() => {
            focusEffectCleanup?.()
        })

        expect(result.current.payAmount).toBeNull()
        expect(mockResetAssetPair).toHaveBeenCalled()
    })

    it('keeps the pair when the form unmounts while its screen stays focused', () => {
        mockIsFocused = true
        renderHook(() => useSwapForm(SCOPE))

        act(() => {
            focusEffectCleanup?.()
        })

        expect(mockResetAssetPair).not.toHaveBeenCalled()
    })

    it('tells the user why MAX produced nothing when the account holds no pay asset', async () => {
        mockPayBalance = null
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleMaxPress()
        })

        expect(result.current.payAmount).toBeNull()
        expect(mockInfoToast).toHaveBeenCalled()
    })

    it('surfaces an error toast when the spendable amount is not known yet', () => {
        mockSpendableMax = null
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleMaxPress()
        })

        expect(result.current.payAmount).toBeNull()
        expect(mockErrorToast).toHaveBeenCalled()
    })

    it('refuses MAX while the spendable amount still answers the previous pay asset', () => {
        mockIsSpendablePending = true
        const { result } = renderHook(() => useSwapForm(SCOPE))

        act(() => {
            result.current.handleMaxPress()
        })

        expect(result.current.payAmount).toBeNull()
        expect(mockErrorToast).toHaveBeenCalled()
    })

    it('handleOpenConfig applies slippage when the config sheet returns a result', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            slippageTolerance: '1.5',
            balancePercentage: null,
            useLocalCurrency: false,
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(mockSetSlippage).toHaveBeenCalledWith('1.5')
    })

    it('handleOpenConfig clears slippage when slippageTolerance is null', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            slippageTolerance: null,
            balancePercentage: null,
            useLocalCurrency: false,
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(mockSetSlippage).toHaveBeenCalledWith(null)
    })

    it('handleOpenConfig enables the swap-scoped local currency input when the toggle is on', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            slippageTolerance: null,
            balancePercentage: null,
            useLocalCurrency: true,
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(mockSetIsLocalCurrencyInput).toHaveBeenCalledWith(true)
    })

    it('handleOpenConfig disables the swap-scoped local currency input when the toggle is off', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce({
            slippageTolerance: null,
            balancePercentage: null,
            useLocalCurrency: false,
        })
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(mockSetIsLocalCurrencyInput).toHaveBeenCalledWith(false)
    })

    it('handleOpenConfig no-ops when the config sheet is dismissed', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(undefined)
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfig()
        })

        expect(mockSetSlippage).not.toHaveBeenCalled()
        expect(mockSetIsLocalCurrencyInput).not.toHaveBeenCalled()
    })

    it('sends the stored slippage to the router as a percent', async () => {
        mockSlippage = '1'
        mockCreateQuotes.mockResolvedValueOnce([])

        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(2))
        })

        expect(mockCreateQuotes).toHaveBeenCalledWith(
            expect.objectContaining({ slippage: '1' }),
        )
    })

    it('leaves slippage to the router when none is set', async () => {
        mockSlippage = null
        mockCreateQuotes.mockResolvedValueOnce([])

        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            result.current.handlePayAmountChange(new Decimal(2))
        })

        expect(mockCreateQuotes).toHaveBeenCalledWith(
            expect.objectContaining({ slippage: null }),
        )
    })

    it('handleOpenConfirm is a no-op when there is no selected quote', async () => {
        const { result } = renderHook(() => useSwapForm(SCOPE))

        await act(async () => {
            await result.current.handleOpenConfirm()
        })

        expect(mockRequestBottomSheet).not.toHaveBeenCalled()
    })

    describe('handleOpenConfirm error toast', () => {
        const selectAQuote = async (amount = new Decimal(5)) => {
            mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await act(async () => {
                result.current.handlePayAmountChange(amount)
            })
            return result
        }

        // F1: submission-phase failures resolve a title (e.g. the honest
        // unknown-outcome headline) that must win over the hardcoded
        // "Swap Failed" default.
        it('uses the resolved title when the confirmation result carries one', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'error',
                message: 'body text',
                title: 'resolved.title',
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockErrorToast).toHaveBeenCalledWith(
                'resolved.title',
                'body text',
            )
        })

        it.each([
            ['clears the amounts when part of the swap was sent', true, null],
            [
                'keeps the amount for any other failure',
                undefined,
                new Decimal(5),
            ],
        ])('%s', async (_, isPartlySent, expected) => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'error',
                message: 'body text',
                title: 'resolved.title',
                isPartlySent,
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockErrorToast).toHaveBeenCalledOnce()
            expect(result.current.payAmount).toEqual(expected)
        })

        it('re-quotes without opening the sheet when the selected quote was already ordered', async () => {
            const result = await selectAQuote()
            mockIsQuoteOrdered = true
            mockCreateQuotes.mockClear()

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
            expect(mockInfoToast).toHaveBeenCalledWith(
                'swap.quote.refreshed_title',
                'swap.quote.refreshed_body',
            )
            await waitFor(() => expect(mockCreateQuotes).toHaveBeenCalled())
        })

        it.each([
            [
                'keeps the confirmed provider after an approval',
                { isApprovalSent: true },
                'swap.quote.refreshed_after_approval_body',
                'tinyman',
            ],
            [
                'leaves Auto on when nothing was sent',
                {},
                'swap.quote.refreshed_body',
                'vestige-v4',
            ],
            [
                'says the fees went up',
                { hasHigherFee: true },
                'swap.quote.refreshed_higher_fee_body',
                'vestige-v4',
            ],
            [
                'says the fees went up after an approval',
                { isApprovalSent: true, hasHigherFee: true },
                'swap.quote.refreshed_higher_fee_after_approval_body',
                'tinyman',
            ],
        ])(
            'asks to confirm a stale quote again and %s',
            async (_, flags, body, provider) => {
                const result = await selectAQuote()
                mockRequestBottomSheet.mockResolvedValueOnce({
                    kind: 'stale-quote',
                    ...flags,
                })
                mockCreateQuotes.mockResolvedValue([
                    ALGO_USDC_QUOTE,
                    {
                        ...ALGO_USDC_QUOTE,
                        provider: 'vestige-v4',
                        amountOut: new Decimal('8000000'),
                    },
                ])

                await act(async () => {
                    await result.current.handleOpenConfirm()
                })

                expect(mockInfoToast).toHaveBeenCalledExactlyOnceWith(
                    'swap.quote.refreshed_title',
                    body,
                )
                await waitFor(() =>
                    expect(result.current.canChooseProvider).toBe(true),
                )
                expect(result.current.selectedQuote?.provider).toBe(provider)
            },
        )

        it('opens one sheet when Swap is tapped twice in the same tick', async () => {
            const result = await selectAQuote()
            let closeSheet: (value: unknown) => void = () => undefined
            mockRequestBottomSheet.mockImplementationOnce(
                () =>
                    new Promise(resolve => {
                        closeSheet = resolve
                    }),
            )

            let confirming: Promise<void> = Promise.resolve()
            await act(async () => {
                confirming = Promise.all([
                    result.current.handleOpenConfirm(),
                    result.current.handleOpenConfirm(),
                ]).then(() => undefined)
                closeSheet({ kind: 'cancelled' })
                await confirming
            })

            expect(mockRequestBottomSheet).toHaveBeenCalledOnce()
        })

        it('says a cross-chain swap is on its way rather than complete', async () => {
            mockCreateQuotes.mockResolvedValue([
                {
                    provider: 'xo',
                    routeKind: 'cross-chain',
                    amountOut: new Decimal('7000000'),
                    assetIn: { assetId: '0', unitName: 'ALGO', decimals: 6 },
                    assetOut: { assetId: '0', unitName: 'ETH', decimals: 18 },
                },
            ])
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(5))
            })
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'confirm',
                isPaidOutLater: true,
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockSuccessToast).toHaveBeenCalledWith(
                'swap.tracking.started',
                'swap.tracking.in_progress',
            )
        })

        it('says a same-chain deposit is on its way rather than complete', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'confirm',
                isPaidOutLater: true,
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockSuccessToast).toHaveBeenCalledWith(
                'swap.tracking.same_chain_started',
                'swap.tracking.in_progress',
            )
        })

        it('says a swap not seen to land is submitted rather than complete', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'confirm',
                isPaidOutLater: false,
                isUnconfirmed: true,
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockInfoToast).toHaveBeenCalledWith(
                'send_funds.success.pending_title',
                expect.stringContaining('send_funds.success.pending_subtitle'),
            )
            expect(mockSuccessToast).not.toHaveBeenCalled()
        })

        it('registers the swap to resume in a tab only while the confirm sheet is open', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockImplementationOnce(async () => {
                expect(mockRegisterTabResume).toHaveBeenCalledWith({
                    flow: 'swap',
                    chainId: 'algorand',
                    accountAddress: 'TESTADDRESS123',
                    assetInId: '0',
                    assetOutId: '31566704',
                    payAmount: '5',
                })
                expect(mockClearTabResume).not.toHaveBeenCalled()
                return { kind: 'cancelled' }
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockClearTabResume).toHaveBeenCalledOnce()
        })

        it('hands the tab the pay amount in plain notation, never exponent form', async () => {
            const result = await selectAQuote(new Decimal('0.0000001'))
            mockRequestBottomSheet.mockResolvedValueOnce({ kind: 'cancelled' })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockRegisterTabResume).toHaveBeenCalledWith(
                expect.objectContaining({ payAmount: '0.0000001' }),
            )
        })

        it('registers a cross-chain resume with where the output lands and its address', async () => {
            mockReceiveTarget = {
                ...sameScopeTarget(),
                receiveScope: ETH_SCOPE,
                isCrossChain: true,
                receivingAddress: '0xRECEIVER',
            }
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({ kind: 'cancelled' })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockRegisterTabResume).toHaveBeenCalledWith(
                expect.objectContaining({
                    flow: 'swap',
                    chainId: SCOPE.chainId,
                    receive: {
                        scope: ETH_SCOPE,
                        accountAddress: '0xRECEIVER',
                    },
                }),
            )
        })

        it('registers no receive target for a same-chain pair', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({ kind: 'cancelled' })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockRegisterTabResume).toHaveBeenCalledOnce()
            expect(mockRegisterTabResume.mock.calls[0][0]).not.toHaveProperty(
                'receive',
            )
        })

        it('hands a successful swap back to the popup with its toast copy', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({ kind: 'success' })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockCompleteTabResume).toHaveBeenCalledWith({
                title: 'swap.execution.success_title',
                body: 'swap.execution.success_body',
            })
        })

        it('does not hand back a swap that failed', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'error',
                message: 'body text',
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockCompleteTabResume).not.toHaveBeenCalled()
        })

        it('falls back to the default title when the confirmation result carries none', async () => {
            const result = await selectAQuote()
            mockRequestBottomSheet.mockResolvedValueOnce({
                kind: 'error',
                message: 'body text',
            })

            await act(async () => {
                await result.current.handleOpenConfirm()
            })

            expect(mockErrorToast).toHaveBeenCalledWith(
                'swap.execution.error_title',
                'body text',
            )
        })
    })

    describe('what the funnel is told', () => {
        it.each([
            [
                'a typed amount',
                'typed',
                (form: ReturnType<typeof useSwapForm>) =>
                    form.handlePayAmountChange(new Decimal(5)),
            ],
            [
                'MAX',
                'max',
                (form: ReturnType<typeof useSwapForm>) => form.handleMaxPress(),
            ],
        ])('names %s as %s', (_, method, enter) => {
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => enter(result.current))

            expect(mockFunnel.amountEntered).toHaveBeenCalledExactlyOnceWith(
                'algorand',
                method,
            )
        })

        it('does not count clearing the amount as entering one', () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => result.current.handlePayAmountChange(null))
            act(() => result.current.handlePayAmountChange(new Decimal(0)))

            expect(mockFunnel.amountEntered).not.toHaveBeenCalled()
        })

        it('says the balance is too low', () => {
            mockPayBalance = new Decimal(50)
            const { result } = renderHook(() => useSwapForm(SCOPE))
            expect(mockFunnel.blocked).not.toHaveBeenCalled()

            act(() => result.current.handlePayAmountChange(new Decimal(60)))

            expect(mockFunnel.blocked).toHaveBeenCalledExactlyOnceWith(
                'algorand',
                'insufficient_balance',
            )
        })

        it.each([
            ['closed before the slide', undefined, 1],
            // The execution already said why: cancelled or rejected.
            ['ended by the swap itself', { kind: 'cancelled' }, 0],
        ])(
            'reports the review, and a confirmation %s',
            async (_, sheetResult, closed) => {
                mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
                const { result } = renderHook(() => useSwapForm(SCOPE))
                await act(async () => {
                    result.current.handlePayAmountChange(new Decimal(5))
                })
                mockRequestBottomSheet.mockResolvedValueOnce(sheetResult)

                await act(async () => {
                    await result.current.handleOpenConfirm()
                })

                expect(mockFunnel.reviewed).toHaveBeenCalledExactlyOnceWith(
                    expect.objectContaining({
                        provider: ALGO_USDC_QUOTE.provider,
                    }),
                )
                expect(mockFunnel.reviewClosed).toHaveBeenCalledTimes(closed)
            },
        )
    })

    describe('insufficient balance', () => {
        it('flags an amount larger than the holding and blocks the swap', () => {
            mockPayBalance = new Decimal(50)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(1000))
            })

            expect(result.current.hasInsufficientBalance).toBe(true)
            expect(result.current.canSwap).toBe(false)
        })

        it('plays the error haptic once when the amount crosses the holding, not while it stays over', () => {
            mockPayBalance = new Decimal(50)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(60))
            })
            act(() => {
                result.current.handlePayAmountChange(new Decimal(70))
            })

            expect(mockHaptics.error).toHaveBeenCalledTimes(1)

            act(() => {
                result.current.handlePayAmountChange(new Decimal(10))
            })
            act(() => {
                result.current.handlePayAmountChange(new Decimal(80))
            })

            expect(mockHaptics.error).toHaveBeenCalledTimes(2)
        })

        it('plays no error haptic for an amount within the holding', () => {
            mockPayBalance = new Decimal(50)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(50))
            })

            expect(mockHaptics.error).not.toHaveBeenCalled()
        })

        it('allows an amount within the holding', () => {
            mockPayBalance = new Decimal(50)
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(50))
            })

            expect(result.current.hasInsufficientBalance).toBe(false)
        })

        // The reported case: swapping an asset the account does not hold at all,
        // where the balance query settles with no holding row.
        it('treats a settled query with no holding as a zero balance', () => {
            mockPayBalance = null
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(1))
            })

            expect(result.current.hasInsufficientBalance).toBe(true)
        })

        it('stays quiet until the balance query has settled', () => {
            mockPayBalance = null
            mockIsPayBalanceFetched = false
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(1))
            })

            expect(result.current.hasInsufficientBalance).toBe(false)
        })

        // `isFetched` is true after a failed fetch too, so without an explicit
        // error check a dropped balance request reads as a zero holding and
        // blocks the swap behind copy blaming the user's balance.
        it('stays quiet when the balance query settled with an error', () => {
            mockPayBalance = null
            mockIsPayBalanceFetched = true
            mockIsPayBalanceError = true
            const { result } = renderHook(() => useSwapForm(SCOPE))

            act(() => {
                result.current.handlePayAmountChange(new Decimal(1))
            })

            expect(result.current.hasInsufficientBalance).toBe(false)
        })

        describe('while the confirm sheet is open', () => {
            const openConfirm = async () => {
                mockCreateQuotes.mockResolvedValue([ALGO_USDC_QUOTE])
                let closeSheet: (result: unknown) => void = () => {}
                mockRequestBottomSheet.mockReturnValueOnce(
                    new Promise(resolve => {
                        closeSheet = resolve
                    }),
                )
                mockPayBalance = new Decimal(50)
                const { result, rerender } = renderHook(() =>
                    useSwapForm(SCOPE),
                )
                await act(async () => {
                    result.current.handlePayAmountChange(new Decimal(45))
                })
                let confirming: Promise<void> = Promise.resolve()
                await act(async () => {
                    confirming = Promise.resolve(
                        result.current.handleOpenConfirm(),
                    )
                })
                return { result, rerender, closeSheet, confirming }
            }

            // The swap spends the balance seconds before the sheet's close
            // animation hands back its result and the form resets.
            it('raises no warning when the sent swap spends the balance before the form resets', async () => {
                const { result, rerender, closeSheet, confirming } =
                    await openConfirm()

                mockPayBalance = new Decimal(5)
                rerender()

                expect(result.current.hasInsufficientBalance).toBe(false)

                await act(async () => {
                    closeSheet({ kind: 'confirm', isPaidOutLater: false })
                    await confirming
                })

                expect(result.current.payAmount).toBeNull()
                expect(result.current.hasInsufficientBalance).toBe(false)
                expect(mockHaptics.error).not.toHaveBeenCalled()
            })

            it('checks the amount against the balance again once the sheet closes unsent', async () => {
                const { result, rerender, closeSheet, confirming } =
                    await openConfirm()

                mockPayBalance = new Decimal(5)
                rerender()
                await act(async () => {
                    closeSheet({ kind: 'cancelled' })
                    await confirming
                })

                expect(result.current.hasInsufficientBalance).toBe(true)
            })
        })
    })

    describe('quote failure', () => {
        it('exposes why the router gave no quote', async () => {
            mockCreateQuotes.mockResolvedValue([])
            const { result } = renderHook(() => useSwapForm(SCOPE))

            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(2))
            })

            expect(result.current.quoteFailure).toEqual({ kind: 'no-route' })
        })

        it('handleRetryQuote asks the router again for the same amount', async () => {
            mockCreateQuotes.mockResolvedValue([])
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(2))
            })
            expect(mockCreateQuotes).toHaveBeenCalledTimes(1)

            await act(async () => {
                result.current.handleRetryQuote()
            })

            expect(mockCreateQuotes).toHaveBeenCalledTimes(2)
            expect(mockCreateQuotes.mock.calls[1][0].sourceAmount).toEqual(
                mockCreateQuotes.mock.calls[0][0].sourceAmount,
            )
        })
    })

    describe('the router minimum', () => {
        const refuseBelow = (minimum: string) =>
            mockCreateQuotes.mockRejectedValue({
                error: 'Amount too low',
                code: 'amount_too_low',
                source_amount_minimum: minimum,
            })

        const typeRefusedAmount = async (
            result: { current: ReturnType<typeof useSwapForm> },
            minimum: string,
        ) => {
            refuseBelow(minimum)
            await act(async () => {
                result.current.handlePayAmountChange(new Decimal(1))
            })
        }

        it('offers the minimum the account can afford and fills it', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await typeRefusedAmount(result, '2000000')

            expect(result.current.canUseMinimum).toBe(true)

            await act(async () => {
                result.current.handleUseMinimum()
            })

            expect(result.current.payAmount).toEqual(new Decimal(2))
        })

        it('does not offer a minimum above what the account can spend', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await typeRefusedAmount(result, '6000000')

            expect(result.current.canUseMinimum).toBe(false)
        })

        it('fills MAX as is when the balance cannot reach the minimum, so the router answers with its current floor', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await typeRefusedAmount(result, '6000000')

            act(() => {
                result.current.handleMaxPress()
            })

            expect(result.current.payAmount).toEqual(new Decimal(5))
            expect(mockInfoToast).not.toHaveBeenCalled()
        })

        it('lifts a percentage fill under the minimum up to it', async () => {
            const { result } = renderHook(() => useSwapForm(SCOPE))
            await typeRefusedAmount(result, '2000000')
            mockRequestBottomSheet.mockResolvedValueOnce({
                slippageTolerance: null,
                balancePercentage: 25,
                useLocalCurrency: false,
            })

            await act(async () => {
                await result.current.handleOpenConfig()
            })

            expect(result.current.payAmount).toEqual(new Decimal(2))
        })
    })
})
