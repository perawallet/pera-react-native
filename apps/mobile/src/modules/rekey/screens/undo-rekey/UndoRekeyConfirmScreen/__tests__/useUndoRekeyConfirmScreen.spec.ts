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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useUndoRekeyConfirmScreen } from '../useUndoRekeyConfirmScreen'
import {
    useAccountChainStateStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    registerAlgorandAccountsAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import { holdKeys, loseHeldKeys } from '@test-utils/heldKeys'
import { QuantumDowngradeWarningSheet } from '@modules/rekey/components/QuantumDowngradeWarningSheet'

const mockNavigate = vi.fn()

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
        goBack: vi.fn(),
    }),
}))

const mockErrorToast = vi.fn()
const mockHaptics = vi.hoisted(() => ({ warning: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: mockErrorToast,
    }),
}))

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({
        showError: mockShowError,
    }),
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string) => key,
    }),
}))

vi.mock('@react-navigation/native', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@react-navigation/native')>()
    return {
        ...actual,
        useRoute: () => ({
            params: { sourceAddress: 'SRC' },
        }),
    }
})

vi.mock('@modules/webview', () => ({
    useWebView: () => ({ pushWebView: vi.fn() }),
}))

const SOURCE_CHAINS: WalletAccount['chains'] = {
    algorand: { address: 'SRC', keyPairId: 'src-key' },
}

const mockSourceAccount = {
    chains: SOURCE_CHAINS,
    name: 'Source',
    custody: { kind: 'local', seed: null } as WalletAccount['custody'],
}
let mockHasSource = true
const mockAuthAccount = {
    chains: { algorand: { address: 'AUTH', keyPairId: 'co-key' } },
    name: 'Auth',
    custody: { kind: 'local', seed: null } as WalletAccount['custody'],
}

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useFindAccountByAddress: (address: string) => {
            if (address === 'SRC') {
                return mockHasSource ? mockSourceAccount : undefined
            }
            if (address === 'AUTH') return mockAuthAccount
            return undefined
        },
        useAllAccounts: () => [mockSourceAccount, mockAuthAccount],
    }
})

const mockSubmitAsync = vi.fn()
let mockIsUnderfunded = false
vi.mock('@perawallet/wallet-core-transactions', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-transactions')
    >()),
    useSubmitDelegationMutation: () => ({
        submitAsync: mockSubmitAsync,
        isPending: false,
    }),
    useDelegationTransactionFeeQuery: () => ({
        fee: new Decimal('0.001'),
        isPending: false,
    }),
    useDelegationFeePreflight: () => ({ isUnderfunded: mockIsUnderfunded }),
}))

const mockRequestBottomSheet = vi.fn()
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

// Capture the handler registered with useSigningEvent so tests can simulate a
// signing event firing on the bus.
let capturedSigningHandler: ((event: unknown) => void) | null = null
vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-signing')
    >()),
    useSigningEvent: (
        _predicate: unknown,
        handler: (event: unknown) => void,
    ) => {
        capturedSigningHandler = handler
    },
}))

describe('useUndoRekeyConfirmScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockHasSource = true
        registerAlgorandAccountsAdapter()
        useAccountChainStateStore.getState().resetState()
        holdKeys('src-key', 'co-key')
        seedAuthority('SRC', 'AUTH')
        mockSourceAccount.custody = { kind: 'local', seed: null }
        mockSourceAccount.chains = SOURCE_CHAINS
        mockAuthAccount.custody = { kind: 'local', seed: null }
        mockSubmitAsync.mockReset()
        mockRequestBottomSheet.mockReset()
        mockHaptics.warning.mockClear()
        capturedSigningHandler = null
        mockIsUnderfunded = false
    })

    it('resolves the account holding the source authority', () => {
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        expect(result.current.currentAuth).toBe(mockAuthAccount)
    })

    it('has no current auth when the source account is gone', () => {
        mockHasSource = false

        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        expect(result.current.currentAuth).toBeNull()
    })

    it('returns feeAlgos from the rekey transaction fee query', () => {
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        expect(result.current.feeAlgos).toBeInstanceOf(Decimal)
        expect(result.current.feeAlgos?.toString()).toBe('0.001')
    })

    it('handleConfirmPress always requests the warning sheet (no preview-rekey branch)', async () => {
        mockRequestBottomSheet.mockReturnValueOnce(new Promise(() => {}))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
        expect(mockHaptics.warning).toHaveBeenCalledTimes(1)
        expect(mockSubmitAsync).not.toHaveBeenCalled()
    })

    it('a second tap while the flow is in flight is a no-op (no second sheet, one submission)', async () => {
        mockRequestBottomSheet.mockResolvedValue(true)
        mockSubmitAsync.mockReturnValue(new Promise(() => {}))

        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            void result.current.handleConfirmPress()
            void result.current.handleConfirmPress()
        })

        expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
        expect(mockSubmitAsync).toHaveBeenCalledTimes(1)
    })

    it('submits with source.address as rekey-to address and navigates on success when confirmed', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(true)
        mockSubmitAsync.mockResolvedValueOnce(undefined)
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        await waitFor(() => {
            expect(mockSubmitAsync).toHaveBeenCalledWith({
                sourceAddress: 'SRC',
                authorityAddress: 'SRC',
            })
        })
        expect(mockNavigate).toHaveBeenCalledWith('UndoRekey', {
            screen: 'UndoRekeySuccess',
            params: { sourceAddress: 'SRC' },
        })
    })

    it('warns that a quantum authority is given up before submitting', async () => {
        mockAuthAccount.custody = { kind: 'local', seed: 'quantum' }
        mockRequestBottomSheet
            .mockResolvedValueOnce(true)
            .mockResolvedValueOnce(false)
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        expect(mockRequestBottomSheet).toHaveBeenCalledTimes(2)
        expect(mockRequestBottomSheet.mock.calls[1][0].contents.type).toBe(
            QuantumDowngradeWarningSheet,
        )
        expect(mockSubmitAsync).not.toHaveBeenCalled()
    })

    it('does not submit once the account already signs for itself', async () => {
        seedAuthority('SRC', null)
        mockRequestBottomSheet.mockResolvedValue(true)
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        expect(mockSubmitAsync).not.toHaveBeenCalled()
        expect(mockShowError).toHaveBeenCalled()
    })

    it('hands off to the pending-signatures flow on multisig propose without showing success', async () => {
        // Undoing the rekey of a shared account is a multisig propose:
        // submitAsync never resolves (it surfaces via the 'proposed' signing
        // event). The flow must exit to Home for the pending-signatures sheet
        // to take over, not hang or show the success screen.
        mockRequestBottomSheet.mockResolvedValueOnce(true)
        mockSubmitAsync.mockReturnValueOnce(new Promise(() => {}))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        await waitFor(() => expect(mockSubmitAsync).toHaveBeenCalled())

        act(() => {
            capturedSigningHandler?.({
                type: 'transport-result',
                result: {
                    type: 'proposed',
                    signRequestId: 'sr-1',
                    status: 'pending',
                    sourceType: 'local',
                },
            })
        })

        expect(mockNavigate).toHaveBeenCalledWith('TabBar', { screen: 'Home' })
        expect(mockNavigate).not.toHaveBeenCalledWith(
            'UndoRekey',
            expect.objectContaining({ screen: 'UndoRekeySuccess' }),
        )
    })

    it('does not submit when the warning sheet resolves with false', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(false)
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        expect(mockSubmitAsync).not.toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('uses the regular warning variant when the source will retain auth', async () => {
        mockRequestBottomSheet.mockReturnValueOnce(new Promise(() => {}))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        const { contents } = mockRequestBottomSheet.mock.calls[0][0]
        expect(contents.props.copy.titleKey).toBe('rekey.undo.warning.title')
        expect(contents.props.confirmVariant).toBe('primary')
    })

    it('uses the destructive no-auth warning variant when the source will become no-auth', async () => {
        mockSourceAccount.custody = { kind: 'watch' }
        mockSourceAccount.chains = { algorand: { address: 'SRC' } }
        mockRequestBottomSheet.mockReturnValueOnce(new Promise(() => {}))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        const { contents } = mockRequestBottomSheet.mock.calls[0][0]
        expect(contents.props.copy.titleKey).toBe(
            'rekey.undo.no_auth_warning.title',
        )
        expect(contents.props.confirmVariant).toBe('destructive')
    })

    it('uses the destructive no-auth warning when the own key of the source is gone', async () => {
        loseHeldKeys()
        mockRequestBottomSheet.mockReturnValueOnce(new Promise(() => {}))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        const { contents } = mockRequestBottomSheet.mock.calls[0][0]
        expect(contents.props.copy.titleKey).toBe(
            'rekey.undo.no_auth_warning.title',
        )
        expect(contents.props.confirmVariant).toBe('destructive')
    })

    it.each([
        ['a held co-signer can sign', () => {}, 'rekey.undo.warning.title'],
        [
            'its only held co-signer lost its key',
            loseHeldKeys,
            'rekey.undo.no_auth_warning.title',
        ],
    ])(
        'warns about a shared source when %s',
        async (_name, arrange, titleKey) => {
            mockSourceAccount.custody = { kind: 'multisig' }
            mockSourceAccount.chains = {
                algorand: {
                    address: 'SRC',
                    native: {
                        family: 'algorand',
                        multisig: {
                            version: 1,
                            threshold: 2,
                            addresses: ['AUTH', 'OTHER'],
                        },
                    },
                },
            }
            arrange()
            mockRequestBottomSheet.mockReturnValueOnce(new Promise(() => {}))
            const { result } = renderHook(() => useUndoRekeyConfirmScreen())

            await act(async () => {
                result.current.handleConfirmPress()
            })

            const { contents } = mockRequestBottomSheet.mock.calls[0][0]
            expect(contents.props.copy.titleKey).toBe(titleKey)
        },
    )

    it('shows the user-rejected toast and does not navigate when the signer cancels', async () => {
        const { DelegationError } =
            await import('@perawallet/wallet-core-transactions')
        mockRequestBottomSheet.mockResolvedValueOnce(true)
        mockSubmitAsync.mockRejectedValueOnce(
            new DelegationError('user_rejected'),
        )
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        await waitFor(() => {
            expect(mockErrorToast).toHaveBeenCalledWith(
                'rekey.signing.user_rejected_title',
                'rekey.signing.user_rejected_body',
            )
        })
        expect(mockShowError).not.toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('exposes the underfunded state and blocks handleConfirmPress when underfunded', async () => {
        mockIsUnderfunded = true
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        expect(result.current.isUnderfunded).toBe(true)

        await act(async () => {
            result.current.handleConfirmPress()
        })

        expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        expect(mockHaptics.warning).not.toHaveBeenCalled()
        expect(mockSubmitAsync).not.toHaveBeenCalled()
    })

    it('calls showError and does not navigate on generic errors', async () => {
        mockRequestBottomSheet.mockResolvedValueOnce(true)
        mockSubmitAsync.mockRejectedValueOnce(new Error('boom'))
        const { result } = renderHook(() => useUndoRekeyConfirmScreen())

        await act(async () => {
            result.current.handleConfirmPress()
        })

        await waitFor(() => {
            expect(mockShowError).toHaveBeenCalled()
        })
        expect(mockNavigate).not.toHaveBeenCalled()
    })
})
