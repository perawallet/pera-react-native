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

import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    onTestFinished,
    vi,
    type Mock,
} from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { chainUiFor } from '@modules/chain-ui'
import { useTransactionConfirmationScreen } from '../useTransactionConfirmationScreen'
import { Decimal } from 'decimal.js'
import {
    useSelectedAccount,
    useAccountAssetBalanceQuery,
    useSignerFor,
    usesNonPrimaryScheme,
} from '@perawallet/wallet-core-accounts'
import {
    useAssetsQuery,
    useAssetPricesQuery,
} from '@perawallet/wallet-core-assets'
import { addressCodecs, i18nKey } from '@perawallet/wallet-core-chain-contract'
import { AppError } from '@perawallet/wallet-core-shared'
import { useMinFeeForSender } from '@perawallet/wallet-core-signing'
import {
    sendFlowChainAdapters,
    useRecipientWarningQuery,
    useSendFeeQuery,
    useSpendableBalanceQuery,
    type ChainNotice,
} from '@perawallet/wallet-core-transactions'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import {
    getChainDescriptor,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import { useToast } from '@hooks/useToast'
import { useSendFunds } from '@modules/transactions/hooks'
import { useSendTotal } from '../useSendTotal'
import { capabilityState } from '@test-utils/capability-mock'

const mockNavigate = vi.fn()
const focus = vi.hoisted(() => ({ current: true }))
const { recipientSafety } = vi.hoisted(() => ({
    recipientSafety: {
        current: {
            assessment: undefined,
            isPending: false,
            isAcknowledged: false,
            toggleAcknowledged: () => {},
            isConfirmBlocked: false,
        } as Record<string, unknown>,
    },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        navigate: mockNavigate,
        isFocused: () => focus.current,
    }),
    // Hook returns true by default so the existing tests' assertion model
    // (initial render, no focus transition) matches an unmounted-then-mounted
    // confirmation screen — the `useEffect` that resets `isSigning` runs
    // once on first render with `isFocused === true` and is a no-op
    // (isSigning starts at `false`).
    useIsFocused: () => focus.current,
}))

const { mockConfirmRepeatSend } = vi.hoisted(() => ({
    mockConfirmRepeatSend: vi.fn(),
}))
vi.mock('../../useRepeatSendGate', () => ({
    useRepeatSendGate: () => ({ confirmRepeatSend: mockConfirmRepeatSend }),
}))

vi.mock('@react-navigation/stack', () => ({}))

vi.mock('@components/core', () => ({
    bottomSheetNotifier: { current: null },
    PWButton: vi.fn(),
    PWText: vi.fn(),
    PWView: vi.fn(),
}))

const { mockRequestBottomSheet } = vi.hoisted(() => ({
    mockRequestBottomSheet: vi.fn(),
}))

const network = vi.hoisted(() => ({ hasInternet: true }))
vi.mock('@modules/network', () => ({ useNetworkStatus: () => network }))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

vi.mock('@modules/transactions/components/send-funds/AddNoteContent', () => ({
    AddNoteContent: () => null,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: vi.fn(),
    useAccountAssetBalanceQuery: vi.fn(),
    useSignerFor: vi.fn(),
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
    // The predicate itself is pinned in the accounts package; here a quantum
    // seed stands for a key signing with a non-primary scheme.
    usesNonPrimaryScheme: vi.fn(
        (account: { custody: { seed?: string } }) =>
            account.custody.seed === 'quantum',
    ),
}))

vi.mock('@hooks/useCapability', async () =>
    (await import('@test-utils/capability-mock')).capabilityHookMock(),
)

vi.mock('@perawallet/wallet-core-signing', () => ({
    useLocalKeyTransactionSigner: vi.fn(),
    useMinFeeForSender: vi.fn(),
}))

const NATIVE_ASSET = vi.hoisted(() => ({
    id: '0',
    assetId: '0',
    decimals: 6,
    unitName: 'ALGO',
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useIsNativeAssetId: () => (id: unknown) => id != null && String(id) === '0',
    isNativeAssetId: (_chainId: string, id: string) => id === '0',
    useAssetsQuery: vi.fn(),
    useAssetPricesQuery: vi.fn(),
    useNativeAsset: () => NATIVE_ASSET,
    isCollectible: (asset: { peraMetadata?: { type?: string } }) =>
        asset?.peraMetadata?.type === 'collectible',
    toDecimalUnits: (value: number | Decimal) => {
        if (value instanceof Decimal) {
            return value
        }
        return new Decimal(value)
    },
    toWholeUnits: (value: number | bigint, asset: { decimals: number }) =>
        new Decimal(typeof value === 'bigint' ? value.toString() : value).div(
            new Decimal(10).pow(asset.decimals),
        ),
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: vi.fn(),
    getChainDescriptor: vi.fn(() => ({ family: 'algorand' })),
    chainDisplayNameOf: (chainId: string) =>
        chainId === 'algorand' ? 'Algorand' : undefined,
}))

vi.mock('@modules/chain-ui', () => ({
    chainUiFor: vi.fn(() => ({})),
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const { displayUnitsToBaseUnits, displayUnitsToBaseUnitsBigInt, toBigInt } =
        await vi.importActual<
            typeof import('@packages/shared/src/utils/unit-conversion')
        >('@packages/shared/src/utils/unit-conversion')
    const { Decimal: ActualDecimal } = await import('decimal.js')
    // The provider's extension graph reads AppError off this package.
    const { AppError: ActualAppError, isRetryableError } =
        await vi.importActual<typeof import('@perawallet/wallet-core-shared')>(
            '@perawallet/wallet-core-shared',
        )
    return {
        AppError: ActualAppError,
        isRetryableError,
        DEFAULT_PRECISION: 2,
        ASSET_MAX_PRECISION: 6,
        ZERO_DECIMAL: new ActualDecimal(0),
        formatCurrency: vi.fn(() => '10.00'),
        formatNumber: (amount: Decimal) => amount.toFixed(),
        displayUnitsToBaseUnits,
        displayUnitsToBaseUnitsBigInt,
        toBigInt,
    }
})

vi.mock('@hooks/useToast', () => ({
    useToast: vi.fn(),
}))

// Keys only, unless a spec opts in to see the interpolation params.
const translation = vi.hoisted(() => ({ echoParams: false }))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            translation.echoParams && params
                ? `${key} ${JSON.stringify(params)}`
                : key,
        currentLanguage: 'en',
        changeLanguage: () => undefined,
    }),
}))

