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

import { renderHook, act } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Linking } from 'react-native'
import { Decimal } from 'decimal.js'
import {
    NoConnectionError,
    PeraNetworkError,
} from '@perawallet/wallet-core-shared'
import {
    RampAttestationRequiredError,
    RampSharedAccountUnfundedError,
    RampSponsorUnavailableError,
    type RampQuote,
} from '@perawallet/wallet-core-onramp'
import { registerAlgorandRampAdapter } from '@test-utils/rampChainAdapter'
import {
    makeAlgoToken,
    makeDepositToken,
    makeFiatToken,
    makeRampPair,
    makeRampToken,
} from '@test-utils/rampFixtures'
import { useOnrampConfirm } from '../useOnrampConfirm'

// --- mock fns -------------------------------------------------------------

const mockCreateRampOrder = vi.fn()
const mockCancelRampOrder = vi.fn()
const mockRememberDepositInstructions = vi.fn()
const mockEnsureOptIn = vi.fn()
const mockErrorToast = vi.fn()
const mockInfoToast = vi.fn()
const mockRefreshQuotes = vi.fn()
let mockIsQuoteOrdered = false
let mockIsTermsAccepted = true

const { mockRequestBottomSheet, mockRun, mockSubmitted } = vi.hoisted(() => {
    const run = { blocked: vi.fn(), handedOff: vi.fn(), failed: vi.fn() }
    return {
        mockRequestBottomSheet: vi.fn(),
        mockRun: run,
        mockSubmitted: vi.fn(() => run),
    }
})

let mockSelectedAccountAddress: string | null = 'ACCOUNT_ADDRESS'
let mockStoredAccountAddress: string | null | undefined = undefined
let mockNetwork = 'mainnet'

// --- mocks ----------------------------------------------------------------

vi.mock('@perawallet/wallet-core-onramp', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-onramp')
    >('@perawallet/wallet-core-onramp')
    return {
        ...actual,
        fundFunnel: { submitted: mockSubmitted },
        isRampQuoteOrdered: () => mockIsQuoteOrdered,
        useEnsureRampDestination: () => ({
            ensureCanReceive: mockEnsureOptIn,
        }),
        useCreateRampOrderMutation: () => ({
            mutateAsync: mockCreateRampOrder,
        }),
        useCancelRampOrderMutation: () => ({
            mutateAsync: mockCancelRampOrder,
        }),
        useOnramp: () => ({
            rememberDepositInstructions: mockRememberDepositInstructions,
        }),
    }
})

vi.mock('@perawallet/wallet-core-accounts', async () => ({
    // Real enums (models/accounts has no runtime imports): components reached
    // through module barrels read them at import time.
    ...(await vi.importActual<object>(
        '@packages/accounts/src/models/accounts',
    )),
    getSelectedAccount: () => storedAccountMock(),
    addressOn: (
        account: { chains: Record<string, { address: string }> },
        scope: { chainId: string },
    ) => account.chains[scope.chainId]?.address,
}))

const accountAt = (address: string | null) =>
    address === null
        ? null
        : {
              id: 'selected',
              custody: { kind: 'watch' },
              chains: { algorand: { address } },
          }

const selectedAccountMock = () => accountAt(mockSelectedAccountAddress)

// getSelectedAccount() re-reads at confirm time, so it can diverge from the
// account the form rendered with.
const storedAccountMock = () =>
    accountAt(
        mockStoredAccountAddress === undefined
            ? mockSelectedAccountAddress
            : mockStoredAccountAddress,
    )

vi.mock('@modules/onramp/hooks/useOnrampAccount', () => ({
    useOnrampAccount: () => ({
        account: selectedAccountMock(),
        scope:
            mockSelectedAccountAddress === null
                ? null
                : { chainId: 'algorand', networkId: mockNetwork },
        address: mockSelectedAccountAddress,
    }),
}))

// The order-review sheet (imported transitively by the confirm hook) pulls in
// AddressDisplay → AccountIcon → the full accounts module, which this hook
// test does not stub. The hook only references the sheet as an opaque
// component, so stub it out (mirrors useOnrampForm.spec.tsx).
vi.mock('@components/AddressDisplay', () => ({
    AddressDisplay: () => null,
}))

