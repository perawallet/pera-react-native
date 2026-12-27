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

import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    AddressMismatchError,
    DuplicateAccountError,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useMultisigInvitationNameScreen } from '../useMultisigInvitationNameScreen'
import type { MultisigInvitationParam } from '../../../routes/types'
import { registerAlgorandAccountsAdapter } from '@test-utils/algorandAccountsAdapter'

const mockMutateAsync = vi.fn()
const mockAddSharedAccount = vi.fn()
const mockEnsureAccountsWritable = vi.fn()
const mockShowError = vi.fn()
const mockSetSelectedAccountId = vi.fn()
const mockSetShouldPlayConfetti = vi.fn()
const mockErrorToast = vi.fn()
const mockSuccessToast = vi.fn()
const mockPopToTop = vi.fn()
const mockAddListener = vi.fn(
    (_event: string, _listener: (e: { preventDefault: () => void }) => void) =>
        vi.fn(),
)
const mockSetOptions = vi.fn()
const mockUseAllAccounts = vi.fn((): WalletAccount[] => [])
const mockUseDeviceID = vi.fn(() => 'device-id')

const invitation: MultisigInvitationParam = {
    customId: 'invite-1',
    createdAt: '2025-01-15T00:00:00.000Z',
    address: 'MSIG_ADDR',
    version: 1,
    threshold: 2,
    participantAddresses: ['ADDR1', 'ADDR2', 'ADDR3'],
}

const mockNavigation = {
    addListener: mockAddListener,
    setOptions: mockSetOptions,
    popToTop: mockPopToTop,
}

vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return {
        ...actual,
        useNavigation: () => mockNavigation,
        useRoute: () => ({ params: { invitation } }),
    }
})

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
}))

vi.mock('@perawallet/wallet-core-accounts', async () => {
    const actual = await vi.importActual<object>(
        '@perawallet/wallet-core-accounts',
    )
    return {
        ...actual,
        useAllAccounts: () => mockUseAllAccounts(),
        ensureAccountsWritable: () => mockEnsureAccountsWritable(),
        addSharedAccount: (_scope: unknown, account: unknown) =>
            mockAddSharedAccount(account),
        useSelectedAccountId: () => ({
            selectedAccountId: null,
            setSelectedAccountId: mockSetSelectedAccountId,
        }),
    }
})

vi.mock('@modules/onboarding/hooks', () => ({
    useShouldPlayConfetti: () => ({
        shouldPlayConfetti: false,
        setShouldPlayConfetti: mockSetShouldPlayConfetti,
    }),
}))

vi.mock(
    '@perawallet/wallet-core-chain-algorand/blockchain',
    async importOriginal => ({
        ...(await importOriginal<
            typeof import('@perawallet/wallet-core-chain-algorand/blockchain')
        >()),
    }),
)

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    logEvent: vi.fn(),
    useDeploymentDeviceID: () => mockUseDeviceID(),
}))

vi.mock('@perawallet/wallet-core-messages', () => ({
    useDeleteMultisigInvitationMutation: () => ({
        mutateAsync: mockMutateAsync,
    }),
}))

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: mockErrorToast,
        successToast: mockSuccessToast,
        showToast: vi.fn(),
    }),
}))

vi.mock('react-i18next', async () => {
    const actual = await vi.importActual<object>('react-i18next')
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, opts?: Record<string, unknown>) => {
                if (opts) return `${key}:${JSON.stringify(opts)}`
                return key
            },
            i18n: { changeLanguage: vi.fn(), language: 'en' },
        }),
    }
})

