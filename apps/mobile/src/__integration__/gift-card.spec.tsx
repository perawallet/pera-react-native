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

import { useEffect, useRef, type ReactNode } from 'react'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { http, HttpResponse } from 'msw'
import { QueryClientProvider } from '@tanstack/react-query'
import {
    act,
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'

import { server } from '@test-utils/msw-server'
import { createTestQueryClient } from '@test-utils/render'
import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    useAccountsStore,
    type AccountBalances,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { getPeraServicesConfig } from '@perawallet/wallet-core-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { usePreferences } from '@perawallet/wallet-core-settings'
import { useSigningRequest } from '@perawallet/wallet-core-signing'
import {
    mockAlgodAccountInformation,
    mockAlgodPendingTransaction,
    mockAlgodSendRawTransaction,
    mockAlgodStatus,
    mockAlgodTransactionParams,
} from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { BidaliAccountSelectionScreen } from '@modules/gift-card/screens/BidaliAccountSelectionScreen'
import { useBidali } from '@modules/gift-card/hooks/useBidali'
import { useBidaliTransport } from '@modules/gift-card/hooks/useBidaliTransport'
import { useGiftCardScope } from '@modules/gift-card/hooks/useGiftCardScope'
import { SigningOverlays } from '@modules/signing/shell'
import { UndeliveredReplyNotice } from '@modules/webview/components/UndeliveredReplyNotice'
import { useUndeliveredReplyStore } from '@modules/webview/hooks/useUndeliveredReplyStore'
import {
    claimReplyReceipt,
    createReplyReceipt,
    type ReplyReceipt,
} from '@modules/webview/utils/replyReceipts'

import { closestPressable, isElementDisabled } from '@test-utils/rnw'
import {
    ETHEREUM_CHAIN_ID,
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import {
    REVIEW_RECEIVER_ADDRESS,
    REVIEW_SIGNER_ADDRESS,
    seedAlgo25Signer,
} from '@test-utils/signing-review'
import { ALGO25_TEST_ADDRESS, HD_TEST_ADDRESS } from './__fixtures__/onboarding'
import { addressOf } from './__fixtures__/accounts'

const ACCOUNT_A: WalletAccount = {
    id: 'gift-card-a',
    custody: { kind: 'local', seed: null },
    chains: {
        algorand: {
            address: ALGO25_TEST_ADDRESS,
            keyPairId: 'gift-card-a-key',
        },
    },
    name: 'Spending',
}

const ACCOUNT_B: WalletAccount = {
    id: 'gift-card-b',
    custody: { kind: 'watch' },
    chains: { algorand: { address: HD_TEST_ADDRESS } },
    name: 'Vault',
}

const EVM_FIRST_ETH_ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

const EMPTY_BALANCES: AccountBalances = new Map()

vi.mock('@modules/webview/utils/replyReceipts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@modules/webview/utils/replyReceipts')
        >()
    return { ...actual, createReplyReceipt: vi.fn(actual.createReplyReceipt) }
})

/** Settles only once the receipt is claimed; a lost one reads false in the end. */
const expectReceiptClaimed = async () => {
    const receipt = vi.mocked(createReplyReceipt).mock.results.at(-1)
        ?.value as ReplyReceipt
    await expect(receipt.arrived).resolves.toBe(true)
    await act(async () => {})
}

const BRIDGE_TOKEN = 'bidali-integration-token'
vi.mock('@modules/webview', async importOriginal => ({
    ...(await importOriginal<object>()),
    generateBridgeToken: () => BRIDGE_TOKEN,
}))

const bidaliRPC = (method: string, params?: Record<string, unknown>) => ({
    jsonrpc: '2.0' as const,
    method,
    params,
    id: `bidali-${Date.now()}`,
    token: BRIDGE_TOKEN,
})

// Posted from the configured Bidali page, the frame the transport accepts.
const renderTransport = () =>
    renderHook(
        () => ({
            ...useBidaliTransport(ACCOUNT_A, EMPTY_BALANCES),
            frame: {
                securedConnection: false,
                sourceUrl: getPeraServicesConfig(useGiftCardScope(ACCOUNT_A))
                    .bidaliBaseUrl,
            },
        }),
        { wrapper: Wrapper },
    )