const NATIVE_ASSET = vi.hoisted(() => ({
    assetId: '0',
    unitName: 'ALGO',
    decimals: 6,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    // Mirrors the real getKnownAssetId: `null` off the Pera-backed lane. A
    // constant id here would route past resolveDestinationAssetId's null
    // branch instead of exercising it.
    getKnownAssetId: (
        _key: string,
        { networkId: network }: { networkId: string },
    ) => ({ mainnet: '31566704', testnet: '10458941' })[network] ?? null,
    useNativeAsset: () => NATIVE_ASSET,
    toWholeUnits: (value: number) => value,
    useAssetsQuery: () => ({ data: undefined }),
    PeraAssetVerificationTier: {
        verified: 'verified',
        suspicious: 'suspicious',
        unverified: 'unverified',
    },
    DEFAULT_ASSET_METADATA: {
        isDeleted: false,
        verificationTier: 'unverified',
        isFavorited: false,
        isPriceAlertEnabled: false,
    },
}))

// Shadow the webview barrel so its transitive `AccountTypes` import (via
// usePeraWebviewInterface) doesn't load against the partial accounts mock.
vi.mock('@modules/webview', async () => ({
    useWebView: () => ({ pushWebView: vi.fn(), removeWebView: vi.fn() }),
    openValidatedBrowserUrl: (
        await vi.importActual<typeof import('@modules/webview/hooks/handlers')>(
            '@modules/webview/hooks/handlers',
        )
    ).openValidatedBrowserUrl,
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: mockErrorToast,
        successToast: vi.fn(),
        infoToast: mockInfoToast,
        showToast: vi.fn(),
    }),
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
            options ? `${key} ${Object.values(options).join(' ')}` : key,
    }),
}))

vi.mock('../useOnrampTerms', () => ({
    useOnrampTerms: () => ({
        isTermsAccepted: mockIsTermsAccepted,
        markTermsAccepted: vi.fn(),
    }),
}))

// --- fixtures -------------------------------------------------------------

const meldPair = makeRampPair(makeFiatToken('USD'), makeAlgoToken())

// Same pair with a USDC destination: unlike ALGO, USDC needs an ASA id.
const usdcPair = makeRampPair(makeFiatToken('USD'), makeRampToken())

const depositPair = makeRampPair(makeDepositToken(), makeAlgoToken())

const meldQuote: RampQuote = {
    kind: 'meld',
    quoteId: 'm1',
    provider: 'STRIPE',
    paymentMethod: { id: 'CARD', logo: null, name: 'Card' },
    sourceAmount: new Decimal(100),
    destinationAmount: new Decimal(500),
    sourceValueInUsd: null,
    destinationValueInUsd: null,
    expiresAt: null,
}

const xoQuote: RampQuote = { ...meldQuote, kind: 'xo', quoteId: 'x1' }

const defaultProps: Parameters<typeof useOnrampConfirm>[0] = {
    selectedPair: meldPair,
    selectedQuote: meldQuote,
    sourceAmount: new Decimal(100),
    destinationAmount: new Decimal(500),
    isMeld: true,
    refreshQuotes: mockRefreshQuotes,
}

