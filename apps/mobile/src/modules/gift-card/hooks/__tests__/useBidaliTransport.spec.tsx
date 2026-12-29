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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { fixtureCodec } from '@packages/chain-contract/src/__tests__/testing'
import { renderHook, act } from '@testing-library/react'
import type {
    WalletAccount,
    AccountBalances,
} from '@perawallet/wallet-core-accounts'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import type { WebviewMessageSecurity } from '@modules/webview'
import {
    BIDALI_PAYMENT_CURRENCIES,
    useBidaliTransport,
} from '../useBidaliTransport'
import { useUndeliveredReplyStore } from '../../../webview/hooks/useUndeliveredReplyStore'

const mockAddSignRequest = vi.fn()
const { mockTrack } = vi.hoisted(() => ({ mockTrack: vi.fn() }))
// Mutable so the "fallback network" providerJS test below can switch away
// from mainnet without a new vi.mock factory.
let mockNetwork = 'mainnet'
let mockChainMode = 'live'
const mockBuildTransferTxs = vi.fn()
const mockWaitForConfirmation = vi.fn()
const mockIsPastApproval = vi.fn((_id: string) => true)

vi.mock('react-native', () => ({
    AppState: { currentState: 'active', addEventListener: vi.fn() },
    Linking: { openURL: vi.fn() },
    Platform: { OS: 'ios' },
}))

vi.mock('react-native-webview', () => ({ default: {} }))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: {
        bidaliApiKey: 'test-api-key',
        bidaliBaseUrl: 'https://commerce.bidali.com/dapp',
    },
    getPeraServicesConfig: () => ({
        bidaliApiKey: 'test-api-key',
        bidaliBaseUrl: 'https://commerce.bidali.com/dapp',
    }),
    getIframeOrigins: () => [
        'https://commerce.bidali.com',
        'https://giftcards.bidali.com',
    ],
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({
        chainId,
        networkId: mockNetwork,
    }),
    getSelectedScope: (chainId: string) => ({
        chainId,
        networkId: mockNetwork,
    }),
    useSelectedChainMode: () => mockChainMode,
}))

// The account's own chain, as useAccountScope resolves it.
vi.mock('../useGiftCardScope', () => ({
    useGiftCardScope: (account?: { chains: Record<string, unknown> }) => ({
        chainId:
            account && 'ethereum' in account.chains ? 'ethereum' : 'algorand',
        networkId: mockNetwork,
    }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    sendFlowChainAdapters: {
        get: () => ({ buildTransferTxs: mockBuildTransferTxs }),
    },
}))

const NATIVE_ASSET = vi.hoisted(() => ({ assetId: '0', decimals: 6 }))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useNativeAsset: () => NATIVE_ASSET,
    // Mirrors the real getKnownAssetId: `null` off the Pera-backed lane, so
    // getCurrencyInfo's `assetId === null` branch is reachable here.
    getKnownAssetId: (
        key: string,
        { networkId: network }: { networkId: string },
    ) => {
        if (key !== 'USDC') return null
        return { mainnet: '31566704', testnet: '10458941' }[network] ?? null
    },
}))

const { mockHasConsentHeld } = vi.hoisted(() => ({
    mockHasConsentHeld: vi.fn(() => true),
}))
vi.mock('@perawallet/wallet-core-device', () => ({
    track: mockTrack,
    watchConsent: () => mockHasConsentHeld,
}))