// The barrel pulls in the component tree; the precision policy is all this needs.
vi.mock('@components/CurrencyAmount', () =>
    vi.importActual('@components/CurrencyAmount/precision'),
)

const SEND_TOTAL = vi.hoisted(() => ({
    lines: [],
    preferredValue: undefined,
    isPending: false,
    isPreferredPending: false,
}))

vi.mock('../useSendTotal', () => ({
    useSendTotal: vi.fn(() => SEND_TOTAL),
}))

vi.mock(
    '@modules/transactions/components/send-funds/RecipientAddressContent',
    () => ({
        RecipientAddressContent: () => null,
    }),
)

vi.mock('@modules/transactions/hooks', async () => {
    const { useSelectedScope } =
        await import('@perawallet/wallet-core-chain-shared')
    return {
        useSendFunds: vi.fn(),
        useSendScope: () => useSelectedScope('algorand'),
        useRecipientSafety: () => recipientSafety.current,
    }
})

// useSendFeeQuery's own branching is pinned in its spec; here it stands on the
// planner fee, as it does on Algorand.
vi.mock('@perawallet/wallet-core-transactions', async () => {
    const { useMinFeeForSender } =
        await import('@perawallet/wallet-core-signing')
    return {
        ...(await vi.importActual<
            typeof import('@packages/transactions/src/send-rules')
        >('@packages/transactions/src/send-rules')),
        useRecipientWarningQuery: vi.fn(),
        sendFlowChainAdapters: { has: vi.fn(() => true) },
        useSpendableBalanceQuery: vi.fn(() => ({
            data: { balance: new Decimal(1e9), max: new Decimal(1e9) },
            isPending: false,
        })),
        useSendFeeQuery: vi.fn(
            ({
                senderAddress,
                scope,
            }: {
                senderAddress?: string
                scope: { chainId: 'algorand' }
            }) => {
                const { minFee, isPending } = useMinFeeForSender(
                    senderAddress,
                    scope.chainId,
                )
                const fee =
                    minFee !== undefined
                        ? new Decimal(minFee.toString())
                        : undefined
                return {
                    feeAmount: fee,
                    maxFeeAmount: fee,
                    presets: undefined,
                    selectedPreset: fee && { id: 'only', amount: fee },
                    canChoosePreset: false,
                    isPending,
                    isError: false,
                }
            },
        ),
    }
})

const RECIPIENT_WARNING: ChainNotice = {
    title: {
        key: i18nKey('send_funds.confirmation.recipient_below_mbr.title'),
    },
    body: [
        {
            key: i18nKey('send_funds.confirmation.recipient_below_mbr.body'),
            params: { min: '0.1' },
        },
    ],
}

