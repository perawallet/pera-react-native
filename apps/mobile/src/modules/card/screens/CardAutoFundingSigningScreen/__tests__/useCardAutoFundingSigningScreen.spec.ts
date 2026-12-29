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

import { CALL_OUTCOMES, holdNextCall } from '@test-utils/heldCall'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { renderHook, act } from '@test-utils/render'
import { waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    AutoDrawDelegationRejectedError,
    AutoDrawProgramUnverifiedError,
    AutoDrawTealUnverifiedError,
    CardEscrowOtherNetworkError,
    FundingType,
    useCardStore,
} from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const {
    cardStoreState,
    accountsState,
    mockEnableAutoDraw,
    mockFinish,
    mockShowCardError,
    redirect,
    mockBlockHardwareBack,
} = vi.hoisted(() => ({
    cardStoreState: {
        connectedFundingSourceAddress: 'ADDR1' as string | null,
        escrowCardAddress: 'CARD1' as string | null,
    },
    accountsState: { accounts: [] as WalletAccount[] },
    mockEnableAutoDraw: vi.fn(),
    mockFinish: vi.fn(),
    mockShowCardError: vi.fn(),
    redirect: { isRedirecting: false },
    mockBlockHardwareBack: vi.fn(),
}))

vi.mock('@hooks/useBlockHardwareBack', () => ({
    useBlockHardwareBack: mockBlockHardwareBack,
}))

vi.mock('@perawallet/wallet-core-card', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-card')
    >('@perawallet/wallet-core-card')
    return {
        ...actual,
        useCardStore: Object.assign(
            (selector: (state: typeof cardStoreState) => unknown) =>
                selector(cardStoreState),
            actual.useCardStore,
        ),
    }
})

vi.mock('@perawallet/wallet-core-accounts', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-accounts')),
    useAllAccounts: () => accountsState.accounts,
}))

vi.mock('@modules/card/hooks', () => ({
    useAutoDrawSwitch: () => ({
        enableAutoDraw: mockEnableAutoDraw,
    }),
    useFinishCardCreation: () => ({ finish: mockFinish, ...redirect }),
    useCardErrorToast: () => mockShowCardError,
}))

import { useCardAutoFundingSigningScreen } from '../useCardAutoFundingSigningScreen'

const CONNECTED_ACCOUNT: WalletAccount = {
    id: 'a1',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: 'ADDR1', keyPairId: 'kp1' } },
} as WalletAccount

describe('useCardAutoFundingSigningScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        cardStoreState.connectedFundingSourceAddress = 'ADDR1'
        cardStoreState.escrowCardAddress = 'CARD1'
        // The network check reads the real store, not the selector above.
        useCardStore.setState({ escrowCardAddress: null })
        accountsState.accounts = [CONNECTED_ACCOUNT]
        mockEnableAutoDraw.mockResolvedValue(undefined)
        redirect.isRedirecting = false
    })

    it('approves: registers the LSig + enables on-chain, then finishes with Auto funding', async () => {
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() => expect(mockFinish).toHaveBeenCalled())
        expect(mockEnableAutoDraw).toHaveBeenCalledWith(
            CONNECTED_ACCOUNT,
            'CARD1',
        )
        expect(mockFinish).toHaveBeenCalledWith(FundingType.Auto, false)
    })

    it('signs nothing for a card recorded on another network', async () => {
        useCardStore.setState({
            escrowCardAddress: 'CARD1',
            escrowCardScopeKey: toScopeKey({
                chainId: 'algorand',
                networkId: 'testnet',
            }),
        })
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() =>
            expect(mockShowCardError).toHaveBeenCalledWith(
                expect.any(CardEscrowOtherNetworkError),
            ),
        )
        expect(mockEnableAutoDraw).not.toHaveBeenCalled()
        expect(mockFinish).not.toHaveBeenCalled()
    })

    it('surfaces a failure and lets the user retry', async () => {
        mockEnableAutoDraw.mockRejectedValueOnce(new Error('sign boom'))
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.error?.message).toBe('sign boom')
        expect(mockShowCardError).toHaveBeenCalled()
        expect(mockFinish).not.toHaveBeenCalled()

        mockEnableAutoDraw.mockResolvedValue(undefined)
        act(() => {
            result.current.handleApprove()
        })
        await waitFor(() => expect(mockFinish).toHaveBeenCalled())
        expect(mockFinish).toHaveBeenCalledWith(FundingType.Auto, false)
    })

    it('surfaces an error and resets pending state when required data is missing, instead of silently doing nothing', async () => {
        cardStoreState.escrowCardAddress = null
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        // Wait on isPending (the terminal condition, set in `finally` after
        // the awaited showError call) rather than error: asserting on error
        // alone races the `finally` block and can catch an intermediate
        // render where isPending is still true.
        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.error).not.toBeNull()
        expect(mockShowCardError).toHaveBeenCalled()
        expect(mockEnableAutoDraw).not.toHaveBeenCalled()
        expect(mockFinish).not.toHaveBeenCalled()
    })

    it('rejects: degrades to Manual funding without calling enableAutoDraw', () => {
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleReject()
        })
        act(() => {
            result.current.handleApprove()
        })

        expect(mockEnableAutoDraw).not.toHaveBeenCalled()
        expect(mockFinish).toHaveBeenCalledWith(FundingType.Manual, true)
    })

    it('degrades to Manual funding when the AutoDraw program fails verification', async () => {
        // An unverified program can never succeed on retry, so the generic
        // "please try again" error toast would strand the user here.
        mockEnableAutoDraw.mockRejectedValueOnce(
            new AutoDrawProgramUnverifiedError('mainnet'),
        )

        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() =>
            expect(mockFinish).toHaveBeenCalledWith(FundingType.Manual, true),
        )
        expect(mockShowCardError).not.toHaveBeenCalled()
        expect(result.current.error).toBeNull()
    })

    it('degrades to Manual funding when the bundled TEAL template fails its pin', async () => {
        mockEnableAutoDraw.mockRejectedValueOnce(
            new AutoDrawTealUnverifiedError(),
        )

        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() =>
            expect(mockFinish).toHaveBeenCalledWith(FundingType.Manual, true),
        )
        expect(mockShowCardError).not.toHaveBeenCalled()
        expect(result.current.error).toBeNull()
    })

    it('degrades to Manual funding when Baanx rejects the delegation', async () => {
        mockEnableAutoDraw.mockRejectedValueOnce(
            new AutoDrawDelegationRejectedError(
                'Card address is not a delegated wallet of the authenticated user',
            ),
        )

        const { result } = renderHook(() => useCardAutoFundingSigningScreen())

        act(() => {
            result.current.handleApprove()
        })

        await waitFor(() =>
            expect(mockFinish).toHaveBeenCalledWith(FundingType.Manual, true),
        )
        expect(mockShowCardError).not.toHaveBeenCalled()
        expect(result.current.error).toBeNull()
    })

    it.each(CALL_OUTCOMES.filter(([, failure]) => failure !== undefined))(
        'authorizes once for two taps, and takes another after one that %s',
        async (_outcome, failure) => {
            const held = holdNextCall(mockEnableAutoDraw)
            const { result } = renderHook(() =>
                useCardAutoFundingSigningScreen(),
            )

            act(() => {
                result.current.handleApprove()
                result.current.handleApprove()
            })

            expect(mockEnableAutoDraw).toHaveBeenCalledTimes(1)

            await act(async () => held.settle(failure))
            await act(async () => result.current.handleApprove())

            expect(mockEnableAutoDraw).toHaveBeenCalledTimes(2)
        },
    )

    it.each([
        ['succeeded', undefined, FundingType.Auto, false],
        [
            'degraded to Manual',
            new AutoDrawTealUnverifiedError(),
            FundingType.Manual,
            true,
        ],
    ])(
        'takes no further answer once authorization %s',
        async (_outcome, failure, fundingType, isDegraded) => {
            const held = holdNextCall(mockEnableAutoDraw)
            const { result } = renderHook(() =>
                useCardAutoFundingSigningScreen(),
            )
            act(() => {
                result.current.handleApprove()
                result.current.handleApprove()
            })
            await act(async () => held.settle(failure))

            await act(async () => result.current.handleApprove())
            act(() => result.current.handleReject())

            expect(result.current.isComplete).toBe(true)
            expect(mockEnableAutoDraw).toHaveBeenCalledTimes(1)
            expect(mockFinish).toHaveBeenCalledExactlyOnceWith(
                fundingType,
                isDegraded,
            )
        },
    )

    it('holds the Android back button while authorization is in flight', async () => {
        const held = holdNextCall(mockEnableAutoDraw)
        const { result } = renderHook(() => useCardAutoFundingSigningScreen())
        expect(mockBlockHardwareBack).toHaveBeenLastCalledWith(false)

        act(() => {
            result.current.handleApprove()
        })
        expect(mockBlockHardwareBack).toHaveBeenLastCalledWith(true)

        await act(async () => held.settle(new Error('sign boom')))
        expect(mockBlockHardwareBack).toHaveBeenLastCalledWith(false)
    })

    it('holds the Android back button until the redirect, and no longer', async () => {
        mockFinish.mockImplementationOnce(() => {
            redirect.isRedirecting = true
        })
        const { result, rerender } = renderHook(() =>
            useCardAutoFundingSigningScreen(),
        )

        await act(async () => result.current.handleApprove())
        expect(mockBlockHardwareBack).toHaveBeenLastCalledWith(true)

        // The screen stays mounted under the dashboard it redirects to.
        redirect.isRedirecting = false
        rerender()
        expect(result.current.isComplete).toBe(true)
        expect(mockBlockHardwareBack).toHaveBeenLastCalledWith(false)
    })

    it.each([
        ['approving', undefined, 'handleApprove'],
        [
            'degrading to Manual',
            new AutoDrawTealUnverifiedError(),
            'handleApprove',
        ],
        ['declining', undefined, 'handleReject'],
    ] as const)(
        'takes another answer when saving fails while %s',
        async (_case, signingFailure, answer) => {
            if (signingFailure) {
                mockEnableAutoDraw.mockRejectedValueOnce(signingFailure)
            }
            const saveError = new Error('disk full')
            mockFinish.mockImplementationOnce(() => {
                throw saveError
            })
            const { result } = renderHook(() =>
                useCardAutoFundingSigningScreen(),
            )

            await act(async () => result.current[answer]())

            expect(result.current.isComplete).toBe(false)
            expect(result.current.isPending).toBe(false)
            expect(result.current.error).toBe(saveError)
            expect(mockShowCardError).toHaveBeenCalledExactlyOnceWith(saveError)

            await act(async () => result.current[answer]())

            expect(result.current.isComplete).toBe(true)
        },
    )
})
