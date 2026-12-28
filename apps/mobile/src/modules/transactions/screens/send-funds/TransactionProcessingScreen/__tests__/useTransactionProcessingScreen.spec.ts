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
    act,
    createQueryClientWrapper,
    createTestQueryClient,
    renderHook,
    waitFor,
} from '@test-utils/render'
import { QueryObserver } from '@tanstack/react-query'
import { registerEthereumChain } from '@test-utils/chain-fixtures'
import { registerEthereumAccountsAdapter } from '@test-utils/ethereumAccountsAdapter'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setLateResultsAllowed } from '@perawallet/wallet-core-device'
import { Decimal } from 'decimal.js'
import {
    registerAlgorandAccountsAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import { useTransactionProcessingScreen } from '../useTransactionProcessingScreen'
import {
    SubmissionError,
    SignRequestProposedError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import { EvmError, EvmErrorCode } from '@perawallet/wallet-core-chain-ethereum'
import { algorandBroadcasterAdapter } from '@perawallet/wallet-core-chain-algorand/signing'
import {
    navigateToAccountHistory,
    navigateToInbox,
} from '@modules/deeplink/core'
import {
    useAccountChainStateStore,
    useAllAccounts,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import { assetKindOf } from '@perawallet/wallet-core-swaps'
import { ProposalOutcomeUnknownError } from '@perawallet/wallet-core-multisig'
import { BackHandler } from 'react-native'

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
    mockTrack,
    sendFundsState,
    sendScope,
} = vi.hoisted(() => ({
    mockExecute: vi.fn(),
    mockOnFinished: vi.fn(),
    mockRegisterTabResume: vi.fn(),
    mockClearTabResume: vi.fn(),
    mockCompleteTabResume: vi.fn(),
    mockTrack: vi.fn(),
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

vi.mock('@perawallet/wallet-core-swaps', () => ({
    assetKindOf: vi.fn(() => 'stablecoin'),
}))
vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-device')
    >()),
    track: mockTrack,
}))

vi.mock('@modules/deeplink/core', () => ({
    navigateToAccountHistory: vi.fn(),
    navigateToInbox: vi.fn(),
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

const renderScreen = (queryClient = createTestQueryClient()) =>
    renderHook(() => useTransactionProcessingScreen(), {
        wrapper: createQueryClientWrapper(queryClient),
    })

describe('useTransactionProcessingScreen', () => {
    beforeEach(() => {
        setLateResultsAllowed(true)
        registerEthereumChain()
        registerAlgorandAccountsAdapter()
        useAccountChainStateStore.getState().resetState()
        vi.clearAllMocks()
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

        renderScreen()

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

        renderScreen()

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

        const { result } = renderScreen()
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

        renderScreen()

        expect(mockRegisterTabResume).not.toHaveBeenCalled()
    })

    it('calls navigation.goBack and does not show an error toast when user cancels the signing overlay', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockShowToast).not.toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' }),
        )
    })

    it('hands a failed send to the submit-error haptic, but not a cancelled one', async () => {
        const failure = new Error('Network error')
        mockExecute.mockRejectedValueOnce(failure)

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockHandleSubmitError).toHaveBeenCalledWith(failure)
    })

    it('plays no transaction haptic when the user cancels the signing overlay', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockHandleSubmitError).not.toHaveBeenCalled()
    })

    it('shows an error toast and navigates back when execution fails with a non-cancel error', async () => {
        mockExecute.mockRejectedValueOnce(new Error('Network error'))

        renderScreen()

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

        renderScreen()

        await waitFor(() => expect(navigateToAccountHistory).toHaveBeenCalled())
        expect(mockOnFinished).toHaveBeenCalled()
        expect(mockGoBack).not.toHaveBeenCalled()
        // No bottom-sheet notifier: the sheet closes with the flow.
        expect(mockShowToast).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'error' }),
            undefined,
        )
        expect(mockTrack).toHaveBeenCalledWith('send_fail', {
            chain_id: 'ethereum',
            reason: 'unconfirmed',
        })
    })

    it('closes the send and opens History when an Algorand submit hits the signing ceiling', async () => {
        mockExecute.mockRejectedValueOnce(
            algorandBroadcasterAdapter.submitTimeoutError(120_000),
        )

        renderScreen()

        await waitFor(() => expect(mockShowToast).toHaveBeenCalled())
        expect(mockGoBack).not.toHaveBeenCalled()
        expect(mockOnFinished).toHaveBeenCalled()
        expect(navigateToAccountHistory).toHaveBeenCalled()
    })

    it('closes the send and opens the inbox when a shared-account request may already exist', async () => {
        mockExecute.mockRejectedValueOnce(new ProposalOutcomeUnknownError())

        renderScreen()

        await waitFor(() => expect(mockShowToast).toHaveBeenCalled())
        expect(mockGoBack).not.toHaveBeenCalled()
        expect(mockOnFinished).toHaveBeenCalled()
        expect(navigateToInbox).toHaveBeenCalled()
    })

    it('refreshes a still-fresh inbox before opening it when the reply to a proposal is lost', async () => {
        const queryClient = createTestQueryClient()
        const fetchInbox = vi
            .fn()
            .mockResolvedValueOnce([])
            .mockResolvedValue(['the new sign request'])
        const inbox = new QueryObserver(queryClient, {
            queryKey: ['notifications', 'inbox'],
            queryFn: fetchInbox,
            staleTime: 60_000,
        })
        const unsubscribe = inbox.subscribe(() => {})
        await waitFor(() => expect(inbox.getCurrentResult().data).toEqual([]))
        mockExecute.mockRejectedValueOnce(new ProposalOutcomeUnknownError())

        renderScreen(queryClient)

        await waitFor(() => expect(navigateToInbox).toHaveBeenCalled())
        await waitFor(() =>
            expect(inbox.getCurrentResult().data).toEqual([
                'the new sign request',
            ]),
        )
        unsubscribe()
    })

    it('returns to Confirm when the outcome is unknown but a node did answer', async () => {
        mockExecute.mockRejectedValueOnce(
            new SubmissionError(
                ['0xabc'],
                'unknown-outcome',
                new EvmError(EvmErrorCode.INSUFFICIENT_FUNDS),
            ),
        )

        renderScreen()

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

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(navigateToAccountHistory).not.toHaveBeenCalled()
        expect(mockOnFinished).not.toHaveBeenCalled()
    })

    it('reports a failed send with a listed reason, never the message', async () => {
        sendScope.chainId = 'ethereum'
        mockExecute.mockRejectedValueOnce(new Error('boom 0xSECRET'))

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockTrack.mock.calls).toEqual([
            ['send_fail', { chain_id: 'ethereum', reason: 'unknown' }],
        ])
    })

    it.each([
        ['completed', () => 'TX1'],
        [
            'failed',
            () => {
                throw new Error('x')
            },
        ],
    ])(
        'reports nothing for a send that %s after consent ended',
        async (_outcome, finish) => {
            mockExecute.mockImplementationOnce(async () => {
                setLateResultsAllowed(false)
                return finish()
            })

            renderScreen()

            await waitFor(() => expect(mockClearTabResume).toHaveBeenCalled())
            expect(mockTrack).not.toHaveBeenCalled()
        },
    )

    it('reports a cancelled signing as cancelled', async () => {
        mockExecute.mockRejectedValueOnce(new UserRejectedSigningError())

        renderScreen()

        await waitFor(() => expect(mockGoBack).toHaveBeenCalled())
        expect(mockTrack.mock.calls).toEqual([
            ['send_fail', { chain_id: 'algorand', reason: 'cancelled' }],
        ])
    })

    it('closes the send without an error once the request goes to co-signers', async () => {
        mockExecute.mockRejectedValueOnce(new SignRequestProposedError())

        renderScreen()

        await waitFor(() => expect(mockOnFinished).toHaveBeenCalledTimes(1))
        expect(mockGoBack).not.toHaveBeenCalled()
        expect(mockReplace).not.toHaveBeenCalled()
        expect(mockTrack).not.toHaveBeenCalled()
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

        const { result } = renderScreen()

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

        const { result } = renderScreen()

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

        renderScreen()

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
        const { rerender } = renderScreen()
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

        renderScreen()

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

        renderScreen()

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

        renderScreen()

        expect(mockExecute).toHaveBeenCalledWith({
            params: expect.objectContaining({
                sendMode: 'sendAssetInbox',
                assetInboxQuote,
            }),
        })
    })

    it('reports a completed send by the kind of its asset, with no amount or id', async () => {
        const group = { id: 'usdc' }
        Object.assign(sendFundsState, {
            selectedAssetId: '123',
            amount: new Decimal(5),
        })
        vi.mocked(useAssetsQuery).mockReturnValue({
            data: new Map([
                [
                    '123',
                    {
                        assetId: '123',
                        peraMetadata: { crossChainAssetGroup: group },
                    },
                ],
            ]),
        } as never)

        renderScreen()

        await waitFor(() =>
            expect(mockTrack.mock.calls).toEqual([
                [
                    'send_complete',
                    { chain_id: 'algorand', asset_in_kind: 'stablecoin' },
                ],
            ]),
        )
        expect(assetKindOf).toHaveBeenCalledWith({
            ref: expect.objectContaining({
                chainId: 'algorand',
                assetId: '123',
            }),
            crossChainAssetGroup: group,
        })
    })

    it('reports a non-Algorand send scope chain with the completed send', async () => {
        sendScope.chainId = 'ethereum'
        vi.mocked(useSelectedAccount).mockReturnValue({
            ...defaultSender,
            chains: { ethereum: { address: '0xTEST' } },
        } as never)

        renderScreen()

        await waitFor(() =>
            expect(mockTrack).toHaveBeenCalledWith(
                'send_complete',
                expect.objectContaining({
                    chain_id: 'ethereum',
                }),
            ),
        )
    })

    it('swallows the hardware back press while sending', () => {
        renderScreen()

        expect(BackHandler.addEventListener).toHaveBeenCalledWith(
            'hardwareBackPress',
            expect.any(Function),
        )
    })
})