describe('useMultisigInvitationNameScreen', () => {
    beforeEach(() => {
        registerAlgorandAccountsAdapter()
        vi.clearAllMocks()
        mockUseAllAccounts.mockReturnValue([])
        mockUseDeviceID.mockReturnValue('device-id')
        mockMutateAsync.mockResolvedValue(undefined)
        mockAddListener.mockReturnValue(vi.fn())
        mockAddSharedAccount.mockReturnValue({ id: 'saved' })
        mockEnsureAccountsWritable.mockResolvedValue(undefined)
    })

    it('initializes with auto-numbered default name (#1) when no shared accounts exist', () => {
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        expect(result.current.accountName).toBe('Shared Account #1')
        expect(result.current.isSaving).toBe(false)
    })

    it('handleNameChange updates the name', () => {
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        act(() => {
            result.current.handleNameChange('My Shared Wallet')
        })

        expect(result.current.accountName).toBe('My Shared Wallet')
    })

    it('numbers one past the highest shared account number, leaving gaps', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                chains: {
                    algorand: {
                        address: 'M1',
                        native: {
                            family: 'algorand',
                            multisig: {
                                threshold: 2,
                                addresses: ['A', 'B'],
                                version: 1,
                            },
                        },
                    },
                },
                name: 'Shared Account #3',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        expect(result.current.accountName).toBe('Shared Account #4')
        expect(result.current.isNameTaken).toBe(false)
        expect(result.current.nameError).toBeUndefined()
        expect(result.current.isFinishDisabled).toBe(false)
    })

    it('reads a taken number regardless of case', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                chains: {
                    algorand: {
                        address: 'M1',
                        native: {
                            family: 'algorand',
                            multisig: {
                                threshold: 2,
                                addresses: ['A', 'B'],
                                version: 1,
                            },
                        },
                    },
                },
                name: 'Shared Account #1',
                custody: { kind: 'multisig' },
            } as WalletAccount,
            {
                chains: {
                    algorand: {
                        address: 'M2',
                        native: {
                            family: 'algorand',
                            multisig: {
                                threshold: 2,
                                addresses: ['C', 'D'],
                                version: 1,
                            },
                        },
                    },
                },
                name: 'shared account #2',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        expect(result.current.accountName).toBe('Shared Account #3')
        expect(result.current.isNameTaken).toBe(false)
    })

    it('fires isNameTaken when user types a colliding name (case-insensitive, trimmed)', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                chains: { algorand: { address: 'A' } },
                name: 'My Wallet',
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        act(() => {
            result.current.handleNameChange('  my wallet  ')
        })

        expect(result.current.isNameTaken).toBe(true)
        expect(result.current.nameError).toBe('account_info.name_taken')
        expect(result.current.isFinishDisabled).toBe(true)
    })

    it('excludes the invitation account itself from the count and the taken set (post-save re-render)', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                chains: {
                    algorand: {
                        address: invitation.address,
                        native: {
                            family: 'algorand',
                            multisig: {
                                threshold: invitation.threshold,
                                addresses: invitation.participantAddresses,
                                version: 1,
                            },
                        },
                    },
                },
                id: 'invitation-account',
                name: 'Shared Account #1',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        expect(result.current.accountName).toBe('Shared Account #1')
        expect(result.current.isNameTaken).toBe(false)
        expect(result.current.nameError).toBeUndefined()
        expect(result.current.isFinishDisabled).toBe(false)
    })

    it('isFinishDisabled is true when name is empty or whitespace', () => {
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        act(() => {
            result.current.handleNameChange('   ')
        })

        expect(result.current.isFinishDisabled).toBe(true)
    })

    it('saves the account, then deletes the invitation, selects the account and leaves', async () => {
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockAddSharedAccount).toHaveBeenCalledWith({
            name: 'Shared Account #1',
            parameters: {
                version: 1,
                threshold: 2,
                addresses: ['ADDR1', 'ADDR2', 'ADDR3'],
            },
            claimedAddress: 'MSIG_ADDR',
        })
        expect(mockMutateAsync).toHaveBeenCalledWith({
            multisigAddress: 'MSIG_ADDR',
        })
        expect(mockAddSharedAccount.mock.invocationCallOrder[0]).toBeLessThan(
            mockMutateAsync.mock.invocationCallOrder[0]!,
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('saved')
        expect(mockSetShouldPlayConfetti).toHaveBeenCalledWith(true)
        expect(mockSuccessToast).toHaveBeenCalled()
        expect(mockPopToTop).toHaveBeenCalled()
        expect(mockFunnel.added).toHaveBeenCalledWith(
            'import_shared',
            'algorand',
            expect.any(Array),
        )
    })

    it.each([
        [
            'its participants give another address',
            new AddressMismatchError('MSIG_ADDR', 'OTHER'),
            [
                'multisig.import.address_mismatch_title',
                'multisig.import.address_mismatch_body',
            ],
        ],
        [
            'the wallet already holds the address',
            new DuplicateAccountError('MSIG_ADDR'),
            ['multisig.invitation.title', 'multisig.invitation.already_added'],
        ],
    ])('keeps the invitation and says why when %s', async (_, error, toast) => {
        mockAddSharedAccount.mockImplementation(() => {
            throw error
        })
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(...toast)
        expect(mockFunnel.failed).toHaveBeenLastCalledWith(
            'import_shared',
            expect.any(Error),
        )
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        expect(mockPopToTop).not.toHaveBeenCalled()
        expect(result.current.isSaving).toBe(false)
    })

    it('keeps the invitation when the account cannot be saved', async () => {
        const error = new Error('unread')
        mockEnsureAccountsWritable.mockRejectedValue(error)
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockShowError).toHaveBeenCalledWith(
            error,
            'multisig.invitation.accept_error',
        )
        expect(mockAddSharedAccount).not.toHaveBeenCalled()
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockPopToTop).not.toHaveBeenCalled()
    })

    it('still adds the account when the invitation cannot be deleted', async () => {
        mockMutateAsync.mockRejectedValue(new Error('network'))
        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockPopToTop).toHaveBeenCalled()
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('handleFinish shows error toast when deviceId is missing', async () => {
        mockUseDeviceID.mockReturnValue('')

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockErrorToast).toHaveBeenCalled()
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockAddSharedAccount).not.toHaveBeenCalled()
    })

    it('ignores concurrent handleFinish calls while isSaving', async () => {
        let resolveWritable: (value: unknown) => void = () => {}
        mockEnsureAccountsWritable.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveWritable = resolve
                }),
        )

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        await act(async () => {
            void result.current.handleFinish()
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockEnsureAccountsWritable).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveWritable(undefined)
            await new Promise(resolve => setTimeout(resolve, 0))
        })
    })

    it('registers beforeRemove listener and disables headerLeft while saving', async () => {
        let resolveWritable: (value: unknown) => void = () => {}
        mockEnsureAccountsWritable.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveWritable = resolve
                }),
        )

        const { result } = renderHook(() => useMultisigInvitationNameScreen())

        expect(mockAddListener).not.toHaveBeenCalled()

        await act(async () => {
            void result.current.handleFinish()
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        expect(mockAddListener).toHaveBeenCalledWith(
            'beforeRemove',
            expect.any(Function),
        )
        expect(mockSetOptions).toHaveBeenCalledWith({
            headerLeft: expect.any(Function),
        })

        await act(async () => {
            resolveWritable(undefined)
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        expect(mockSetOptions).toHaveBeenLastCalledWith({
            headerLeft: undefined,
        })
    })
})
