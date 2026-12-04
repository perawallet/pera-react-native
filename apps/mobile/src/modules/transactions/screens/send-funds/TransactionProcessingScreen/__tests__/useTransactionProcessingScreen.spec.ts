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

import { act, renderHook, waitFor } from '@test-utils/render'
import { registerEthereumChain } from '@test-utils/chain-fixtures'
import { registerEthereumAccountsAdapter } from '@test-utils/ethereumAccountsAdapter'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    registerAlgorandAccountsAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import { useTransactionProcessingScreen } from '../useTransactionProcessingScreen'
import {
    SubmissionError,
    UserRejectedSigningError,
    signingEventBus,
    type TransportResult,
} from '@perawallet/wallet-core-signing'
import { EvmError, EvmErrorCode } from '@perawallet/wallet-core-chain-ethereum'
import { navigateToAccountHistory } from '@modules/deeplink/core'
import {
    useAccountChainStateStore,
    useAllAccounts,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import { AppError } from '@perawallet/wallet-core-shared'
import { BackHandler } from 'react-native'
import { AnalyticsMetadataKey, TransactionsEvent } from '@analytics'

const mockGoBack = vi.fn()
const mockReplace = vi.fn()

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({
        goBack: mockGoBack,
        replace: mockReplace,
    }),
}))

vi.mock('@react-navigation/stack', () => ({}))

const { mockHandleSubmitError } = vi.hoisted(() => ({
    mockHandleSubmitError: vi.fn(),
}))

vi.mock('@hooks/useTransactionOutcomeHaptics', () => ({
    useTransactionOutcomeHaptics: () => ({
        handleSubmitError: mockHandleSubmitError,
    }),
}))
vi.mock('@perawallet/wallet-core-hardware-wallet', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-hardware-wallet')
    >()),
    ledgerAppNameFor: (chainId: string) =>
        chainId === 'ethereum' ? 'Ethereum' : 'Algorand',
}))

const {
    mockExecute,
    mockOnFinished,
    mockRegisterTabResume,
    mockClearTabResume,
    mockCompleteTabResume,
    mockTrackEvent,
    sendFundsState,
    sendScope,
} = vi.hoisted(() => ({
    mockExecute: vi.fn(),
    mockOnFinished: vi.fn(),
    mockRegisterTabResume: vi.fn(),
    mockClearTabResume: vi.fn(),
    mockCompleteTabResume: vi.fn(),
    mockTrackEvent: vi.fn(),
    sendFundsState: {
        selectedAssetId: '0' as string | undefined,
        amount: undefined as unknown,
        destination: 'dest-address' as string | undefined,
        note: undefined as string | undefined,
        sendMode: 'normal' as string,
        assetInboxQuote: undefined as unknown,
        isCloseAccount: false,
        confirmedMaxFee: undefined as unknown,
    },
    sendScope: { chainId: 'algorand', networkId: 'mainnet' },
}))

vi.mock('@analytics', async () => ({
    ...(await vi.importActual<object>('@analytics')),
    trackEvent: mockTrackEvent,
}))

vi.mock('@modules/deeplink/core', () => ({
    navigateToAccountHistory: vi.fn(),
}))

vi.mock('@utils/tabResumeIntent', () => ({
    registerTabResumeIntent: mockRegisterTabResume,
    clearTabResumeIntent: mockClearTabResume,
    completeTabResume: mockCompleteTabResume,
}))

// The shared mock drops interpolation; these specs assert which network the copy names.
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            params ? `${key}|${JSON.stringify(params)}` : key,
        currentLanguage: 'en',
        changeLanguage: () => undefined,
    }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useTransactionSendFlow: () => ({
        execute: mockExecute,
    }),
}))

const { mockShowToast } = vi.hoisted(() => ({
    mockShowToast: vi.fn(),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: mockShowToast }),
}))

vi.mock('@hooks/useNodeErrorMessage', () => ({
    useNodeErrorMessage: () => ({
        getMessage: (_err: unknown) => ({ title: 'Error', body: 'error body' }),
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useSelectedAccount: vi.fn(() => ({
            chains: { algorand: { address: 'test-address' } },
            name: 'Test',
            custody: { kind: 'local', seed: null },
        })),
        useAllAccounts: vi.fn(() => []),
        accountKindIdOf: vi.fn(() => 'standalone'),
        useAccountBalancesInvalidator: vi.fn(() => ({ invalidate: vi.fn() })),
        useAccountAssetBalanceQuery: vi.fn(() => ({ data: null })),
    }
})

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-assets')>()
    return {
        ...actual,
        useAssetsQuery: vi.fn(() => ({ data: new Map() })),
    }
})