vi.mock('@utils/submitFailureReason', () => ({
    submitFailureReasonOf: () => 'network',
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    useSigningRequest: () => ({ addSignRequest: mockAddSignRequest }),
    isSignRequestPastApproval: (id: string) => mockIsPastApproval(id),
    isUnknownOutcomeError: (error: { classification?: string }) =>
        error.classification === 'unknown-outcome',
    broadcasterChainAdapters: {
        get: () => ({ waitForConfirmation: mockWaitForConfirmation }),
    },
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const { displayUnitsToBaseUnits } = await vi.importActual<
        typeof import('@packages/shared/src/utils/unit-conversion')
    >('@packages/shared/src/utils/unit-conversion')
    // Error classes in the import graph extend AppError at module load.
    const { AppError, ErrorCategory } = await vi.importActual<
        typeof import('@packages/shared/src/errors/base')
    >('@packages/shared/src/errors/base')
    return {
        AppError,
        ErrorCategory,
        generateOrderedUniqueId: () => 'test-id-123',
        bytesToHex: (bytes: Uint8Array) =>
            Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''),
        registerStore: vi.fn(),
        logger: {
            warn: vi.fn(),
            error: vi.fn(),
            info: vi.fn(),
            debug: vi.fn(),
        },
        displayUnitsToBaseUnits,
    }
})

vi.mock('@hooks/useLanguage')

const VALID_ADDRESS =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

const mockAccount: WalletAccount = {
    id: 'bidali-transport-account',
    chains: {
        algorand: { address: VALID_ADDRESS, keyPairId: 'test-key-pair-id' },
    },
    name: 'Test',
    custody: { kind: 'local', seed: null },
}

const emptyBalances: AccountBalances = new Map()

const BRIDGE_TOKEN = 'bidali-test-token'
vi.mock('@modules/webview', async importOriginal => ({
    ...(await importOriginal<object>()),
    generateBridgeToken: () => BRIDGE_TOKEN,
}))

// Bidali's commerce host redirects to this twin, which then posts the messages.
const FROM_BIDALI = {
    securedConnection: false,
    sourceUrl: 'https://giftcards.bidali.com/checkout',
}

const bidaliRPC = (method: string, params?: Record<string, unknown>) => ({
    jsonrpc: '2.0' as const,
    method,
    params,
    id: 'bidali-1234',
    token: BRIDGE_TOKEN,
})

// Stands in for the Algorand codec, which the unit registry lacks.
beforeEach(() => {
    addressCodecs.register({
        ...fixtureCodec,
        chainId: ALGORAND_CHAIN_ID,
        isValid: address => /^[A-Z2-7]{58}$/.test(address),
    })
})

afterEach(() => {
    addressCodecs.reset()
})