// The selection screen renders the account name inside AccountWithBalance
// wrapped in a PWTouchableOpacity (mocked as <button>) with no per-row
// testID — walk the DOM by name to find the row to tap.
const tapAccountRow = (accountName: string) => {
    const matches = screen.getAllByText((_, node) =>
        (node?.textContent ?? '').includes(accountName),
    )
    const leaf = matches.find(el => el.children.length === 0) ?? matches[0]
    const button = closestPressable(leaf)
    if (!button) {
        throw new Error(`Row not found for account "${accountName}"`)
    }
    fireEvent.click(button)
}

const WebViewProbe = () => <div data-testid='bidali-webview-screen' />

// useSigningRequest / useBidaliTransport pull in useSigningActorLifecycle,
// which calls useQueryClient — a QueryClientProvider must be present.
const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={createTestQueryClient()}>
        {children}
    </QueryClientProvider>
)

const drainSigningRequests = () => {
    const { result } = renderHook(() => useSigningRequest(), {
        wrapper: Wrapper,
    })
    for (const request of result.current.pendingSignRequests) {
        result.current.removeSignRequest(request)
    }
}

const getPendingSignRequests = () =>
    renderHook(() => useSigningRequest(), { wrapper: Wrapper }).result.current
        .pendingSignRequests

describe('Flow: Gift card (Bidali)', () => {
    beforeEach(() => {
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        renderHook(() => useBidali()).result.current.reset()
        drainSigningRequests()
    })

    afterEach(() => {
        useAccountsStore.getState().setAccounts([])
        drainSigningRequests()
        restoreAlgorandOnlyChains()
    })

    it('Given an account found active only on Ethereum, when the account-selection screen shows it, then its row shows the Algorand address that pays', async () => {
        registerEthereumChain()
        const evmFirst: WalletAccount = {
            id: 'gift-card-evm-first',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: {
                algorand: {
                    address: HD_TEST_ADDRESS,
                    keyPairId: 'gift-card-evm-first-algo',
                    enabledBy: 'created',
                },
                [ETHEREUM_CHAIN_ID]: {
                    address: EVM_FIRST_ETH_ADDRESS,
                    keyPairId: 'gift-card-evm-first-eth',
                    enabledBy: 'discovery',
                },
            },
            name: '',
        }
        useAccountsStore.getState().setAccounts([evmFirst])

        renderWithNavigation(
            BidaliAccountSelectionScreen,
            'BidaliAccountSelection',
        )

        await screen.findByText(
            (_, node) =>
                node?.children.length === 0 &&
                (node.textContent ?? '').startsWith(
                    HD_TEST_ADDRESS.slice(0, 4),
                ),
        )
        expect(
            screen.queryByText(
                (_, node) =>
                    node?.children.length === 0 &&
                    (node.textContent ?? '').startsWith(
                        EVM_FIRST_ETH_ADDRESS.slice(0, 6),
                    ),
            ),
        ).toBeNull()
    })

    it('Given two accounts on the Bidali account-selection screen, when the user taps one, then it is recorded as the selected Bidali account and the flow advances to the web view', async () => {
        useAccountsStore.getState().setAccounts([ACCOUNT_A, ACCOUNT_B])

        renderWithNavigation(
            BidaliAccountSelectionScreen,
            'BidaliAccountSelection',
            {
                additionalScreens: [
                    { name: 'BidaliWebView', component: WebViewProbe },
                ],
            },
        )

        tapAccountRow(ACCOUNT_B.name as string)

        await waitFor(() => {
            expect(screen.getByTestId('bidali-webview-screen')).toBeTruthy()
        })

        const { result } = renderHook(() => useBidali())
        expect(
            result.current.selectedAccount
                ? addressOf(result.current.selectedAccount)
                : undefined,
        ).toBe(addressOf(ACCOUNT_B))
    })

    it('Given a selected account, when a malformed Bidali payment request arrives (bad address), then no sign request is enqueued', async () => {
        const { result } = renderTransport()

        await act(async () => {
            result.current.handleMessage(
                bidaliRPC('bidaliPaymentRequest', {
                    address: 'not-a-valid-address',
                    amount: '1.5',
                    protocol: 'algorand',
                }),
                result.current.frame,
            )
        })

        expect(getPendingSignRequests()).toHaveLength(0)
    })

    it('Given a selected account, when a Bidali payment request uses an unsupported protocol, then no sign request is enqueued', async () => {
        const { result } = renderTransport()

        await act(async () => {
            result.current.handleMessage(
                bidaliRPC('bidaliPaymentRequest', {
                    address: HD_TEST_ADDRESS,
                    amount: '1.5',
                    protocol: 'bitcoin',
                }),
                result.current.frame,
            )
        })

        expect(getPendingSignRequests()).toHaveLength(0)
    })

    it.each([false, true])(
        'enqueues an ALGO payment from the verified Bidali frame (browser port: %s)',
        async isAuthenticatedFrame => {
            server.use(mockAlgodTransactionParams())

            const { result } = renderTransport()
            const request = bidaliRPC('bidaliPaymentRequest', {
                address: HD_TEST_ADDRESS,
                amount: '1.5',
                protocol: 'algorand',
            })

            await act(async () => {
                result.current.handleMessage(
                    {
                        ...request,
                        token: isAuthenticatedFrame ? undefined : request.token,
                    },
                    { ...result.current.frame, isAuthenticatedFrame },
                )
            })

            await waitFor(() => {
                const requests = getPendingSignRequests()
                expect(requests).toHaveLength(1)
                expect(requests[0].type).toBe('transactions')
                expect(requests[0].sourceType).toBe('gift-card')
            })
        },
    )
})