vi.mock('@modules/transactions/hooks', () => ({
    useSendScope: () => sendScope,
    useSendFunds: () => ({ ...sendFundsState, onFinished: mockOnFinished }),
}))

const { mockRequestTransfer, mockOpenApprovals } = vi.hoisted(() => ({
    mockRequestTransfer: vi.fn(),
    mockOpenApprovals: vi.fn(),
}))

vi.mock('@modules/pq-enterprise', () => ({
    usePqeTransferRequest: () => ({
        requestTransfer: mockRequestTransfer,
        openApprovals: mockOpenApprovals,
    }),
}))

vi.mock('@components/core', () => ({
    bottomSheetNotifier: { current: null },
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...actual,
        logger: {
            debug: vi.fn(),
            info: vi.fn(),
            warn: vi.fn(),
            error: vi.fn(),
        },
    }
})

vi.mock('react-native', () => ({
    BackHandler: {
        addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
}))

const defaultSender = {
    chains: { algorand: { address: 'test-address' } },
    name: 'Test',
    custody: { kind: 'local', seed: null },
}

const testAsset = { id: '123', name: 'Test Asset' }

const fakeRequest = (id: string = 'req-1') =>
    ({ id, type: 'transactions' }) as never

const proposedResult = (
    overrides: Partial<Extract<TransportResult, { type: 'proposed' }>> = {},
): TransportResult => ({
    type: 'proposed',
    signRequestId: 'sr-1',
    status: 'pending',
    sourceType: 'local',
    ...overrides,
})

const publishProposed = (
    overrides?: Partial<Extract<TransportResult, { type: 'proposed' }>>,
    requestId: string = 'req-1',
) => {
    signingEventBus.publish({
        type: 'transport-result',
        request: fakeRequest(requestId),
        result: proposedResult(overrides),
    })
}

describe('useTransactionProcessingScreen', () => {
    beforeEach(() => {
        registerEthereumChain()
        registerAlgorandAccountsAdapter()
        useAccountChainStateStore.getState().resetState()
        vi.clearAllMocks()
        signingEventBus.__resetForTests()
        Object.assign(sendFundsState, {
            selectedAssetId: '0',
            amount: undefined,
            destination: 'dest-address',
            note: undefined,
            sendMode: 'normal',
            assetInboxQuote: undefined,
            isCloseAccount: false,
            confirmedMaxFee: undefined,
        })
        Object.assign(sendScope, { chainId: 'algorand', networkId: 'mainnet' })
        vi.mocked(useSelectedAccount).mockReturnValue(defaultSender as never)
        vi.mocked(useAllAccounts).mockReturnValue([])
        vi.mocked(useAssetsQuery).mockReturnValue({ data: new Map() } as never)
        mockExecute.mockResolvedValue('TXID')
    })

    it('registers the send to resume in a tab while it signs, and clears it once settled', async () => {
        sendFundsState.amount = new Decimal('1.25')
        sendFundsState.note = 'rent'
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderHook(() => useTransactionProcessingScreen())

        expect(mockRegisterTabResume).toHaveBeenCalledWith({
            flow: 'send',
            chainId: 'algorand',
            accountAddress: 'test-address',
            assetId: '0',
            destination: 'dest-address',
            amount: '1.25',
            note: 'rent',
        })
        await waitFor(() => expect(mockClearTabResume).toHaveBeenCalledOnce())
    })

    it('hands a sent transaction back to the popup with its success copy', async () => {
        mockExecute.mockResolvedValueOnce('TXID')

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() =>
            expect(mockReplace).toHaveBeenCalledWith('TransactionSuccess', {
                transactionId: 'TXID',
            }),
        )
        expect(mockCompleteTabResume).toHaveBeenCalledWith({
            title: 'send_funds.success.title',
            body: 'send_funds.success.subtitle|{"network":"Algorand"}',
        })
    })

    it('hands an EVM send back to the popup as submitted, not processed', async () => {
        registerEthereumAccountsAdapter()
        sendScope.chainId = 'ethereum'
        mockExecute.mockResolvedValueOnce('0xHASH')

        const { result } = renderHook(() => useTransactionProcessingScreen())
        await new Promise(resolve => setTimeout(resolve, 0))

        expect(result.current).toMatchObject({
            isAwaitingConfirmation: true,
            networkName: 'Ethereum',
        })
        expect(mockCompleteTabResume).toHaveBeenCalledWith({
            title: 'send_funds.success.pending_title',
            body: 'send_funds.success.pending_subtitle|{"network":"Ethereum"}',
        })
    })

    it('does not offer to resume closing an account', () => {
        sendFundsState.amount = new Decimal('1.25')
        sendFundsState.isCloseAccount = true
        mockExecute.mockReturnValue(new Promise(() => {}))

        renderHook(() => useTransactionProcessingScreen())

        expect(mockRegisterTabResume).not.toHaveBeenCalled()
    })

    it('calls navigation.goBack and does not show an error toast when user cancels the signing overlay', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockShowToast).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' }),
        )
    })

    it('hands a failed send to the submit-error haptic, but not a cancelled one', async () => {
        const failure = new Error('Network error')
        mockExecute.mockRejectedValueOnce(failure)

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockHandleSubmitError).toHaveBeenCalledWith(failure)
    })

    it('plays no transaction haptic when the user cancels the signing overlay', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockHandleSubmitError).not.toHaveBeenCalled()
    })

    it('shows an error toast and navigates back when execution fails with a non-cancel error', async () => {
        mockExecute.mockRejectedValueOnce(new Error('Network error'))

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' }),
            expect.anything(),
        )
    })

    it('closes the send and opens History when the broadcast got no answer, instead of returning to a Confirm that would send again', async () => {
        sendScope.chainId = 'ethereum'
        mockExecute.mockRejectedValueOnce(
            new SubmissionError(
                ['0xabc'],
                'unknown-outcome',
                new EvmError(EvmErrorCode.TIMEOUT),
                { isUnanswered: true },
            ),
        )

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(navigateToAccountHistory).toHaveBeenCalled())
        expect(mockOnFinished).toHaveBeenCalled()
        expect(mockGoBack).not.toHaveBeenCalled()
        // No bottom-sheet notifier: the sheet closes with the flow.
        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' }),
            undefined,
        )
        expect(mockTrackEvent).toHaveBeenCalledWith(
            TransactionsEvent.Failed,
            expect.objectContaining({
                [AnalyticsMetadataKey.ErrorCode]: 'evm.timeout',
                [AnalyticsMetadataKey.IsRetryable]: true,
            }),
        )
    })

    it('returns to Confirm when the outcome is unknown but a node did answer', async () => {
        mockExecute.mockRejectedValueOnce(
            new SubmissionError(
                ['0xabc'],
                'unknown-outcome',
                new EvmError(EvmErrorCode.INSUFFICIENT_FUNDS),
            ),
        )

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(navigateToAccountHistory).not.toHaveBeenCalled()
        expect(mockOnFinished).not.toHaveBeenCalled()
    })

    it('returns to Confirm when the node rejected the send', async () => {
        mockExecute.mockRejectedValueOnce(
            new SubmissionError(
                ['0xabc'],
                'rejected-by-node',
                new EvmError(EvmErrorCode.INSUFFICIENT_FUNDS),
            ),
        )

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(navigateToAccountHistory).not.toHaveBeenCalled()
        expect(mockOnFinished).not.toHaveBeenCalled()
    })

    it('records a failed send with its chain, declared code and retryability', async () => {
        sendScope.chainId = 'ethereum'
        mockExecute.mockRejectedValueOnce(
            new AppError('refused', {
                reportCode: 'test.refused',
                retryable: true,
            }),
        )

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockTrackEvent).toHaveBeenCalledWith(TransactionsEvent.Failed, {
            [AnalyticsMetadataKey.ChainId]: 'ethereum',
            [AnalyticsMetadataKey.ErrorCode]: 'test.refused',
            [AnalyticsMetadataKey.IsRetryable]: true,
        })
    })

    it('records an error with no declared code as unclassified and not retryable', async () => {
        mockExecute.mockRejectedValueOnce(new Error('boom'))

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockTrackEvent).toHaveBeenCalledWith(TransactionsEvent.Failed, {
            [AnalyticsMetadataKey.ChainId]: 'algorand',
            [AnalyticsMetadataKey.ErrorCode]: 'unclassified',
            [AnalyticsMetadataKey.IsRetryable]: false,
        })
    })

    it('does not record a cancelled signing as a failed send', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
            TransactionsEvent.Failed,
            expect.anything(),
        )
    })

    it('exits the send-funds flow via onFinished when a `proposed` transport-result event is published', () => {
        // execute() never settles for multisig propose; the hook must rely on
        // the signing event bus to know when to leave the screen.
        mockExecute.mockReturnValue(new Promise(() => {}))

        renderHook(() => useTransactionProcessingScreen())

        publishProposed()

        expect(mockOnFinished).toHaveBeenCalledTimes(1)
        expect(mockGoBack).not.toHaveBeenCalled()
        expect(mockReplace).not.toHaveBeenCalled()
    })

    it('does not call onFinished for non-proposed transport results', () => {
        mockExecute.mockReturnValue(new Promise(() => {}))

        renderHook(() => useTransactionProcessingScreen())

        signingEventBus.publish({
            type: 'transport-result',
            request: fakeRequest(),
            result: {
                type: 'submitted',
                txIds: ['tx-1'],
            } as TransportResult,
        })

        expect(mockOnFinished).not.toHaveBeenCalled()
    })

    it('only exits once even if multiple propose events arrive', () => {
        mockExecute.mockReturnValue(new Promise(() => {}))

        renderHook(() => useTransactionProcessingScreen())

        publishProposed()
        publishProposed(undefined, 'req-2')
        publishProposed(undefined, 'req-3')

        expect(mockOnFinished).toHaveBeenCalledTimes(1)
    })

    it('does not exit when a prior propose event was published before mount and no replay is requested', () => {
        // Simulates re-entering the send-funds flow with leftover bus state
        // from a prior in-session send.
        mockExecute.mockReturnValue(new Promise(() => {}))
        publishProposed()

        renderHook(() => useTransactionProcessingScreen())

        expect(mockOnFinished).not.toHaveBeenCalled()
    })

    it('derives hardware copy from the auth account for a rekeyed-to-Ledger sender', () => {
        // The device prompt comes from the AUTH account's Ledger — the
        // processing copy must match the machine-driven overlay.
        mockExecute.mockReturnValue(new Promise(() => {}))
        const sender = {
            chains: { algorand: { address: 'SRC' } },
            custody: { kind: 'watch' },
        }
        seedAuthority('SRC', 'LEDGER_AUTH')
        const ledgerAuth = {
            chains: { algorand: { address: 'LEDGER_AUTH' } },
            custody: {
                kind: 'hardware',
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'dev-1',
                    deviceName: 'Nano X',
                    transportType: 'ble',
                },
                accountIndex: 0,
            },
        }
        vi.mocked(useSelectedAccount).mockReturnValue(sender as never)
        vi.mocked(useAllAccounts).mockReturnValue([sender, ledgerAuth] as never)

        const { result } = renderHook(() => useTransactionProcessingScreen())

        expect(result.current.isHardwareSender).toBe(true)
        expect(result.current.hardwareDeviceName).toBe('Nano X')
        expect(result.current.ledgerAppName).toBe('Algorand')
    })

    it('keeps non-hardware copy for a plain local-key sender', () => {
        mockExecute.mockReturnValue(new Promise(() => {}))
        const sender = {
            chains: { algorand: { address: 'SRC', keyPairId: 'kp' } },
            custody: { kind: 'local', seed: null },
        }
        vi.mocked(useSelectedAccount).mockReturnValue(sender as never)
        vi.mocked(useAllAccounts).mockReturnValue([sender] as never)

        const { result } = renderHook(() => useTransactionProcessingScreen())

        expect(result.current.isHardwareSender).toBe(false)
        expect(result.current.hardwareDeviceName).toBeNull()
        expect(result.current.ledgerAppName).toBeNull()
    })
    it('passes the send form to the send flow', () => {
        Object.assign(sendFundsState, {
            selectedAssetId: '123',
            amount: new Decimal(5),
            destination: 'DEST_ADDRESS',
            note: 'Test note',
        })
        vi.mocked(useAssetsQuery).mockReturnValue({
            data: new Map([['123', testAsset]]),
        } as never)

        renderHook(() => useTransactionProcessingScreen())

        expect(mockExecute).toHaveBeenCalledWith({
            params: expect.objectContaining({
                sendMode: 'normal',
                sender: defaultSender,
                receiver: 'DEST_ADDRESS',
                asset: testAsset,
                amount: new Decimal(5),
                note: 'Test note',
                isCloseAccount: false,
                assetInboxQuote: undefined,
            }),
        })
    })

    // The mount-only submit effect is the whole reason this hook uses an empty
    // dependency array — a re-run is a duplicate send.
    it('submits exactly once across re-renders (regression)', async () => {
        const { rerender } = renderHook(() => useTransactionProcessingScreen())
        await act(async () => {
            rerender()
        })

        expect(mockExecute).toHaveBeenCalledTimes(1)
    })

    it('calls execute even when data is missing (delegates validation)', () => {
        vi.mocked(useSelectedAccount).mockReturnValue(null as never)
        Object.assign(sendFundsState, {
            selectedAssetId: undefined,
            destination: undefined,
        })

        renderHook(() => useTransactionProcessingScreen())

        expect(mockExecute).toHaveBeenCalledWith({
            params: expect.objectContaining({
                sendMode: 'normal',
                sender: null,
                receiver: undefined,
                asset: undefined,
                amount: undefined,
            }),
        })
    })

    it('builds the send within the max fee confirmed on the review', () => {
        const confirmedMaxFee = new Decimal('1000000')
        Object.assign(sendFundsState, { confirmedMaxFee })

        renderHook(() => useTransactionProcessingScreen())

        expect(mockExecute).toHaveBeenCalledWith({
            params: expect.objectContaining({ maxFee: confirmedMaxFee }),
        })
    })

    it('carries the inbox quote into an asset inbox send', () => {
        const assetInboxQuote = { opaque: true }
        Object.assign(sendFundsState, {
            sendMode: 'sendAssetInbox',
            assetInboxQuote,
        })

        renderHook(() => useTransactionProcessingScreen())

        expect(mockExecute).toHaveBeenCalledWith({
            params: expect.objectContaining({
                sendMode: 'sendAssetInbox',
                assetInboxQuote,
            }),
        })
    })

    it("reports the sender's account kind with the completed send", async () => {
        Object.assign(sendFundsState, {
            selectedAssetId: '123',
            amount: new Decimal(5),
        })

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() =>
            expect(mockTrackEvent).toHaveBeenCalledWith(
                TransactionsEvent.Complete,
                {
                    [AnalyticsMetadataKey.AssetId]: '123',
                    [AnalyticsMetadataKey.Amount]: 5,
                    [AnalyticsMetadataKey.TransactionId]: 'TXID',
                    [AnalyticsMetadataKey.AccountType]: 'standalone',
                    [AnalyticsMetadataKey.ChainId]: 'algorand',
                },
            ),
        )
    })

    it('reports a non-Algorand send scope chain with the completed send', async () => {
        sendScope.chainId = 'ethereum'
        vi.mocked(useSelectedAccount).mockReturnValue({
            ...defaultSender,
            chains: { ethereum: { address: '0xTEST' } },
        } as never)

        renderHook(() => useTransactionProcessingScreen())

        await waitFor(() =>
            expect(mockTrackEvent).toHaveBeenCalledWith(
                TransactionsEvent.Complete,
                expect.objectContaining({
                    [AnalyticsMetadataKey.ChainId]: 'ethereum',
                }),
            ),
        )
    })

    it('swallows the hardware back press while sending', () => {
        renderHook(() => useTransactionProcessingScreen())

        expect(BackHandler.addEventListener).toHaveBeenCalledWith(
            'hardwareBackPress',
            expect.any(Function),
        )
    })

    describe('from a PQ Enterprise account', () => {
        const custodied = {
            id: 'acc_pqe',
            name: 'Treasury',
            custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
            chains: { algorand: { address: 'PQE-ADDR' } },
        }

        beforeEach(() => {
            sendFundsState.amount = new Decimal('1')
            vi.mocked(useSelectedAccount).mockReturnValue(custodied as never)
            vi.mocked(useAssetsQuery).mockReturnValue({
                data: new Map([['0', { assetId: '0', decimals: 6 }]]),
            } as never)
        })

        it('requests the transfer from the workspace instead of signing, then opens its approvals', async () => {
            mockRequestTransfer.mockResolvedValue(true)

            renderHook(() => useTransactionProcessingScreen())

            await waitFor(() =>
                expect(mockOpenApprovals).toHaveBeenCalledWith('acc_pqe'),
            )
            expect(mockRequestTransfer).toHaveBeenCalledWith(
                expect.objectContaining({ destination: 'dest-address' }),
            )
            expect(mockOnFinished).toHaveBeenCalled()
            expect(mockExecute).not.toHaveBeenCalled()
        })

        it('returns to Confirm when the PIN is cancelled', async () => {
            mockRequestTransfer.mockResolvedValue(false)

            renderHook(() => useTransactionProcessingScreen())

            await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
            expect(mockOpenApprovals).not.toHaveBeenCalled()
        })

        it('shows the workspace refusing the request and returns to Confirm', async () => {
            mockRequestTransfer.mockRejectedValue(
                new Error('insufficient funds'),
            )

            renderHook(() => useTransactionProcessingScreen())

            await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
            expect(mockShowToast).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'error' }),
                expect.anything(),
            )
        })
    })
})