describe('useBidaliTransport', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockNetwork = 'mainnet'
        mockChainMode = 'live'
        mockBuildTransferTxs.mockResolvedValue([{ fake: 'txn' }])
        mockHasConsentHeld.mockReturnValue(true)
        mockIsPastApproval.mockReturnValue(true)
        useUndeliveredReplyStore.getState().clearNotices()
    })

    // -- providerJS --------------------------------------------------------

    describe('providerJS', () => {
        it('includes the API key and bidaliProvider object', () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            expect(result.current.providerJS).toContain('key: "test-api-key"')
            expect(result.current.providerJS).toContain('window.bidaliProvider')
        })

        it('exposes the key, currencies and balances on the page when run', () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            const fakeWindow: {
                bidaliProvider?: Record<string, unknown>
                ReactNativeWebView: { postMessage: (data: string) => void }
                top?: unknown
                location: { origin: string }
            } = {
                location: { origin: new URL(FROM_BIDALI.sourceUrl).origin },
                ReactNativeWebView: { postMessage: vi.fn() },
            }
            fakeWindow.top = fakeWindow

            new Function('window', result.current.providerJS)(fakeWindow)

            expect(fakeWindow.bidaliProvider?.key).toBe('test-api-key')
            expect(fakeWindow.bidaliProvider?.paymentCurrencies).toEqual(
                BIDALI_PAYMENT_CURRENCIES,
            )
            expect(fakeWindow.bidaliProvider?.balances).toEqual({
                algorand: '0',
                usdcalgorand: '0',
            })
            const openUrl = fakeWindow.bidaliProvider?.openUrl
            if (typeof openUrl !== 'function')
                throw new Error('Bidali provider did not install')
            openUrl('https://example.com/receipt')
            expect(
                fakeWindow.ReactNativeWebView.postMessage,
            ).toHaveBeenCalledWith(
                expect.stringContaining(`"token":"${BRIDGE_TOKEN}"`),
            )
        })

        it('includes supported currencies', () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            expect(result.current.providerJS).toContain('"algorand"')
            expect(result.current.providerJS).toContain('"usdcalgorand"')
        })

        it('selects the usdcalgorand balance key in live mode', () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )

            expect(result.current.providerJS).toContain('"usdcalgorand":')
            expect(result.current.providerJS).not.toContain(
                '"testusdcalgorand":',
            )
        })

        // Custom has no Bidali catalogue of its own, so developer-override must
        // select the same testusdcalgorand balance key as the default test network.
        it('selects the testusdcalgorand balance key in developer-override mode', () => {
            mockNetwork = 'custom'
            mockChainMode = 'developer-override'

            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )

            expect(result.current.providerJS).toContain('"testusdcalgorand":')
            expect(result.current.providerJS).not.toContain('"usdcalgorand":')
        })
    })

    // -- Message routing ---------------------------------------------------

    describe('handleMessage', () => {
        it('requires a main-frame token even for a trusted URL', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )

            await act(async () =>
                result.current.handleMessage(
                    {
                        ...bidaliRPC('openUrl', {
                            url: 'https://example.com/receipt',
                        }),
                        token: undefined,
                    },
                    FROM_BIDALI,
                ),
            )

            expect(Linking.openURL).not.toHaveBeenCalled()
        })

        // The bridge token is the first gate; the posting frame's origin is
        // the second, so a token-bearing message from outside Bidali still drops.
        it('drops a payment request posted by a frame outside Bidali', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )

            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    {
                        securedConnection: false,
                        sourceUrl: 'https://evil.example/',
                    },
                ),
            )

            expect(mockBuildTransferTxs).not.toHaveBeenCalled()
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })

        it('ignores non-RPC messages', () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() => result.current.handleMessage('garbage', FROM_BIDALI))
            act(() => result.current.handleMessage(null, FROM_BIDALI))
            act(() =>
                result.current.handleMessage({ random: true }, FROM_BIDALI),
            )
            act(() =>
                result.current.handleMessage(
                    {
                        jsonrpc: '2.0',
                        method: 'x',
                        id: 'not-bidali',
                    },
                    FROM_BIDALI,
                ),
            )
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })

        it('ignores messages without params', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest'),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: message missing params',
                expect.anything(),
            )
        })

        it('warns on unknown methods', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('unknownMethod', { foo: 'bar' }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: unknown method',
                expect.objectContaining({ method: 'unknownMethod' }),
            )
        })
    })

    // -- Payment request validation ----------------------------------------

    describe('bidaliPaymentRequest validation', () => {
        it('rejects when no account is selected', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(undefined, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: no selected account',
            )
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })

        it('rejects invalid address', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: 'not-valid',
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid param',
                expect.anything(),
            )
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })

        it('rejects missing address', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid param',
                expect.anything(),
            )
        })

        it('rejects non-string amount', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: 123,
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid param',
                expect.anything(),
            )
        })

        it('rejects zero amount', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '0',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid amount',
                expect.anything(),
            )
        })

        it('rejects negative amount', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '-5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid amount',
                expect.anything(),
            )
        })

        it('rejects NaN amount', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: 'not-a-number',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: invalid amount',
                expect.anything(),
            )
        })

        it('rejects unsupported protocol', async () => {
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1.5',
                        protocol: 'bitcoin',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: unsupported protocol',
                expect.anything(),
            )
        })
    })

    // -- Payment request: transaction building ------------------------------

    describe('bidaliPaymentRequest transaction building', () => {
        it('builds an ALGO payment and submits a sign request', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(mockBuildTransferTxs).toHaveBeenCalledWith({
                scope: { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' },
                sender: VALID_ADDRESS,
                receiver: VALID_ADDRESS,
                assetId: '0',
                amount: 1_500_000n,
                note: undefined,
                allowFeeReview: true,
            })
            expect(mockAddSignRequest).not.toHaveBeenCalledWith(
                expect.objectContaining({ chainId: expect.anything() }),
            )
            expect(mockAddSignRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'transactions',
                    transport: 'network',
                    txs: [{ fake: 'txn' }],
                    sourceMetadata: expect.objectContaining({
                        name: 'giftCard.signing.source_name',
                        description: 'giftCard.signing.source_description',
                    }),
                }),
            )
        })

        it("builds the payment on an Ethereum account's own chain", async () => {
            addressCodecs.register({
                ...fixtureCodec,
                chainId: 'ethereum',
                isValid: address => address.startsWith('0x'),
            })
            const ethereumAccount: WalletAccount = {
                id: 'bidali-ethereum-account',
                chains: { ethereum: { address: '0xSENDER', keyPairId: 'kp' } },
                name: 'Eth',
                custody: { kind: 'local', seed: null },
            }
            const { result } = renderHook(() =>
                useBidaliTransport(ethereumAccount, emptyBalances),
            )

            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: '0xRECEIVER',
                        amount: '1.5',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )

            expect(mockBuildTransferTxs).toHaveBeenCalledWith(
                expect.objectContaining({
                    scope: { chainId: 'ethereum', networkId: 'mainnet' },
                    sender: '0xSENDER',
                    receiver: '0xRECEIVER',
                }),
            )
        })

        it('builds a USDC asset transfer for usdcalgorand protocol', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '10',
                        protocol: 'usdcalgorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(mockBuildTransferTxs).toHaveBeenCalledTimes(1)
            expect(mockBuildTransferTxs).toHaveBeenCalledWith(
                expect.objectContaining({
                    sender: VALID_ADDRESS,
                    receiver: VALID_ADDRESS,
                    assetId: '31566704',
                    amount: 10_000_000n,
                }),
            )
            expect(mockAddSignRequest).toHaveBeenCalled()
        })

        it('refuses a USDC transfer on a network with no known USDC id', async () => {
            // getCurrencyInfo returns null there, which the caller already
            // treats as an unsupported protocol — no transfer is composed
            // against another chain's asset id.
            mockNetwork = 'betanet'
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '10',
                        protocol: 'usdcalgorand',
                    }),
                    FROM_BIDALI,
                ),
            )

            expect(mockBuildTransferTxs).not.toHaveBeenCalled()
            expect(mockAddSignRequest).not.toHaveBeenCalled()
            expect(logger.warn).toHaveBeenCalledWith(
                'Bidali: unsupported protocol',
                expect.anything(),
            )
        })

        const requestTestUsdc = async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '10',
                        protocol: 'testusdcalgorand',
                    }),
                    FROM_BIDALI,
                ),
            )
        }

        it('takes the test USDC protocol on a test network', async () => {
            mockNetwork = 'testnet'

            await requestTestUsdc()

            expect(mockBuildTransferTxs).toHaveBeenCalledWith(
                expect.objectContaining({ assetId: '10458941' }),
            )
        })

        it('refuses the test USDC protocol on mainnet, where it would spend real USDC', async () => {
            await requestTestUsdc()

            expect(mockBuildTransferTxs).not.toHaveBeenCalled()
            expect(mockAddSignRequest).not.toHaveBeenCalled()
            expect(mockTrack).toHaveBeenCalledWith('gift_card_fail', {
                reason: 'invalid',
            })
        })

        it('passes extraId as note when provided', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1',
                        protocol: 'algorand',
                        extraId: 'bidali-charge-123',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(mockBuildTransferTxs).toHaveBeenCalledWith(
                expect.objectContaining({ note: 'bidali-charge-123' }),
            )
        })

        it('omits note when extraId is empty string', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1',
                        protocol: 'algorand',
                        extraId: '',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(mockBuildTransferTxs).toHaveBeenCalledWith(
                expect.objectContaining({ note: undefined }),
            )
        })

        const requestPayment = async (
            handleMessage: ReturnType<
                typeof useBidaliTransport
            >['handleMessage'],
            amount = '1.5',
        ) =>
            act(async () =>
                handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount,
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )

        it('reports a payment once its review is queued', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await requestPayment(result.current.handleMessage)

            expect(mockTrack.mock.calls).toEqual([
                ['gift_card_confirm', { chain_id: 'algorand' }],
            ])
        })

        it('reports no payment the wallet refused to queue', async () => {
            mockAddSignRequest.mockImplementationOnce(() => {
                throw new Error('too many')
            })
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await requestPayment(result.current.handleMessage)

            expect(mockTrack.mock.calls).toEqual([
                ['gift_card_fail', { reason: 'network' }],
            ])
        })

        it('reports nothing when consent ended while the payment was built', async () => {
            mockHasConsentHeld.mockReturnValue(false)
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await requestPayment(result.current.handleMessage)

            expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
            expect(mockTrack).not.toHaveBeenCalled()
        })

        it('reports a page repeating a bad request once', async () => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await requestPayment(result.current.handleMessage, '-1')
            await requestPayment(result.current.handleMessage, '-1')

            expect(mockTrack.mock.calls).toEqual([
                ['gift_card_fail', { reason: 'invalid' }],
            ])
        })

        it('sends paymentCancelled when transaction build fails', async () => {
            mockBuildTransferTxs.mockRejectedValueOnce(
                new Error('network error'),
            )
            const { logger } = await import('@perawallet/wallet-core-shared')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(logger.error).toHaveBeenCalledWith(
                'Bidali: failed to build transaction',
                expect.anything(),
            )
            expect(mockAddSignRequest).not.toHaveBeenCalled()
        })
    })

    // -- Payment request: outcome -------------------------------------------

    describe('bidaliPaymentRequest outcome', () => {
        const queuePayment = async (
            security: WebviewMessageSecurity = FROM_BIDALI,
        ) => {
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            const injectJavaScript = vi.fn()
            result.current.webviewRef.current = { injectJavaScript } as never
            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1',
                        protocol: 'algorand',
                    }),
                    security,
                ),
            )
            const request = mockAddSignRequest.mock.calls[0]![0] as {
                approve: () => Promise<void>
                reject: () => Promise<void>
                error: (error: Error) => Promise<void>
            }
            return { request, injectJavaScript }
        }
        const unknownOutcome = (txIds: string[]) =>
            Object.assign(new Error('no answer'), {
                classification: 'unknown-outcome',
                txIds,
            })

        it('reports the payment as cancelled when it definitely failed', async () => {
            const { request, injectJavaScript } = await queuePayment()

            await request.error(new Error('refused'))

            expect(injectJavaScript).toHaveBeenCalledExactlyOnceWith(
                expect.stringContaining('paymentCancelled'),
            )
        })

        it('reports a payment of unknown outcome as sent once the chain confirms it', async () => {
            mockWaitForConfirmation.mockResolvedValue(undefined)
            const { request, injectJavaScript } = await queuePayment()

            await request.error(unknownOutcome(['TX1']))

            expect(mockWaitForConfirmation).toHaveBeenCalledWith(
                { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' },
                ['TX1'],
            )
            expect(injectJavaScript).toHaveBeenCalledExactlyOnceWith(
                expect.stringContaining('paymentSent'),
            )
        })

        it.each([
            ['the chain never shows it', ['TX1']],
            ['its id is unknown', []],
        ])('leaves the checkout waiting when %s', async (_case, txIds) => {
            mockWaitForConfirmation.mockRejectedValue(new Error('not found'))
            const { request, injectJavaScript } = await queuePayment()

            await request.error(unknownOutcome(txIds))

            // Only the script asking after the page, which calls nothing.
            expect(
                eventsOn(injectJavaScript, 'https://giftcards.bidali.com'),
            ).toEqual([])
        })

        /** The provider callbacks a page on `origin` sees. */
        const eventsOn = (
            inject: ReturnType<typeof vi.fn>,
            origin: string,
        ): string[] => {
            const events: string[] = []
            const window = {
                bidaliProvider: {
                    paymentSent: () => events.push('paymentSent'),
                    paymentCancelled: () => events.push('paymentCancelled'),
                },
                ReactNativeWebView: { postMessage: () => {} },
            }
            for (const [script] of inject.mock.calls) {
                new Function('window', 'location', String(script))(window, {
                    origin,
                })
            }
            return events
        }

        type Request = Awaited<ReturnType<typeof queuePayment>>['request']

        const OUTCOMES: [string, string, (request: Request) => unknown][] = [
            ['approve', 'paymentSent', r => r.approve()],
            ['reject', 'paymentCancelled', r => r.reject()],
            ['error', 'paymentCancelled', r => r.error(new Error('refused'))],
        ]

        // The page asked from the `giftcards.` origin while the config names
        // `commerce.`, so the event follows the asker, not the config.
        it.each(OUTCOMES)(
            'tells only the origin that asked about %s',
            async (_name, event, settle) => {
                const { request, injectJavaScript } = await queuePayment()

                await settle(request)

                expect(
                    eventsOn(injectJavaScript, 'https://giftcards.bidali.com'),
                ).toEqual([event])
                expect(
                    eventsOn(injectJavaScript, 'https://commerce.bidali.com'),
                ).toEqual([])
            },
        )

        it.each(OUTCOMES)(
            'settles %s without throwing once the checkout page is gone',
            async (_name, _event, settle) => {
                let hasLeft = false
                const { request, injectJavaScript } = await queuePayment({
                    ...FROM_BIDALI,
                    hasPageLeft: () => hasLeft,
                })
                hasLeft = true

                await expect(settle(request)).resolves.not.toThrow()

                expect(injectJavaScript).not.toHaveBeenCalled()
                expect(mockAddSignRequest).toHaveBeenCalledTimes(1)
                expect(mockTrack.mock.calls).toEqual([
                    ['gift_card_confirm', { chain_id: 'algorand' }],
                ])
            },
        )

        describe('when the checkout page cannot be told', () => {
            const notices = () => useUndeliveredReplyStore.getState().notices

            /** A queued payment whose page is gone by the time it settles. */
            const queueOnPageThatLeaves = async () => {
                let hasLeft = false
                const queued = await queuePayment({
                    ...FROM_BIDALI,
                    hasPageLeft: () => hasLeft,
                })
                hasLeft = true
                return queued
            }

            const settle = async (run: () => unknown) =>
                act(async () => {
                    await run()
                })

            it.each<[string, string, (request: Request) => unknown]>([
                ['approval', 'paymentSent', r => r.approve()],
                [
                    'a known failure',
                    'paymentFailed',
                    r => r.error(new Error('refused')),
                ],
                [
                    'an unknown outcome with no id',
                    'paymentUnknown',
                    r => r.error(unknownOutcome([])),
                ],
            ])(
                'raises a notice for %s as %s, behind the review sheet',
                async (_name, kind, run) => {
                    const { request } = await queueOnPageThatLeaves()

                    await settle(() => run(request))

                    expect(notices()).toEqual([
                        {
                            id: expect.any(String),
                            kind,
                            reviewSheetId: 'test-id-123',
                        },
                    ])
                },
            )

            it.each([
                ['confirmed later', 'paymentSent', true],
                ['never confirmed', 'paymentUnknown', false],
            ])(
                'says what the chain said for an unknown payment %s',
                async (_name, kind, isConfirmed) => {
                    if (isConfirmed) {
                        mockWaitForConfirmation.mockResolvedValue(undefined)
                    } else {
                        mockWaitForConfirmation.mockRejectedValue(
                            new Error('not found'),
                        )
                    }
                    const { request } = await queueOnPageThatLeaves()

                    await settle(() => request.error(unknownOutcome(['TX1'])))

                    expect(notices()).toEqual([
                        expect.objectContaining({ kind }),
                    ])
                },
            )

            it('raises none for a rejection, where a failure that can be retried ends', async () => {
                const { request } = await queueOnPageThatLeaves()

                await settle(() => request.reject())

                expect(notices()).toEqual([])
            })

            it('raises none for a failure before the payment was approved', async () => {
                mockIsPastApproval.mockReturnValue(false)
                const { request } = await queueOnPageThatLeaves()

                await settle(() => request.error(new Error('invalid group')))

                expect(mockIsPastApproval).toHaveBeenCalledWith('test-id-123')
                expect(notices()).toEqual([])
            })

            it('raises none when the payment could not be built', async () => {
                mockBuildTransferTxs.mockRejectedValueOnce(new Error('offline'))
                const { result } = renderHook(() =>
                    useBidaliTransport(mockAccount, emptyBalances),
                )

                await settle(() =>
                    result.current.handleMessage(
                        bidaliRPC('bidaliPaymentRequest', {
                            address: VALID_ADDRESS,
                            amount: '1',
                            protocol: 'algorand',
                        }),
                        { ...FROM_BIDALI, hasPageLeft: () => true },
                    ),
                )

                expect(notices()).toEqual([])
            })

            it('raises one when the error handler runs twice', async () => {
                const { request } = await queueOnPageThatLeaves()

                await settle(() => request.error(new Error('refused')))
                await settle(() => request.error(new Error('refused')))

                expect(notices()).toHaveLength(1)
            })

            it('completes the approval and still reports when the send throws', async () => {
                const { request, injectJavaScript } = await queuePayment()
                injectJavaScript.mockImplementation(() => {
                    throw new Error('webview gone')
                })

                await settle(() =>
                    expect(request.approve()).resolves.toBeUndefined(),
                )

                expect(notices()).toEqual([
                    expect.objectContaining({ kind: 'paymentSent' }),
                ])
            })

            it.each<[string, (request: Request) => Promise<void>]>([
                ['reject', r => r.reject()],
                ['error', r => r.error(new Error('refused'))],
            ])('does not fail %s when the send throws', async (_name, run) => {
                mockIsPastApproval.mockReturnValue(false)
                const { request, injectJavaScript } = await queuePayment()
                injectJavaScript.mockImplementation(() => {
                    throw new Error('webview gone')
                })

                await settle(() =>
                    expect(run(request)).resolves.toBeUndefined(),
                )

                expect(notices()).toEqual([])
            })
        })

        it('tells the asker when the payment could not be built', async () => {
            mockBuildTransferTxs.mockRejectedValueOnce(new Error('offline'))
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            const injectJavaScript = vi.fn()
            result.current.webviewRef.current = { injectJavaScript } as never

            await act(async () =>
                result.current.handleMessage(
                    bidaliRPC('bidaliPaymentRequest', {
                        address: VALID_ADDRESS,
                        amount: '1',
                        protocol: 'algorand',
                    }),
                    FROM_BIDALI,
                ),
            )

            expect(
                eventsOn(injectJavaScript, 'https://giftcards.bidali.com'),
            ).toEqual(['paymentCancelled'])
        })
    })

    // -- openUrl -----------------------------------------------------------

    describe('openUrl', () => {
        it('opens a valid https URL', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', {
                        url: 'https://example.com/gift-card',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).toHaveBeenCalledWith(
                'https://example.com/gift-card',
            )
        })

        it('opens a valid http URL', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', { url: 'http://example.com' }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).toHaveBeenCalledWith('http://example.com')
        })

        it('rejects javascript: scheme', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', {
                        url: 'javascript:alert(1)',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).not.toHaveBeenCalled()
        })

        it('rejects data: scheme', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', {
                        url: 'data:text/html,<h1>hi</h1>',
                    }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).not.toHaveBeenCalled()
        })

        it('rejects empty url', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', { url: '' }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).not.toHaveBeenCalled()
        })

        it('rejects non-string url', async () => {
            const { Linking } = await import('react-native')
            const { result } = renderHook(() =>
                useBidaliTransport(mockAccount, emptyBalances),
            )
            act(() =>
                result.current.handleMessage(
                    bidaliRPC('openUrl', { url: 12_345 }),
                    FROM_BIDALI,
                ),
            )
            expect(Linking.openURL).not.toHaveBeenCalled()
        })
    })
})