describe('useTransactionConfirmationScreen', () => {
    const mockOnNext = vi.fn()
    const mockErrorToast = vi.fn()
    const mockRefreshFee = vi.fn()

    const mockAccount = {
        id: 'test-account',
        name: 'Test Account',
        custody: { kind: 'local', seed: null },
        chains: { algorand: { address: 'TEST_ADDRESS' } },
    }

    const mockSelectedAssetId = '123'

    const mockAsset = {
        id: '123',
        decimals: 6,
        name: 'Test Asset',
        unitName: 'TEST',
    }

    const mockSendFundsState = {
        selectedAssetId: undefined,
        canSelectAsset: true,
        amount: undefined,
        note: undefined,
        destination: undefined,
        onFinished: mockOnNext,
        setSelectedAssetId: vi.fn(),
        setCanSelectAsset: vi.fn(),
        setAmount: vi.fn(),
        setNote: vi.fn(),
        setDestination: vi.fn(),
        setOnFinished: vi.fn(),
        feePresetId: undefined,
        setFeePresetId: vi.fn(),
        isMaxAmount: false,
        setConfirmedMaxFee: vi.fn(),
        reset: vi.fn(),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        mockConfirmRepeatSend.mockResolvedValue(true)
        network.hasInternet = true
        focus.current = true
        translation.echoParams = false
        recipientSafety.current = {
            ...recipientSafety.current,
            isConfirmBlocked: false,
        }
        ;(useSelectedScope as Mock).mockImplementation((chainId: string) => ({
            chainId,
            networkId: 'mainnet',
        }))
        ;(useRecipientWarningQuery as Mock).mockReturnValue({
            data: undefined,
            isPending: false,
        })
        ;(useToast as Mock).mockReturnValue({
            errorToast: mockErrorToast,
        })
        ;(useSelectedAccount as Mock).mockReturnValue(null)
        ;(useAssetsQuery as Mock).mockReturnValue({
            data: new Map(),
        })
        ;(useAssetPricesQuery as Mock).mockReturnValue({
            data: new Map(),
        })
        ;(useCurrency as Mock).mockReturnValue({
            preferredCurrency: 'USD',
        })
        ;(useMinFeeForSender as Mock).mockReturnValue({
            minFee: 1000n,
            isPending: false,
        })
        ;(useAccountAssetBalanceQuery as Mock).mockReturnValue({
            data: {
                amount: new Decimal(100),
            },
            isPending: false,
        })
        ;(useSendFunds as Mock).mockReturnValue(mockSendFundsState)
        ;(useSignerFor as Mock).mockReturnValue(null)
        capabilityState.reset()
    })

    describe('isReady state', () => {
        it('should return isReady as false when selectedAccount is missing', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(null)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isReady).toBe(false)
        })

        it('should return isReady as false when selectedAsset is missing', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: undefined,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isReady).toBe(false)
        })

        it('should return isReady as false when amount is missing', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: undefined,
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isReady).toBe(false)
        })

        it('should return isReady as false when asset is missing', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map(),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isReady).toBe(false)
        })

        it('should return isReady as true when all required data is present', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isReady).toBe(true)
        })
    })

    describe('handleConfirm', () => {
        it('should show error toast when required data is missing', async () => {
            ;(useSelectedAccount as Mock).mockReturnValue(null)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: undefined,
                amount: undefined,
                destination: undefined,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(mockErrorToast).toHaveBeenCalledWith(
                'errors.transaction.title',
                'errors.transaction.body',
                { notifier: undefined },
            )
            expect(mockNavigate).not.toHaveBeenCalled()
        })

        it('should navigate to TransactionProcessing when data is valid', async () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(mockNavigate).toHaveBeenCalledWith('TransactionProcessing')
            expect(mockErrorToast).not.toHaveBeenCalled()
        })

        describe('when an identical send may still land', () => {
            const confirm = async () => {
                ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
                ;(useSendFunds as Mock).mockReturnValue({
                    ...mockSendFundsState,
                    selectedAssetId: mockSelectedAssetId,
                    amount: new Decimal(10),
                    destination: 'DEST_ADDRESS',
                })
                ;(useAssetsQuery as Mock).mockReturnValue({
                    data: new Map([['123', mockAsset]]),
                })
                const { result } = renderHook(() =>
                    useTransactionConfirmationScreen(),
                )
                await act(async () => {
                    result.current.handleConfirm()
                })
                return result
            }

            it('stays on the review when the user backs out of the warning', async () => {
                mockConfirmRepeatSend.mockResolvedValue(false)

                const result = await confirm()

                expect(mockConfirmRepeatSend).toHaveBeenCalledWith({
                    sender: 'TEST_ADDRESS',
                    receiver: 'DEST_ADDRESS',
                    assetId: '123',
                    baseUnits: '10000000',
                })
                expect(mockNavigate).not.toHaveBeenCalled()
                expect(result.current.isSigning).toBe(false)
            })

            it('does not send when the user left the screen during the check', async () => {
                mockConfirmRepeatSend.mockImplementation(async () => {
                    focus.current = false
                    return true
                })

                await confirm()

                expect(mockNavigate).not.toHaveBeenCalled()
            })
        })

        it('does not confirm while the recipient check blocks it', async () => {
            recipientSafety.current = {
                ...recipientSafety.current,
                isConfirmBlocked: true,
            }
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(mockNavigate).not.toHaveBeenCalled()
            expect(result.current.recipientSafety.isConfirmBlocked).toBe(true)
        })
    })

    describe('fee coverage on a chain priced by its transfer adapter', () => {
        const ETH_PRESETS = [
            {
                id: 'slow',
                label: { key: i18nKey('send_funds.fee.slow') },
                amount: new Decimal(100),
            },
            {
                id: 'normal',
                label: { key: i18nKey('send_funds.fee.normal') },
                amount: new Decimal(300),
                maxAmount: new Decimal(500),
            },
        ]
        const ETH_FEE = {
            feeAmount: new Decimal(300),
            maxFeeAmount: new Decimal(500),
            presets: ETH_PRESETS,
            selectedPreset: ETH_PRESETS[1],
            canChoosePreset: true,
            isPending: false,
            isError: false,
            error: null,
            isRetrying: false,
            refresh: mockRefreshFee,
        }

        const failedFee = (error: Error) => ({
            ...ETH_FEE,
            maxFeeAmount: undefined,
            isError: true,
            error,
        })

        const namedError = (retryable: boolean) =>
            new AppError('[evm:insufficient_funds]', {
                titleKey: i18nKey('errors.evm.insufficient_funds.title'),
                messageKey: i18nKey('errors.evm.insufficient_funds.body'),
                params: { symbol: 'ETH' },
                retryable,
            })

        const confirmNativeSend = async (amount: Decimal) => {
            ;(sendFlowChainAdapters.has as Mock).mockReturnValue(false)
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
                amount,
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['0', { ...NATIVE_ASSET, decimals: 0 }]]),
            })
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            await act(async () => {
                result.current.handleConfirm()
            })
            return result
        }

        // clearAllMocks keeps a mockReturnValue, so put the planner-fee
        // default back for the suites after this one.
        const plannerFee = (useSendFeeQuery as Mock).getMockImplementation()

        beforeEach(() => {
            ;(useSendFeeQuery as Mock).mockReturnValue(ETH_FEE)
        })

        afterEach(() => {
            ;(sendFlowChainAdapters.has as Mock).mockReturnValue(true)
            ;(useSendFeeQuery as Mock).mockImplementation(plannerFee!)
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1e9), max: new Decimal(1e9) },
                isPending: false,
            })
        })

        it("reports a send whose amount plus the preset's worst-case fee exceeds the native balance, and won't confirm it", async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })

            const result = await confirmNativeSend(new Decimal(600))

            expect(result.current.feeShortfall).toEqual({
                title: 'send_funds.confirmation.fee_shortfall.title',
                body: 'send_funds.confirmation.fee_shortfall.body',
            })
            expect(mockNavigate).not.toHaveBeenCalled()
            expect(mockErrorToast).not.toHaveBeenCalled()
        })

        it('names the native token and the worst-case fee in the shortfall', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })
            translation.echoParams = true

            const result = await confirmNativeSend(new Decimal(600))

            expect(result.current.feeShortfall?.title).toBe(
                'send_funds.confirmation.fee_shortfall.title {"symbol":"ALGO"}',
            )
            expect(result.current.feeShortfall?.body).toBe(
                'send_funds.confirmation.fee_shortfall.body {"fee":"10.00 ALGO"}',
            )
        })

        it('confirms a send the native balance covers at the worst-case fee', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })

            const result = await confirmNativeSend(new Decimal(500))

            expect(result.current.feeShortfall).toBeUndefined()
            expect(mockNavigate).toHaveBeenCalledWith('TransactionProcessing')
        })

        it('clears the shortfall once a slower preset fits the balance', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })
            const result = await confirmNativeSend(new Decimal(600))
            expect(result.current.feeShortfall).toBeDefined()

            ;(useSendFeeQuery as Mock).mockReturnValue({
                ...ETH_FEE,
                maxFeeAmount: new Decimal(400),
            })
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
                amount: new Decimal(600),
                destination: 'DEST_ADDRESS',
                feePresetId: 'slow',
            })
            const { result: slower } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(slower.current.feeShortfall).toBeUndefined()
        })

        describe('a MAX send of the native coin', () => {
            const spendable = (max: number) =>
                (useSpendableBalanceQuery as Mock).mockReturnValue({
                    data: { balance: new Decimal(max), max: new Decimal(max) },
                    isPending: false,
                })
            const reviewMax = (overrides: Record<string, unknown> = {}) => {
                ;(sendFlowChainAdapters.has as Mock).mockReturnValue(false)
                ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
                ;(useAssetsQuery as Mock).mockReturnValue({
                    data: new Map([['0', { ...NATIVE_ASSET, decimals: 0 }]]),
                })
                const state = {
                    ...mockSendFundsState,
                    selectedAssetId: '0',
                    amount: new Decimal(900),
                    destination: 'DEST_ADDRESS',
                    isMaxAmount: true,
                    ...overrides,
                }
                ;(useSendFunds as Mock).mockReturnValue(state)
                const { result } = renderHook(() =>
                    useTransactionConfirmationScreen(),
                )
                return { result }
            }

            it("sizes the amount to the balance less the selected speed's max fee, and prices that fee at the stored amount, live", () => {
                spendable(1000)

                const { result } = reviewMax()

                expect(result.current.amount?.toFixed()).toBe('500')
                expect(useSendFeeQuery).toHaveBeenLastCalledWith(
                    expect.objectContaining({
                        amount: new Decimal(900),
                        isLive: true,
                    }),
                )
                expect(result.current.feeShortfall).toBeUndefined()
            })

            it('re-sizes to a slower speed instead of leaving the difference unspent', () => {
                spendable(1000)
                ;(useSendFeeQuery as Mock).mockReturnValue({
                    ...ETH_FEE,
                    maxFeeAmount: new Decimal(400),
                })

                const { result } = reviewMax({ feePresetId: 'slow' })

                expect(result.current.amount?.toFixed()).toBe('600')
                expect(result.current.feeShortfall).toBeUndefined()
            })

            it('re-sizes to a faster speed without a shortfall', () => {
                spendable(1000)
                ;(useSendFeeQuery as Mock).mockReturnValue({
                    ...ETH_FEE,
                    maxFeeAmount: new Decimal(700),
                })

                const { result } = reviewMax({ feePresetId: 'fast' })

                expect(result.current.amount?.toFixed()).toBe('300')
                expect(result.current.feeShortfall).toBeUndefined()
            })

            it('hands the sized amount and the confirmed max fee to the store on Confirm', async () => {
                spendable(1000)
                const { result } = reviewMax()

                await act(async () => {
                    result.current.handleConfirm()
                })

                expect(mockSendFundsState.setAmount).toHaveBeenCalledWith(
                    new Decimal(500),
                )
                expect(
                    mockSendFundsState.setConfirmedMaxFee,
                ).toHaveBeenCalledWith(new Decimal(500))
                expect(mockNavigate).toHaveBeenCalledWith(
                    'TransactionProcessing',
                )
            })

            it('sizes to nothing and reports the shortfall when the balance is below the max fee', async () => {
                spendable(100)

                const { result } = reviewMax()
                await act(async () => {
                    result.current.handleConfirm()
                })

                expect(result.current.amount?.toFixed()).toBe('0')
                expect(result.current.feeShortfall).toBeDefined()
                expect(mockNavigate).not.toHaveBeenCalled()
            })

            it('reports a shortfall, and will not confirm, when the fee takes the whole balance', async () => {
                spendable(500)

                const { result } = reviewMax()
                await act(async () => {
                    result.current.handleConfirm()
                })

                expect(result.current.amount?.toFixed()).toBe('0')
                expect(result.current.feeShortfall).toBeDefined()
                expect(mockNavigate).not.toHaveBeenCalled()
                expect(
                    mockSendFundsState.setConfirmedMaxFee,
                ).not.toHaveBeenCalled()
            })

            it('keeps the amount a send typed in, and still confirms its max fee', async () => {
                spendable(1000)

                const { result } = reviewMax({
                    isMaxAmount: false,
                    amount: new Decimal(200),
                })
                await act(async () => {
                    result.current.handleConfirm()
                })

                expect(result.current.amount?.toFixed()).toBe('200')
                expect(mockSendFundsState.setAmount).not.toHaveBeenCalled()
                expect(
                    mockSendFundsState.setConfirmedMaxFee,
                ).toHaveBeenCalledWith(new Decimal(500))
            })

            it('keeps the Algorand amount and records the fee the user saw', async () => {
                ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
                ;(sendFlowChainAdapters.has as Mock).mockReturnValue(true)
                ;(useAssetsQuery as Mock).mockReturnValue({
                    data: new Map([['0', { ...NATIVE_ASSET, decimals: 0 }]]),
                })
                const state = {
                    ...mockSendFundsState,
                    selectedAssetId: '0',
                    amount: new Decimal(900),
                    destination: 'DEST_ADDRESS',
                    isMaxAmount: true,
                }
                ;(useSendFunds as Mock).mockReturnValue(state)
                const { result } = renderHook(() =>
                    useTransactionConfirmationScreen(),
                )
                await act(async () => {
                    result.current.handleConfirm()
                })

                expect(result.current.amount?.toFixed()).toBe('900')
                expect(state.setAmount).not.toHaveBeenCalled()
                expect(state.setConfirmedMaxFee).toHaveBeenCalledWith(
                    new Decimal(500),
                )
            })
        })

        it('polls the fee only while the review is focused', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            const { rerender } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            expect(useSendFeeQuery).toHaveBeenLastCalledWith(
                expect.objectContaining({ isLive: true }),
            )

            focus.current = false
            rerender()

            expect(useSendFeeQuery).toHaveBeenLastCalledWith(
                expect.objectContaining({ isLive: false }),
            )
        })

        it('re-prices when the review regains focus after being left, not on first render', () => {
            const refresh = vi.fn()
            ;(useSendFeeQuery as Mock).mockReturnValue({ ...ETH_FEE, refresh })
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            const { rerender } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            expect(refresh).not.toHaveBeenCalled()

            focus.current = false
            rerender()
            focus.current = true
            rerender()

            expect(refresh).toHaveBeenCalledTimes(1)
        })

        it('reports no shortfall until the balance has loaded', async () => {
            const result = await confirmNativeSend(new Decimal(600))

            expect(result.current.feeShortfall).toBeUndefined()
        })

        it('holds Confirm while the native balance is loading', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: undefined,
                isPending: true,
            })
            const result = await confirmNativeSend(new Decimal(500))

            expect(result.current.isFeeCoveragePending).toBe(true)
            expect(mockNavigate).not.toHaveBeenCalled()
        })

        it('holds Confirm while the fee is loading', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })
            ;(useSendFeeQuery as Mock).mockReturnValue({
                ...ETH_FEE,
                feeAmount: undefined,
                maxFeeAmount: undefined,
                isPending: true,
            })

            const result = await confirmNativeSend(new Decimal(500))

            expect(result.current.isFeeCoveragePending).toBe(true)
        })

        it('releases Confirm once the fee and the native balance have loaded', async () => {
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(1000) },
                isPending: false,
            })

            const result = await confirmNativeSend(new Decimal(500))

            expect(result.current.isFeeCoveragePending).toBe(false)
        })

        it('holds Confirm while the fee could not be estimated', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(new Error('fetch failed')),
            )

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.isFeeCoveragePending).toBe(true)
            expect(result.current.feeError).toBeDefined()
        })

        it('shows a retryable fee error on Algorand when the fee parameters fail to load', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(new Error('fetch failed')),
            )
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
                amount: new Decimal(1),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['0', { ...NATIVE_ASSET, decimals: 0 }]]),
            })
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            await act(async () => {
                result.current.handleConfirm()
            })

            expect(result.current.isFeeCoveragePending).toBe(true)
            expect(result.current.feeError?.canRetry).toBe(true)
            expect(mockNavigate).not.toHaveBeenCalled()
        })

        it('reads an unclassified estimate failure as the network not answering, with a retry', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(new Error('fetch failed')),
            )

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.feeError).toEqual({
                title: 'send_funds.confirmation.fee_unavailable.title',
                body: 'send_funds.confirmation.fee_unavailable.body',
                canRetry: true,
                isRetrying: false,
            })
        })

        it('shows the copy of an error that names its situation, with no retry when retrying cannot help', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(namedError(false)),
            )

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.feeError).toEqual({
                title: 'errors.evm.insufficient_funds.title',
                body: 'errors.evm.insufficient_funds.body',
                canRetry: false,
                isRetrying: false,
            })
        })

        it('offers a retry for a named error that may pass on a second read', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(namedError(true)),
            )

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.feeError?.canRetry).toBe(true)
        })

        it('reports a retry in flight so Retry can show it is working', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue({
                ...failedFee(new Error('fetch failed')),
                isRetrying: true,
            })

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.feeError?.isRetrying).toBe(true)
        })

        it('says the native balance could not be read and reads it again on retry', async () => {
            const refresh = vi.fn()
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: undefined,
                isPending: false,
                isError: true,
                refresh,
            })
            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.isFeeCoveragePending).toBe(true)
            expect(result.current.feeError).toEqual({
                title: 'send_funds.input.unreadable_title',
                body: 'send_funds.input.unreadable_body',
                canRetry: true,
                isRetrying: false,
            })

            act(() => {
                result.current.retryFee()
            })

            expect(refresh).toHaveBeenCalledTimes(1)
        })

        it('says the fee could not be read while offline holds it, keeps Confirm held and re-prices on retry', async () => {
            network.hasInternet = false
            ;(useSendFeeQuery as Mock).mockReturnValue({
                ...ETH_FEE,
                feeAmount: undefined,
                maxFeeAmount: undefined,
                isPending: true,
            })
            const result = await confirmNativeSend(new Decimal(1))
            mockRefreshFee.mockClear()

            expect(result.current.isFeeCoveragePending).toBe(true)
            expect(result.current.feeError).toEqual({
                title: 'send_funds.confirmation.fee_unavailable.title',
                body: 'send_funds.confirmation.fee_unavailable.body',
                canRetry: true,
                isRetrying: false,
            })

            act(() => {
                result.current.retryFee()
            })

            expect(mockRefreshFee).toHaveBeenCalledTimes(1)
        })

        it('shows no fee notice offline while a fee is still held', async () => {
            network.hasInternet = false

            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.feeError).toBeUndefined()
        })

        it('re-prices the fee on retry', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(new Error('fetch failed')),
            )
            const result = await confirmNativeSend(new Decimal(1))
            mockRefreshFee.mockClear()

            act(() => {
                result.current.retryFee()
            })

            expect(mockRefreshFee).toHaveBeenCalledTimes(1)
        })

        it('totals the send with the fee it will be charged', async () => {
            const result = await confirmNativeSend(new Decimal(1))

            expect(result.current.total).toBe(SEND_TOTAL)
            expect(useSendTotal).toHaveBeenCalledWith({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: expect.objectContaining({ assetId: '0' }),
                amount: new Decimal(1),
                feeAmount: ETH_FEE.feeAmount,
            })
        })

        it('reports a token send when the native balance cannot pay the fee', async () => {
            ;(sendFlowChainAdapters.has as Mock).mockReturnValue(false)
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(100), max: new Decimal(100) },
                isPending: false,
            })
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(result.current.feeShortfall).toBeDefined()
            expect(mockNavigate).not.toHaveBeenCalled()
        })

        it('asks a token send short of the fee for the native coin on its network, not a lower amount', () => {
            ;(sendFlowChainAdapters.has as Mock).mockReturnValue(false)
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(100), max: new Decimal(100) },
                isPending: false,
            })
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })
            translation.echoParams = true

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.feeShortfall?.title).toBe(
                'send_funds.confirmation.fee_shortfall.title {"symbol":"ALGO"}',
            )
            expect(result.current.feeShortfall?.body).toBe(
                'send_funds.confirmation.fee_shortfall.body_non_native {"fee":"10.00 ALGO","network":"Algorand","symbol":"ALGO"}',
            )
        })

        it.each([
            ['a native send', '0'],
            ['a token send', mockSelectedAssetId],
        ])(
            'never tells %s to pick a slower fee when there is no choice',
            (_, assetId) => {
                ;(sendFlowChainAdapters.has as Mock).mockReturnValue(false)
                ;(useSendFeeQuery as Mock).mockReturnValue({
                    ...ETH_FEE,
                    canChoosePreset: false,
                })
                ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                    data: { balance: new Decimal(100), max: new Decimal(100) },
                    isPending: false,
                })
                ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
                ;(useSendFunds as Mock).mockReturnValue({
                    ...mockSendFundsState,
                    selectedAssetId: assetId,
                    amount: new Decimal(10),
                    destination: 'DEST_ADDRESS',
                })
                ;(useAssetsQuery as Mock).mockReturnValue({
                    data: new Map<string, unknown>([
                        ['123', mockAsset],
                        ['0', { ...NATIVE_ASSET, decimals: 0 }],
                    ]),
                })

                const { result } = renderHook(() =>
                    useTransactionConfirmationScreen(),
                )

                expect(result.current.feeShortfall?.body).toBe(
                    'send_funds.confirmation.fee_shortfall.body_fixed_fee',
                )
            },
        )

        it('blocks the send without a toast when the fee could not be estimated', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue(
                failedFee(new Error('fetch failed')),
            )

            await confirmNativeSend(new Decimal(1))

            expect(mockNavigate).not.toHaveBeenCalled()
            expect(mockErrorToast).not.toHaveBeenCalled()
        })

        it('reports a token send short of the fee before signing on a chain with a send-flow adapter, naming no speed it lacks', async () => {
            ;(useSendFeeQuery as Mock).mockReturnValue({
                ...ETH_FEE,
                canChoosePreset: false,
            })
            ;(useSpendableBalanceQuery as Mock).mockReturnValue({
                data: { balance: new Decimal(1000), max: new Decimal(499) },
                isPending: false,
            })
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(result.current.feeShortfall?.body).toBe(
                'send_funds.confirmation.fee_shortfall.body_fixed_fee',
            )
            expect(mockNavigate).not.toHaveBeenCalled()
        })

        const selectNative = () =>
            (useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
            })

        it('reads no native balance for a native send on a chain with a send-flow adapter', () => {
            selectNative()
            renderHook(() => useTransactionConfirmationScreen())

            expect(useSpendableBalanceQuery).toHaveBeenCalledWith(undefined)
        })

        it('shows the total without a shortfall for a native send on a chain with a send-flow adapter', () => {
            selectNative()
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.total).toBe(SEND_TOTAL)
            expect(result.current.feeShortfall).toBeUndefined()
            expect(result.current.isFeeCoveragePending).toBe(false)
        })
    })

    describe('recipient warning', () => {
        const setupAlgoSend = (amount: Decimal) => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
                amount,
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([
                    ['0', { id: '0', decimals: 6, unitName: 'ALGO' }],
                ]),
            })
        }

        const warnWith = (data: ChainNotice | undefined, isPending = false) =>
            (useRecipientWarningQuery as Mock).mockReturnValue({
                data,
                isPending,
            })

        it('asks the chain about the recipient with the amount in base units', () => {
            setupAlgoSend(new Decimal('0.05'))

            renderHook(() => useTransactionConfirmationScreen())

            expect(useRecipientWarningQuery).toHaveBeenLastCalledWith({
                recipient: 'DEST_ADDRESS',
                asset: { chainId: 'algorand', assetId: '0' },
                amount: new Decimal(50_000),
                scope: { chainId: 'algorand', networkId: 'mainnet' },
            })
        })

        it('asks nothing until the send has a destination', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: '0',
                amount: new Decimal('1'),
            })

            renderHook(() => useTransactionConfirmationScreen())

            expect(useRecipientWarningQuery).toHaveBeenLastCalledWith(undefined)
        })

        it("surfaces the chain's warning", () => {
            setupAlgoSend(new Decimal('0.05'))
            warnWith(RECIPIENT_WARNING)

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.recipientWarning).toEqual(RECIPIENT_WARNING)
        })

        it('confirms a send the chain has no warning for', async () => {
            setupAlgoSend(new Decimal('0'))

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(result.current.recipientWarning).toBeUndefined()
            expect(mockNavigate).toHaveBeenCalledWith('TransactionProcessing')
            expect(mockErrorToast).not.toHaveBeenCalled()
        })

        it('handleConfirm is a no-op while the recipient check is pending', async () => {
            setupAlgoSend(new Decimal('0.05'))
            warnWith(undefined, true)

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(result.current.isRecipientInfoPending).toBe(true)
            expect(mockNavigate).not.toHaveBeenCalled()
            expect(mockErrorToast).not.toHaveBeenCalled()
        })

        it("blocks confirm and toasts the chain's warning", async () => {
            setupAlgoSend(new Decimal('0.05'))
            warnWith(RECIPIENT_WARNING)

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            await act(async () => {
                result.current.handleConfirm()
            })

            expect(mockNavigate).not.toHaveBeenCalled()
            expect(mockErrorToast).toHaveBeenCalledWith(
                'send_funds.confirmation.recipient_below_mbr.title',
                'send_funds.confirmation.recipient_below_mbr.body',
                expect.anything(),
            )
        })
    })

    describe("the chain's send-confirmation sections", () => {
        it("renders the section from the send chain's family", () => {
            const TrailingSection = () => null
            ;(getChainDescriptor as Mock).mockReturnValue({ family: 'evm' })
            ;(chainUiFor as Mock).mockReturnValue({
                sendConfirmation: { TrailingSection },
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(chainUiFor).toHaveBeenCalledWith('evm', 'algorand')
            expect(result.current.TrailingSection).toBe(TrailingSection)
            ;(getChainDescriptor as Mock).mockReturnValue({
                family: 'algorand',
            })
            ;(chainUiFor as Mock).mockReturnValue({})
        })

        it('shows nothing after the balance for a chain without a section', () => {
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.TrailingSection).toBeUndefined()
        })

        it('opens the note sheet when openNote is called', () => {
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            act(() => {
                result.current.openNote()
            })

            expect(mockRequestBottomSheet).toHaveBeenCalled()
        })
    })

    describe('asset resolution', () => {
        it('should resolve asset from assets map', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.asset).toEqual(mockAsset)
        })

        it('should return null for asset when selectedAsset has no assetId', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: undefined,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.asset).toBeNull()
        })

        it('should return undefined for asset when not in assets map', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map(),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.asset).toBeUndefined()
        })
    })

    describe('isCollectible', () => {
        it('returns true when the resolved asset is a collectible', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([
                    [
                        '123',
                        {
                            ...mockAsset,
                            peraMetadata: { type: 'collectible' },
                        },
                    ],
                ]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isCollectible).toBe(true)
        })

        it('returns false for non-collectible assets', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([
                    [
                        '123',
                        {
                            ...mockAsset,
                            peraMetadata: { type: 'standard_asset' },
                        },
                    ],
                ]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isCollectible).toBe(false)
        })

        it('returns false when asset cannot be resolved', () => {
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: undefined,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isCollectible).toBe(false)
        })
    })

    describe('return values', () => {
        it('should return correct values from dependencies', () => {
            const mockAmount = new Decimal(15)
            const mockDestination = 'DEST_ADDRESS'
            const mockNote = 'Test note'
            const mockCurrentBalance = {
                amount: new Decimal(100),
            }

            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: mockAmount,
                destination: mockDestination,
                note: mockNote,
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 1000n,
                isPending: false,
            })
            ;(useAccountAssetBalanceQuery as Mock).mockReturnValue({
                data: mockCurrentBalance,
                isPending: false,
            })
            ;(useCurrency as Mock).mockReturnValue({
                preferredCurrency: 'EUR',
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.selectedAccount).toEqual(mockAccount)
            expect(result.current.selectedAssetId).toEqual(mockSelectedAssetId)
            expect(result.current.amount).toEqual(mockAmount)
            expect(result.current.destination).toEqual(mockDestination)
            expect(result.current.note).toEqual(mockNote)
            expect(result.current.selectedFeePreset?.amount).toEqual(
                new Decimal(1000),
            )
            expect(result.current.isFeePending).toBe(false)
            expect(result.current.currentBalance).toEqual(mockCurrentBalance)
            expect(result.current.currentBalancePending).toBe(false)
        })
    })

    describe('fee row inputs', () => {
        it("prices the fee on the send scope's chain", () => {
            ;(useSelectedScope as Mock).mockReturnValue({
                chainId: 'otherchain',
                networkId: 'mainnet',
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.scope.chainId).toBe('otherchain')
        })

        it('prices the send to its receiver at its base-unit amount and preset', () => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([[mockSelectedAssetId, mockAsset]]),
            })
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal('1.5'),
                destination: 'RECEIVER',
                feePresetId: 'fast',
            })

            renderHook(() => useTransactionConfirmationScreen())

            expect(useSendFeeQuery).toHaveBeenLastCalledWith({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                senderAddress: 'TEST_ADDRESS',
                assetId: mockSelectedAssetId,
                recipient: 'RECEIVER',
                amount: new Decimal(1_500_000),
                feePresetId: 'fast',
                isLive: true,
            })
        })

        it("passes the chain's fee presets through to the fee row", () => {
            const presets = [
                { id: 'slow', amount: new Decimal(1) },
                { id: 'normal', amount: new Decimal(3) },
            ]
            ;(useSendFeeQuery as Mock).mockReturnValueOnce({
                feeAmount: new Decimal(3),
                maxFeeAmount: new Decimal(4),
                presets,
                selectedPreset: presets[1],
                canChoosePreset: true,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.feePresets).toBe(presets)
            expect(result.current.selectedFeePreset).toBe(presets[1])
            expect(result.current.canChooseFeePreset).toBe(true)
        })

        it('passes the setter of the chosen preset through from the send flow', () => {
            const setFeePresetId = vi.fn()
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                setFeePresetId,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            result.current.setFeePresetId('slow')

            expect(setFeePresetId).toHaveBeenCalledWith('slow')
        })
    })

    describe('PQ-aware fee display', () => {
        beforeEach(() => {
            ;(useSelectedAccount as Mock).mockReturnValue(mockAccount)
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                selectedAssetId: mockSelectedAssetId,
                amount: new Decimal(10),
                destination: 'DEST_ADDRESS',
            })
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })
        })

        it('exposes the multiplied fee for a quantum sender', () => {
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 3000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(useMinFeeForSender).toHaveBeenCalledWith(
                'TEST_ADDRESS',
                'algorand',
            )
            expect(result.current.selectedFeePreset?.amount).toEqual(
                new Decimal(3000),
            )
            expect(result.current.isFeePending).toBe(false)
        })

        it('exposes the base fee for a non-quantum sender (regression)', () => {
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 1000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.selectedFeePreset?.amount).toEqual(
                new Decimal(1000),
            )
            expect(result.current.isFeePending).toBe(false)
        })

        it('returns no fee while the resolved fee is pending', () => {
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: undefined,
                isPending: true,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.selectedFeePreset?.amount).toBeUndefined()
            expect(result.current.isFeePending).toBe(true)
        })

        it('flags a quantum fee when the signer is a quantum account', () => {
            ;(useSignerFor as Mock).mockReturnValue({
                chains: { algorand: { address: 'QUANTUM_ADDRESS' } },
                custody: { kind: 'local', seed: 'quantum' },
            })
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 3000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isQuantumFee).toBe(true)
            expect(result.current.selectedFeePreset?.amount).toEqual(
                new Decimal(3000),
            )
        })

        it('does not flag a quantum fee for a standard signer', () => {
            ;(useSignerFor as Mock).mockReturnValue({
                chains: { algorand: { address: 'STANDARD_ADDRESS' } },
                custody: { kind: 'local', seed: null },
            })
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 1000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isQuantumFee).toBe(false)
            expect(result.current.selectedFeePreset?.amount).toEqual(
                new Decimal(1000),
            )
        })

        it('flags a quantum fee when a standard sender is rekeyed to a quantum signer', () => {
            ;(useSignerFor as Mock).mockReturnValue({
                chains: { algorand: { address: 'QUANTUM_AUTH_ADDRESS' } },
                custody: { kind: 'local', seed: 'quantum' },
            })
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 3000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(useSignerFor).toHaveBeenCalledWith(
                'TEST_ADDRESS',
                'algorand',
            )
            expect(usesNonPrimaryScheme).toHaveBeenCalledWith(
                expect.objectContaining({
                    chains: { algorand: { address: 'QUANTUM_AUTH_ADDRESS' } },
                }),
                'algorand',
            )
            expect(result.current.isQuantumFee).toBe(true)
        })

        it('still flags the quantum fee an existing account pays after quantumAccounts is switched off', () => {
            capabilityState.turnOff('quantumAccounts')
            ;(useSignerFor as Mock).mockReturnValue({
                chains: { algorand: { address: 'QUANTUM_ADDRESS' } },
                custody: { kind: 'local', seed: 'quantum' },
            })
            ;(useMinFeeForSender as Mock).mockReturnValue({
                minFee: 3000n,
                isPending: false,
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.isQuantumFee).toBe(true)
        })
    })

    describe('title', () => {
        const readyState = {
            ...mockSendFundsState,
            selectedAssetId: mockSelectedAssetId,
            amount: new Decimal(10),
            destination: 'DEST_ADDRESS',
        }

        it('names the asset and the network of the send', () => {
            translation.echoParams = true
            ;(useSendFunds as Mock).mockReturnValue(readyState)
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', mockAsset]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.title).toBe(
                'send_funds.confirmation.send_on_network {"asset":"TEST","network":"Algorand"}',
            )
        })

        it("falls back to the asset's name when it has no unit name", () => {
            translation.echoParams = true
            ;(useSendFunds as Mock).mockReturnValue(readyState)
            ;(useAssetsQuery as Mock).mockReturnValue({
                data: new Map([['123', { ...mockAsset, unitName: undefined }]]),
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.title).toContain('"asset":"Test Asset"')
        })

        it('is unset until the asset resolves', () => {
            ;(useSendFunds as Mock).mockReturnValue(readyState)

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )

            expect(result.current.title).toBeUndefined()
        })
    })

    describe('openRecipientAddress', () => {
        it("opens a sheet with the recipient's full address in the chain's canonical form", () => {
            const spy = vi.spyOn(addressCodecs, 'get').mockReturnValue({
                normalize: (address: string) => address.toUpperCase(),
            } as never)
            onTestFinished(() => spy.mockRestore())
            ;(useSendFunds as Mock).mockReturnValue({
                ...mockSendFundsState,
                destination: 'dest_address',
            })

            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            act(() => result.current.openRecipientAddress())

            expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
            const { contents } = mockRequestBottomSheet.mock.calls[0][0]
            expect(contents.props.address).toBe('DEST_ADDRESS')
        })

        it('does nothing without a destination', () => {
            const { result } = renderHook(() =>
                useTransactionConfirmationScreen(),
            )
            act(() => result.current.openRecipientAddress())

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })
    })
})