describe('useOnrampConfirm', () => {
    beforeEach(() => {
        registerAlgorandRampAdapter()
        vi.clearAllMocks()
        mockSelectedAccountAddress = 'ACCOUNT_ADDRESS'
        mockStoredAccountAddress = undefined
        mockNetwork = 'mainnet'
        mockIsQuoteOrdered = false
        mockIsTermsAccepted = true
        mockEnsureOptIn.mockResolvedValue(true)
        mockCancelRampOrder.mockResolvedValue(undefined)
        mockRequestBottomSheet.mockResolvedValue(undefined)
        vi.spyOn(Linking, 'openURL').mockResolvedValue(true)
    })

    it('shows localized offline copy and resets confirming state when order creation fails offline', async () => {
        mockCreateRampOrder.mockRejectedValueOnce(new NoConnectionError())
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'errors.network.no_connection.title',
            'errors.network.no_connection.body',
        )
        expect(result.current.isConfirming).toBe(false)
    })

    it('names a fee sponsor outage and places no order', async () => {
        mockEnsureOptIn.mockRejectedValueOnce(new RampSponsorUnavailableError())
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'errors.fee_delegation.unavailable.title',
            'errors.fee_delegation.unavailable.body',
        )
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
    })

    it('asks for funds when a shared account cannot pay for its opt-in, and places no order', async () => {
        mockEnsureOptIn.mockRejectedValueOnce(
            new RampSharedAccountUnfundedError(),
        )
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'errors.fee_delegation.shared_account.title',
            'errors.fee_delegation.shared_account.body',
        )
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
        expect(result.current.isConfirming).toBe(false)
    })

    it('re-quotes before preparing the account when the quote already expired', async () => {
        const { result } = renderHook(() =>
            useOnrampConfirm({
                ...defaultProps,
                selectedQuote: { ...meldQuote, expiresAt: Date.now() - 1 },
            }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).not.toHaveBeenCalled()
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
        expect(mockRefreshQuotes).toHaveBeenCalledTimes(1)
        expect(mockInfoToast).toHaveBeenCalledWith(
            'onramp.form.quote_refreshed_title',
            'onramp.form.quote_refreshed_body',
        )
    })

    it('re-quotes instead of ordering again when the quote was already ordered', async () => {
        mockIsQuoteOrdered = true
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockCreateRampOrder).not.toHaveBeenCalled()
        expect(mockRefreshQuotes).toHaveBeenCalledTimes(1)
        expect(mockInfoToast).toHaveBeenCalledWith(
            'onramp.form.quote_refreshed_title',
            'onramp.form.quote_refreshed_body',
        )
    })

    it('creates one order when Proceed is tapped twice in the same tick', async () => {
        mockCreateRampOrder.mockImplementationOnce(
            () =>
                new Promise(resolve =>
                    setTimeout(
                        () =>
                            resolve({
                                kind: 'meld',
                                checkoutUrl: 'https://example.com',
                            }),
                        0,
                    ),
                ),
        )
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await Promise.all([
                result.current.handleConfirm(),
                result.current.handleConfirm(),
            ])
        })

        expect(mockCreateRampOrder).toHaveBeenCalledTimes(1)
    })

    it('re-quotes when the quote expires while the opt-in sheet is open', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        const expiresAt = Date.now() + 60_000
        mockEnsureOptIn.mockImplementation(async () => {
            vi.setSystemTime(expiresAt)
            return true
        })
        const { result } = renderHook(() =>
            useOnrampConfirm({
                ...defaultProps,
                selectedQuote: { ...meldQuote, expiresAt },
            }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })
        vi.useRealTimers()

        expect(mockCreateRampOrder).not.toHaveBeenCalled()
        expect(mockRefreshQuotes).toHaveBeenCalledTimes(1)
    })

    it.each(['quote_not_found', 'quote_already_used'])(
        'recovers from a %s refusal by re-quoting, not by a toast to retry',
        async backendCode => {
            mockCreateRampOrder.mockRejectedValueOnce(
                new PeraNetworkError('client', { status: 404, backendCode }),
            )
            const { result } = renderHook(() => useOnrampConfirm(defaultProps))

            await act(async () => {
                await result.current.handleConfirm()
            })

            expect(mockRefreshQuotes).toHaveBeenCalledTimes(1)
            expect(mockErrorToast).not.toHaveBeenCalled()
            expect(result.current.isConfirming).toBe(false)
        },
    )

    it("shows the app's own copy, not the backend's diagnostic, for a 5xx", async () => {
        mockCreateRampOrder.mockRejectedValueOnce(
            new PeraNetworkError('server', {
                status: 503,
                backendCode: 'upstream_unavailable',
                originalError: Object.assign(new Error('http'), {
                    data: {
                        error: 'Meld is unavailable, try again shortly',
                        code: 'upstream_unavailable',
                    },
                }),
            }),
        )
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockErrorToast).toHaveBeenCalledWith('', 'errors.general.body')
    })

    // Companion to the null case below: without this, "did not opt in" would
    // also pass for a fixture that never got that far.
    it('opts in and creates the order when the destination asset resolves', async () => {
        const { result } = renderHook(() =>
            useOnrampConfirm({ ...defaultProps, selectedPair: usdcPair }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).toHaveBeenCalledWith(
            expect.objectContaining({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                assetId: '31566704',
            }),
        )
        expect(mockCreateRampOrder).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            quoteId: 'm1',
        })
    })

    it("falls back to the form's address when the selected account was removed", async () => {
        mockStoredAccountAddress = null
        const { result } = renderHook(() =>
            useOnrampConfirm({ ...defaultProps, selectedPair: usdcPair }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).toHaveBeenCalledWith(
            expect.objectContaining({ address: 'ACCOUNT_ADDRESS' }),
        )
    })

    it('creates no order when the selected account changed since the quote was made', async () => {
        mockStoredAccountAddress = 'STORED_ADDRESS'
        const { result } = renderHook(() =>
            useOnrampConfirm({ ...defaultProps, selectedPair: usdcPair }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).not.toHaveBeenCalled()
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
    })

    it("bails out before opt-in when the destination isn't an asset of the network", async () => {
        mockNetwork = 'betanet'
        const { result } = renderHook(() =>
            useOnrampConfirm({ ...defaultProps, selectedPair: usdcPair }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).not.toHaveBeenCalled()
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
        expect(result.current.isConfirming).toBe(false)
    })

    it('does nothing without a valid source amount', async () => {
        const { result } = renderHook(() =>
            useOnrampConfirm({ ...defaultProps, sourceAmount: null }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockEnsureOptIn).not.toHaveBeenCalled()
        expect(mockCreateRampOrder).not.toHaveBeenCalled()
    })

    it('opens the Meld checkout URL in the system browser', async () => {
        mockCreateRampOrder.mockResolvedValueOnce({
            kind: 'meld',
            orderId: 'order-meld-1',
            checkoutUrl: 'https://widget.example.com/session',
        })
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(Linking.openURL).toHaveBeenCalledWith(
            'https://widget.example.com/session',
        )
    })

    it('refuses a Meld checkout URL that is not absolute https', async () => {
        mockCreateRampOrder.mockResolvedValueOnce({
            kind: 'meld',
            orderId: 'order-meld-1',
            checkoutUrl: 'algorand://ATTACKER?amount=1',
        })
        const { result } = renderHook(() => useOnrampConfirm(defaultProps))

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(Linking.openURL).not.toHaveBeenCalled()
    })

    it("remembers a deposit order's pay-in details and shows its review", async () => {
        mockCreateRampOrder.mockResolvedValueOnce({
            kind: 'xo',
            orderId: 'order-xo-1',
            deposit: { address: 'PAYIN', memo: '42' },
            expiresAt: null,
        })
        const onNavigateToHistory = vi.fn()
        const { result } = renderHook(() =>
            useOnrampConfirm({
                ...defaultProps,
                selectedPair: depositPair,
                selectedQuote: xoQuote,
                isMeld: false,
                onNavigateToHistory,
            }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        expect(mockRememberDepositInstructions).toHaveBeenCalledWith(
            'order-xo-1',
            { address: 'PAYIN', memo: '42' },
        )
        expect(Linking.openURL).not.toHaveBeenCalled()
        expect(onNavigateToHistory).toHaveBeenCalled()
    })

    it("shows the quote's amount in the review, not an edit made after it", async () => {
        mockCreateRampOrder.mockResolvedValueOnce({
            kind: 'xo',
            orderId: 'order-xo-2',
            deposit: { address: 'PAYIN', memo: null },
            expiresAt: null,
        })
        const { result } = renderHook(() =>
            useOnrampConfirm({
                ...defaultProps,
                selectedPair: depositPair,
                selectedQuote: { ...xoQuote, sourceAmount: new Decimal(1) },
                sourceAmount: new Decimal(2),
                isMeld: false,
            }),
        )

        await act(async () => {
            await result.current.handleConfirm()
        })

        const { contents } = mockRequestBottomSheet.mock.calls[0][0]
        expect(contents.props.item.sourceAmount).toEqual(new Decimal(1))
    })

    describe('the fund funnel', () => {
        const MELD_ORDER = {
            kind: 'meld',
            orderId: 'order-1',
            checkoutUrl: 'https://widget.example.com/session',
            optIn: null,
        }

        const confirm = async (
            props: Partial<Parameters<typeof useOnrampConfirm>[0]> = {},
        ) => {
            const { result } = renderHook(() =>
                useOnrampConfirm({ ...defaultProps, ...props }),
            )
            await act(async () => {
                await result.current.handleConfirm()
            })
        }

        const ended = () => ({
            blocked: mockRun.blocked.mock.calls.flat(),
            handedOff: mockRun.handedOff.mock.calls.flat(),
            failed: mockRun.failed.mock.calls.length,
        })

        it('starts at the tap and ends when the checkout opens', async () => {
            mockCreateRampOrder.mockResolvedValueOnce(MELD_ORDER)
            await confirm()

            expect(mockSubmitted).toHaveBeenCalledExactlyOnceWith(
                'algorand',
                meldQuote,
            )
            expect(ended()).toEqual({
                blocked: [],
                handedOff: ['order-1'],
                failed: 0,
            })
        })

        it('ends when the deposit details are shown, not when they close', async () => {
            mockCreateRampOrder.mockResolvedValueOnce({
                kind: 'xo',
                orderId: 'order-2',
                deposit: { address: 'PAYIN', memo: null },
                expiresAt: null,
                optIn: null,
            })
            mockRequestBottomSheet.mockImplementationOnce(async () => {
                expect(mockRun.handedOff).toHaveBeenCalledWith('order-2')
            })
            await confirm({
                selectedPair: depositPair,
                selectedQuote: xoQuote,
                isMeld: false,
            })

            expect(ended().handedOff).toEqual(['order-2'])
        })

        it('does not start without a valid amount', async () => {
            await confirm({ sourceAmount: null })

            expect(mockSubmitted).not.toHaveBeenCalled()
        })

        it.each<[string, () => void, Parameters<typeof confirm>[0]]>([
            [
                'cancelled',
                () => {
                    mockIsTermsAccepted = false
                },
                { selectedPair: depositPair, isMeld: false },
            ],
            [
                'unknown',
                () => {
                    mockStoredAccountAddress = 'STORED_ADDRESS'
                },
                {},
            ],
            [
                'quote_expired',
                () => {
                    mockIsQuoteOrdered = true
                },
                {},
            ],
            [
                'unavailable',
                () => {
                    mockNetwork = 'betanet'
                },
                { selectedPair: usdcPair },
            ],
            [
                'cancelled',
                () => mockEnsureOptIn.mockResolvedValueOnce(false),
                {},
            ],
            [
                'opt_in_failed',
                () => mockEnsureOptIn.mockRejectedValueOnce(new Error('x')),
                {},
            ],
            [
                'sponsor_unavailable',
                () =>
                    mockEnsureOptIn.mockRejectedValueOnce(
                        new RampSponsorUnavailableError(),
                    ),
                {},
            ],
            [
                'shared_account_unfunded',
                () =>
                    mockEnsureOptIn.mockRejectedValueOnce(
                        new RampSharedAccountUnfundedError(),
                    ),
                {},
            ],
            [
                'attestation',
                () =>
                    mockEnsureOptIn.mockRejectedValueOnce(
                        new RampAttestationRequiredError(),
                    ),
                {},
            ],
            [
                'quote_expired',
                () =>
                    mockCreateRampOrder.mockRejectedValueOnce(
                        new PeraNetworkError('client', {
                            status: 404,
                            backendCode: 'quote_not_found',
                        }),
                    ),
                {},
            ],
            [
                'unavailable',
                () =>
                    mockCreateRampOrder.mockResolvedValueOnce({
                        ...MELD_ORDER,
                        checkoutUrl: 'algorand://ATTACKER',
                    }),
                {},
            ],
        ])(
            'names a stop before the checkout: %s',
            async (reason, arrange, props) => {
                arrange()
                await confirm(props)

                expect(ended()).toEqual({
                    blocked: [reason],
                    handedOff: [],
                    failed: 0,
                })
            },
        )

        it('reports an order the router did not create as failed', async () => {
            mockCreateRampOrder.mockRejectedValueOnce(new Error('server'))
            await confirm()

            expect(ended()).toEqual({ blocked: [], handedOff: [], failed: 1 })
        })
    })

    describe('an order that still asks for an opt-in', () => {
        const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
        const optIn = {
            scope: MAINNET,
            address: 'ACCOUNT_ADDRESS',
            assetIds: ['31566704'],
        }
        const meldOrder = {
            kind: 'meld',
            orderId: 'order-meld-1',
            checkoutUrl: 'https://widget.example.com/session',
            optIn,
        }
        const xoOrder = {
            kind: 'xo',
            orderId: 'order-xo-1',
            deposit: { address: 'PAYIN', memo: null },
            expiresAt: null,
            optIn,
        }
        const xoProps = {
            ...defaultProps,
            selectedPair: depositPair,
            selectedQuote: xoQuote,
            isMeld: false,
        }
        const confirmWith = async (
            props: Parameters<typeof useOnrampConfirm>[0],
        ) => {
            const { result } = renderHook(() => useOnrampConfirm(props))
            await act(async () => {
                await result.current.handleConfirm()
            })
        }

        it("opts the order's account in before opening the checkout", async () => {
            mockCreateRampOrder.mockResolvedValueOnce(meldOrder)

            await confirmWith(defaultProps)

            expect(mockEnsureOptIn).toHaveBeenLastCalledWith({
                address: 'ACCOUNT_ADDRESS',
                scope: MAINNET,
                assetId: '31566704',
                confirm: expect.any(Function),
            })
            const optInAt = mockEnsureOptIn.mock.invocationCallOrder.at(-1)!
            const checkoutAt = vi.mocked(Linking.openURL).mock
                .invocationCallOrder[0]
            expect(optInAt).toBeLessThan(checkoutAt)
            expect(mockCancelRampOrder).not.toHaveBeenCalled()
        })

        it("opts the order's account in before showing the deposit address", async () => {
            mockCreateRampOrder.mockResolvedValueOnce(xoOrder)

            await confirmWith(xoProps)

            expect(mockEnsureOptIn).toHaveBeenCalledTimes(2)
            expect(
                mockEnsureOptIn.mock.invocationCallOrder.at(-1)!,
            ).toBeLessThan(
                mockRememberDepositInstructions.mock.invocationCallOrder[0],
            )
        })

        it.each([
            ['checkout', defaultProps, meldOrder],
            ['deposit address', xoProps, xoOrder],
        ])(
            'shows the opt-in error and no %s when the opt-in fails, and cancels the order',
            async (_next, props, order) => {
                mockCreateRampOrder.mockResolvedValueOnce(order)
                mockEnsureOptIn
                    .mockResolvedValueOnce(true)
                    .mockRejectedValueOnce(new RampSponsorUnavailableError())

                await confirmWith(props)

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'errors.fee_delegation.unavailable.title',
                    'errors.fee_delegation.unavailable.body',
                )
                expect(Linking.openURL).not.toHaveBeenCalled()
                expect(mockRememberDepositInstructions).not.toHaveBeenCalled()
                expect(mockCancelRampOrder).toHaveBeenCalledWith({
                    scope: MAINNET,
                    orderId: order.orderId,
                })
            },
        )

        it('cancels the order quietly when the user declines the opt-in', async () => {
            mockCreateRampOrder.mockResolvedValueOnce(meldOrder)
            mockEnsureOptIn
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(false)

            await confirmWith(defaultProps)

            expect(Linking.openURL).not.toHaveBeenCalled()
            expect(mockErrorToast).not.toHaveBeenCalled()
            expect(mockCancelRampOrder).toHaveBeenCalledWith({
                scope: MAINNET,
                orderId: 'order-meld-1',
            })
        })

        it('refuses an opt-in on another network', async () => {
            mockCreateRampOrder.mockResolvedValueOnce({
                ...meldOrder,
                optIn: {
                    ...optIn,
                    scope: { chainId: 'algorand', networkId: 'testnet' },
                },
            })

            await confirmWith(defaultProps)

            expect(mockEnsureOptIn).toHaveBeenCalledTimes(1)
            expect(Linking.openURL).not.toHaveBeenCalled()
            expect(mockErrorToast).toHaveBeenCalledWith(
                '',
                'errors.general.body',
            )
            expect(mockCancelRampOrder).toHaveBeenCalledWith({
                scope: MAINNET,
                orderId: 'order-meld-1',
            })
        })
    })
})