describe('Flow: Gift card (Bidali) payment approved after the checkout left', () => {
    const paymentSent = vi.fn()
    const paymentCancelled = vi.fn()

    const checkoutOrigin = (account: WalletAccount): string => {
        const { result } = renderHook(() => useGiftCardScope(account))
        return new URL(getPeraServicesConfig(result.current).bidaliBaseUrl)
            .origin
    }

    /** Mounts the checkout's bridge and asks it for a payment. */
    const askToPay = async ({
        pageOrigin,
        hasPageLeft,
    }: {
        pageOrigin?: string
        hasPageLeft?: () => boolean
    } = {}) => {
        const account = await seedAlgo25Signer()
        const origin = checkoutOrigin(account)
        const injectJavaScript = vi.fn((script: string) => {
            new Function('window', 'location', script)(
                {
                    bidaliProvider: { paymentSent, paymentCancelled },
                    ReactNativeWebView: {
                        postMessage: (message: string) =>
                            claimReplyReceipt(JSON.parse(message)),
                    },
                },
                { origin: pageOrigin ?? origin },
            )
        })
        const checkout: {
            current?: ReturnType<typeof useBidaliTransport>
        } = {}

        const Checkout = () => {
            const { setPreference } = usePreferences()
            const prepared = useRef(false)
            checkout.current = useBidaliTransport(account, EMPTY_BALANCES)
            checkout.current.webviewRef.current = {
                injectJavaScript,
            } as never
            useEffect(() => {
                if (prepared.current) return
                prepared.current = true
                setPreference('hasSeenTransactionRequestFAQ', true)
            }, [setPreference])
            return (
                <>
                    <SigningOverlays />
                    <UndeliveredReplyNotice />
                </>
            )
        }
        renderWithNavigation(Checkout, 'BidaliCheckoutHost')

        await act(async () => {
            checkout.current!.handleMessage(
                bidaliRPC('bidaliPaymentRequest', {
                    address: REVIEW_RECEIVER_ADDRESS,
                    amount: '1.5',
                    protocol: 'algorand',
                }),
                {
                    securedConnection: false,
                    sourceUrl: origin,
                    hasPageLeft,
                },
            )
        })
        await waitFor(
            () =>
                expect(
                    screen.getByTestId('signing-confirm-slide'),
                ).toBeTruthy(),
            { timeout: 10_000 },
        )
        return { injectJavaScript }
    }

    const submit = vi.fn()
    const nodeAnswers = (respond: () => Response) => {
        submit.mockImplementation(respond)
        server.use(http.post('*/v2/transactions', () => submit()))
    }

    const confirm = () =>
        fireEvent.click(screen.getByTestId('signing-confirm-slide'))

    const noticeShown = () =>
        waitFor(
            () =>
                expect(
                    screen.getByTestId('undelivered-reply-notice'),
                ).toBeTruthy(),
            { timeout: 30_000 },
        )

    /** The review sheet keeps a failed submission on screen until dismissed. */
    const dismissFailure = async () => {
        const done = await screen.findByTestId(
            'sign_request_failure_done',
            {},
            { timeout: 30_000 },
        )
        expect(screen.queryByTestId('undelivered-reply-notice')).toBeNull()
        fireEvent.click(done)
    }

    const expectText = (title: string, body: string) => {
        expect(
            screen.getByText(`common.webview.undelivered.${title}`),
        ).toBeTruthy()
        expect(
            screen.getByText(`common.webview.undelivered.${body}`),
        ).toBeTruthy()
    }

    beforeAll(setupTestDatabase)
    afterAll(teardownTestDatabase)

    beforeEach(async () => {
        drainSigningRequests()
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useUndeliveredReplyStore.getState().clearNotices()
        vi.clearAllMocks()
        vi.spyOn(getProvider().key.store, 'sign').mockResolvedValue(
            new Uint8Array(64).fill(7),
        )
        server.use(
            mockAlgodTransactionParams({ response: { fee: 1000 } }),
            mockAlgodAccountInformation({
                address: REVIEW_SIGNER_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            mockAlgodStatus({ response: { 'last-round': 100 } }),
            mockAlgodSendRawTransaction(),
        )
    })

    afterEach(() => {
        vi.restoreAllMocks()
        drainSigningRequests()
        useAccountsStore.getState().setAccounts([])
    })

    it('Given the checkout moved to another site, when the user confirms, then the payment is submitted once and the user is told it was sent', async () => {
        nodeAnswers(() => HttpResponse.json({ txId: 'TESTTXID' }))
        await askToPay({ pageOrigin: 'https://elsewhere.test' })

        confirm()

        await noticeShown()
        expectText('payment_sent_title', 'payment_sent_body')
        expect(submit).toHaveBeenCalledTimes(1)
        expect(paymentSent).not.toHaveBeenCalled()
        expect(getPendingSignRequests()).toHaveLength(0)
    }, 30_000)

    it('Given the checkout is still there, when the user confirms, then it is told and no notice is shown', async () => {
        nodeAnswers(() => HttpResponse.json({ txId: 'TESTTXID' }))
        await askToPay()

        confirm()

        await waitFor(() => expect(paymentSent).toHaveBeenCalledTimes(1), {
            timeout: 15_000,
        })
        await waitFor(() => {
            expect(screen.queryByTestId('sign-request-view')).toBeNull()
        })
        await expectReceiptClaimed()
        expect(useUndeliveredReplyStore.getState().notices).toEqual([])
        expect(screen.queryByTestId('undelivered-reply-notice')).toBeNull()
    }, 30_000)

    it('Given the checkout has left, when the node refuses the payment, then the notice says it did not go through', async () => {
        nodeAnswers(() =>
            HttpResponse.json(
                {
                    message:
                        'TransactionPool.Remember: transaction ABC: overspend',
                },
                { status: 400 },
            ),
        )
        let hasLeft = false
        await askToPay({ hasPageLeft: () => hasLeft })
        hasLeft = true

        confirm()
        await dismissFailure()

        await noticeShown()
        expectText('gift_card_gone_title', 'payment_failed_body')
        expect(submit).toHaveBeenCalled()
    }, 30_000)

    it('Given the checkout has left, when the submission gets no answer and the user leaves the review, then the notice does not say it was sent', async () => {
        nodeAnswers(() => HttpResponse.error())
        // Dropped from the pool, so the check that follows finds nothing.
        server.use(
            mockAlgodPendingTransaction({
                status: 200,
                response: { 'pool-error': 'overspend' },
            }),
        )
        let hasLeft = false
        await askToPay({ hasPageLeft: () => hasLeft })
        hasLeft = true

        confirm()
        // A retryable failure leaves the review up, and leaving it is what
        // hands the unknown outcome back to the checkout.
        const cancel = () => screen.getByText('common.cancel.label')
        await waitFor(
            () => {
                expect(submit).toHaveBeenCalled()
                expect(isElementDisabled(closestPressable(cancel())!)).toBe(
                    false,
                )
            },
            { timeout: 30_000 },
        )
        fireEvent.click(cancel())
        await noticeShown()

        expectText('gift_card_gone_title', 'payment_unknown_body')
        expect(
            screen.queryByText('common.webview.undelivered.payment_sent_body'),
        ).toBeNull()
        expect(paymentSent).not.toHaveBeenCalled()
        expect(submit).toHaveBeenCalledTimes(1)
    }, 30_000)
})
