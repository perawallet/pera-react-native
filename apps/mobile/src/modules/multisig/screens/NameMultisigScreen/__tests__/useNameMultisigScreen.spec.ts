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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { useNameMultisigScreen } from '../useNameMultisigScreen'
import { useMultisigCreationStore } from '../../../hooks/useMultisigCreation'
import type {
    MultisigStackParamList,
    NameMultisigImportParams,
} from '../../../routes/types'
import { registerAlgorandAccountsAdapter } from '@test-utils/algorandAccountsAdapter'
import {
    ETHEREUM_CHAIN_ID,
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'

const mockMutateAsync = vi.fn()
const mockAddSharedAccount = vi.fn()
const mockEnsureAccountsWritable = vi.fn()
const mockDeleteInvitation = vi.fn()
const mockSetSelectedAccountId = vi.fn()
const mockSetShouldPlayConfetti = vi.fn()
const mockExitAccountFlow = vi.fn()
const mockErrorToast = vi.fn()
const mockAddListener = vi.fn(
    (_event: string, _listener: (e: { preventDefault: () => void }) => void) =>
        vi.fn(),
)
const mockSetOptions = vi.fn()
const mockUseAllAccounts = vi.fn((): WalletAccount[] => [])
const mockGetAllAccounts = vi.fn((): WalletAccount[] => [])
const mockUseDeviceID = vi.fn(() => 'device-id')
const mockDeriveMultisigAddress = vi.fn(
    (_version: number, _threshold: number, _addresses: string[]) =>
        'MULTISIG_ADDR',
)

const mockNavigation = {
    addListener: mockAddListener,
    setOptions: mockSetOptions,
}
const mockUseRoute = vi.fn<
    () => { params: MultisigStackParamList['NameMultisig'] }
>(() => ({ params: { chainId: 'algorand' } }))
const mockUseCreateMultisigAccountMutation = vi.fn<(params: unknown) => void>()
const mockSharedAccountScope = vi.fn<(scope: unknown) => void>()

vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return {
        ...actual,
        useNavigation: () => mockNavigation,
        useRoute: () => mockUseRoute(),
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
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-accounts')
    >('@perawallet/wallet-core-accounts')
    return {
        ...actual,
        useAllAccounts: () => mockUseAllAccounts(),
        getAllAccounts: () => mockGetAllAccounts(),
        ensureAccountsWritable: () => mockEnsureAccountsWritable(),
        addSharedAccount: (_scope: unknown, account: unknown) =>
            mockAddSharedAccount(account),
        sharedAccountAddress: (
            scope: unknown,
            parameters: {
                version: number
                threshold: number
                addresses: string[]
            },
            claimed?: string,
        ) => {
            mockSharedAccountScope(scope)
            const address = mockDeriveMultisigAddress(
                parameters.version,
                parameters.threshold,
                parameters.addresses,
            )
            if (claimed !== undefined && claimed !== address) {
                throw new actual.AddressMismatchError(claimed, address)
            }
            return address
        },
        useSelectedAccountId: () => ({
            selectedAccountId: null,
            setSelectedAccountId: mockSetSelectedAccountId,
        }),
    }
})

vi.mock('@perawallet/wallet-core-messages', () => ({
    useDeleteMultisigInvitationMutation: () => ({
        mutate: mockDeleteInvitation,
    }),
}))

vi.mock('@perawallet/wallet-core-multisig', () => ({
    useCreateMultisigAccountMutation: (params: unknown) => {
        mockUseCreateMultisigAccountMutation(params)
        return { mutateAsync: mockMutateAsync }
    },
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

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({
        showError: mockShowError,
    }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: mockErrorToast,
        showToast: vi.fn(),
    }),
}))

vi.mock('@modules/onboarding/hooks', () => ({
    useShouldPlayConfetti: () => ({
        shouldPlayConfetti: false,
        setShouldPlayConfetti: mockSetShouldPlayConfetti,
    }),
    useExitAccountFlow: () => ({
        exitAccountFlow: mockExitAccountFlow,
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

describe('useNameMultisigScreen', () => {
    beforeEach(() => {
        registerAlgorandAccountsAdapter()
        vi.clearAllMocks()
        vi.stubGlobal(
            'requestAnimationFrame',
            (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown,
        )
        mockUseAllAccounts.mockReturnValue([])
        // What the store holds, which is what was rendered unless a test says otherwise.
        mockGetAllAccounts.mockImplementation(() => mockUseAllAccounts())
        mockUseDeviceID.mockReturnValue('device-id')
        mockMutateAsync.mockResolvedValue(undefined)
        mockAddSharedAccount.mockReturnValue({ id: 'saved' })
        mockEnsureAccountsWritable.mockResolvedValue(undefined)
        mockDeriveMultisigAddress.mockReturnValue('MULTISIG_ADDR')
        mockAddListener.mockReturnValue(vi.fn())
        mockUseRoute.mockReturnValue({ params: { chainId: 'algorand' } })
        restoreAlgorandOnlyChains()

        const store = useMultisigCreationStore.getState()
        store.resetState()
        store.addParticipant({ address: 'ADDR1' })
        store.addParticipant({ address: 'ADDR2' })
        store.setThreshold(2)
    })

    it('initializes with auto-numbered default name (#1) when no shared accounts exist', () => {
        const { result } = renderHook(() => useNameMultisigScreen())

        expect(result.current.accountName).toBe('Shared Account #1')
        expect(result.current.isCreating).toBe(false)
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

        const { result } = renderHook(() => useNameMultisigScreen())

        expect(result.current.accountName).toBe('Shared Account #4')
    })

    it('skips taken "#N" slots regardless of account type', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                chains: { algorand: { address: 'W1' } },
                name: 'Shared Account #1',
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useNameMultisigScreen())

        expect(result.current.accountName).toBe('Shared Account #2')
    })

    it('handleNameChange updates the name', () => {
        const { result } = renderHook(() => useNameMultisigScreen())

        act(() => {
            result.current.handleNameChange('My Wallet')
        })

        expect(result.current.accountName).toBe('My Wallet')
    })

    it('blocks a name another account already shows, ignoring case and spaces', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'other',
                chains: { algorand: { address: 'A' } },
                name: 'my account',
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useNameMultisigScreen())

        act(() => {
            result.current.handleNameChange('  MY ACCOUNT  ')
        })

        expect(result.current.nameError).toBe('account_info.name_taken')
        expect(result.current.isFinishDisabled).toBe(true)
    })

    it('does not flag the saved account as a duplicate once it is in the store', async () => {
        mockMutateAsync.mockResolvedValue({})
        const { result, rerender } = renderHook(() => useNameMultisigScreen())

        act(() => {
            result.current.handleNameChange('Family fund')
        })
        await act(async () => {
            await result.current.handleFinish()
        })
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'saved',
                chains: { algorand: { address: 'MULTISIG_ADDR' } },
                name: 'Family fund',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])
        rerender()

        expect(result.current.nameError).toBeUndefined()
    })

    it('saves the typed name trimmed', async () => {
        mockMutateAsync.mockResolvedValue({})
        const { result } = renderHook(() => useNameMultisigScreen())

        act(() => {
            result.current.handleNameChange('  Family fund  ')
        })
        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockAddSharedAccount).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'Family fund' }),
        )
    })

    it('isFinishDisabled is true when name is empty', () => {
        const { result } = renderHook(() => useNameMultisigScreen())

        act(() => {
            result.current.handleNameChange('   ')
        })

        expect(result.current.isFinishDisabled).toBe(true)
    })

    it('handleFinish calls mutation, updates accounts, selects address, plays confetti, exits', async () => {
        const existing = [
            {
                chains: { algorand: { address: 'X' } },
                name: 'Other',
                custody: { kind: 'watch' },
            } as WalletAccount,
        ]
        mockUseAllAccounts.mockReturnValue(existing)

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockMutateAsync).toHaveBeenCalledWith({
            version: 1,
            threshold: 2,
            participant_addresses: ['ADDR1', 'ADDR2'],
            device_id: 'device-id',
        })
        expect(mockDeriveMultisigAddress).toHaveBeenCalledWith(1, 2, [
            'ADDR1',
            'ADDR2',
        ])
        expect(mockAddSharedAccount).toHaveBeenCalledWith({
            name: 'Shared Account #1',
            parameters: {
                version: 1,
                threshold: 2,
                addresses: ['ADDR1', 'ADDR2'],
            },
            claimedAddress: undefined,
        })
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('saved')
        expect(mockSetShouldPlayConfetti).toHaveBeenCalledWith(true)
        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(mockDeleteInvitation).not.toHaveBeenCalled()
        expect(mockFunnel.added).toHaveBeenCalledWith(
            'create_shared',
            'algorand',
            expect.any(Array),
        )
    })

    it('handleFinish shows duplicate-account toast and skips mutation when an account with the generated multisig address already exists', async () => {
        // Pre-seed the wallet with an account holding the address
        // the multisig adapter will derive — same participants +
        // threshold deterministically yield the same address, so re-creating
        // the configuration must not silently append a second copy. (Mirror
        // of the algo25/HD duplicate-prevention behavior.)
        mockUseAllAccounts.mockReturnValue([
            {
                chains: {
                    algorand: {
                        address: 'MULTISIG_ADDR',
                        native: {
                            family: 'algorand',
                            multisig: {
                                threshold: 2,
                                addresses: ['ADDR1', 'ADDR2'],
                                version: 1,
                            },
                        },
                    },
                },
                name: 'Existing Shared',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.name.duplicate_account_title',
            'multisig.name.duplicate_account_body',
        )
        expect(mockFunnel.failed).toHaveBeenLastCalledWith(
            'create_shared',
            expect.any(Error),
        )
        // The remote create call is skipped — we never reach the mutation
        // for an existing address.
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockAddSharedAccount).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        expect(mockExitAccountFlow).not.toHaveBeenCalled()
        // Loading flag is reset (the `finally` block runs after the early
        // return) so the user can correct their input and try again.
        expect(result.current.isCreating).toBe(false)
    })

    it('skips the remote create when the address was added after the screen rendered', async () => {
        const { result } = renderHook(() => useNameMultisigScreen())
        mockGetAllAccounts.mockReturnValue([
            {
                chains: { algorand: { address: 'MULTISIG_ADDR' } },
                name: 'Restored',
                custody: { kind: 'multisig' },
            } as WalletAccount,
        ])

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.name.duplicate_account_title',
            'multisig.name.duplicate_account_body',
        )
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockAddSharedAccount).not.toHaveBeenCalled()
    })

    it('creates the account on the Algorand route chain', async () => {
        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockUseCreateMultisigAccountMutation).toHaveBeenCalledWith({
            scope: expect.objectContaining({ chainId: 'algorand' }),
        })
        expect(mockSharedAccountScope).toHaveBeenCalledWith(
            expect.objectContaining({ chainId: 'algorand' }),
        )
    })

    it('creates and dedupes on an Ethereum route chain', async () => {
        registerEthereumChain()
        mockUseRoute.mockReturnValue({
            params: { chainId: ETHEREUM_CHAIN_ID },
        })
        mockUseAllAccounts.mockReturnValue([
            {
                chains: { [ETHEREUM_CHAIN_ID]: { address: 'MULTISIG_ADDR' } },
                name: 'Existing',
                custody: { kind: 'local', seed: null },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockUseCreateMultisigAccountMutation).toHaveBeenCalledWith({
            scope: expect.objectContaining({ chainId: ETHEREUM_CHAIN_ID }),
        })
        expect(mockErrorToast).toHaveBeenCalledWith(
            'multisig.name.duplicate_account_title',
            'multisig.name.duplicate_account_body',
        )
        expect(mockMutateAsync).not.toHaveBeenCalled()
    })

    it('handleFinish shows error toast and skips mutation when deviceId is missing', async () => {
        mockUseDeviceID.mockReturnValue('')

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockErrorToast).toHaveBeenCalled()
        expect(mockMutateAsync).not.toHaveBeenCalled()
        expect(mockExitAccountFlow).not.toHaveBeenCalled()
    })

    it('handleFinish shows error toast when the mutation rejects', async () => {
        mockMutateAsync.mockRejectedValue(new Error('boom'))

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockShowError).toHaveBeenCalledWith(
            expect.any(Error),
            'multisig.name.error_title',
        )
        expect(mockExitAccountFlow).not.toHaveBeenCalled()
        expect(result.current.isCreating).toBe(false)
    })

    it('ignores concurrent handleFinish calls while isCreating', async () => {
        let resolveMutation: (value: unknown) => void = () => {}
        mockMutateAsync.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveMutation = resolve
                }),
        )

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            void result.current.handleFinish()
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockMutateAsync).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveMutation(undefined)
            await new Promise(resolve => setTimeout(resolve, 0))
        })
    })

    it('registers beforeRemove listener and disables headerLeft while creating', async () => {
        let resolveMutation: (value: unknown) => void = () => {}
        mockMutateAsync.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveMutation = resolve
                }),
        )

        const { result } = renderHook(() => useNameMultisigScreen())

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
            resolveMutation(undefined)
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        expect(mockSetOptions).toHaveBeenLastCalledWith({
            headerLeft: undefined,
        })
    })

    describe('import mode (route params present)', () => {
        const importParams: NameMultisigImportParams = {
            address: 'IMPORTED_SHARED_ADDR',
            threshold: 3,
            addresses: ['IMP1', 'IMP2', 'IMP3'],
            version: 1,
        }

        beforeEach(() => {
            mockUseRoute.mockReturnValue({
                params: { chainId: 'algorand', imported: importParams },
            })
            // Import happy path: the address re-derived from the scanned
            // (version, threshold, participants) must equal the address the
            // QR payload carried, or handleFinish aborts on the mismatch
            // guard before persisting.
            mockDeriveMultisigAddress.mockReturnValue('IMPORTED_SHARED_ADDR')
        })

        it('handleFinish verifies the derived address, then saves the imported account', async () => {
            const existing = [
                {
                    chains: { algorand: { address: 'X' } },
                    name: 'Other',
                    custody: { kind: 'watch' },
                } as WalletAccount,
            ]
            mockUseAllAccounts.mockReturnValue(existing)

            const { result } = renderHook(() => useNameMultisigScreen())

            await act(async () => {
                await result.current.handleFinish()
            })

            // The address is re-derived locally and verified against the
            // scanned payload before persisting.
            expect(mockDeriveMultisigAddress).toHaveBeenCalledWith(1, 3, [
                'IMP1',
                'IMP2',
                'IMP3',
            ])
            expect(mockMutateAsync).toHaveBeenCalledWith({
                version: 1,
                threshold: 3,
                participant_addresses: ['IMP1', 'IMP2', 'IMP3'],
                device_id: 'device-id',
            })
            expect(mockAddSharedAccount).toHaveBeenCalledWith({
                name: 'Shared Account #1',
                parameters: {
                    version: 1,
                    threshold: 3,
                    addresses: ['IMP1', 'IMP2', 'IMP3'],
                },
                claimedAddress: 'IMPORTED_SHARED_ADDR',
            })
            expect(mockSetSelectedAccountId).toHaveBeenCalledWith('saved')
            expect(mockExitAccountFlow).toHaveBeenCalled()
            expect(mockFunnel.added).toHaveBeenCalledWith(
                'import_shared',
                'algorand',
                expect.any(Array),
            )
        })

        it('deletes the invitation only once the account is saved', async () => {
            mockMutateAsync.mockRejectedValueOnce(new Error('offline'))
            const { result } = renderHook(() => useNameMultisigScreen())

            await act(async () => {
                await result.current.handleFinish()
            })
            expect(mockDeleteInvitation).not.toHaveBeenCalled()

            await act(async () => {
                await result.current.handleFinish()
            })
            expect(mockDeleteInvitation).toHaveBeenCalledWith({
                multisigAddress: 'IMPORTED_SHARED_ADDR',
            })
        })

        it('handleFinish blocks when the imported address is already in the wallet', async () => {
            mockUseAllAccounts.mockReturnValue([
                {
                    chains: {
                        algorand: {
                            address: 'IMPORTED_SHARED_ADDR',
                            native: {
                                family: 'algorand',
                                multisig: {
                                    threshold: 3,
                                    addresses: ['IMP1', 'IMP2', 'IMP3'],
                                    version: 1,
                                },
                            },
                        },
                    },
                    name: 'Existing Shared',
                    custody: { kind: 'multisig' },
                } as WalletAccount,
            ])

            const { result } = renderHook(() => useNameMultisigScreen())

            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockErrorToast).toHaveBeenCalledWith(
                'multisig.name.duplicate_account_title',
                'multisig.name.duplicate_account_body',
            )
            expect(mockMutateAsync).not.toHaveBeenCalled()
            expect(mockAddSharedAccount).not.toHaveBeenCalled()
        })

        it('handleFinish aborts with a mismatch toast when the derived address does not match the scanned address', async () => {
            // The QR payload claims IMPORTED_SHARED_ADDR, but deriving the
            // multisig address from its (version, threshold, participants)
            // yields a different address — the payload is corrupt or
            // tampered with. handleFinish must refuse to persist.
            mockDeriveMultisigAddress.mockReturnValue('DERIVED_DIFFERENT_ADDR')
            mockUseAllAccounts.mockReturnValue([])

            const { result } = renderHook(() => useNameMultisigScreen())

            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockErrorToast).toHaveBeenCalledWith(
                'multisig.import.address_mismatch_title',
                'multisig.import.address_mismatch_body',
            )
            expect(mockFunnel.failed).toHaveBeenLastCalledWith(
                'import_shared',
                expect.any(Error),
            )
            expect(mockMutateAsync).not.toHaveBeenCalled()
            expect(mockAddSharedAccount).not.toHaveBeenCalled()
            expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
            expect(mockExitAccountFlow).not.toHaveBeenCalled()
            expect(result.current.isCreating).toBe(false)
        })
    })

    it('beforeRemove listener calls preventDefault during isCreating', async () => {
        let capturedListener: (e: {
            preventDefault: () => void
        }) => void = () => {}
        mockAddListener.mockImplementation(
            (
                _event: string,
                listener: (e: { preventDefault: () => void }) => void,
            ) => {
                capturedListener = listener
                return vi.fn()
            },
        )
        let resolveMutation: (value: unknown) => void = () => {}
        mockMutateAsync.mockImplementation(
            () =>
                new Promise(resolve => {
                    resolveMutation = resolve
                }),
        )

        const { result } = renderHook(() => useNameMultisigScreen())

        act(() => {
            void result.current.handleFinish()
        })

        const preventDefault = vi.fn()
        capturedListener({ preventDefault })
        expect(preventDefault).toHaveBeenCalled()

        await act(async () => {
            resolveMutation(undefined)
        })
    })

    it('releases the navigation lock so the finish-time exit can navigate', async () => {
        let capturedListener: (e: {
            preventDefault: () => void
        }) => void = () => {}
        mockAddListener.mockImplementation(
            (
                _event: string,
                listener: (e: { preventDefault: () => void }) => void,
            ) => {
                capturedListener = listener
                return vi.fn()
            },
        )
        // exitAccountFlow stands in for navigation.reset, which fires
        // `beforeRemove`. handleFinish must release the lock (via
        // allowProgrammaticNavigation) before calling it, or the exit is
        // blocked and the screen never leaves.
        const preventDefault = vi.fn()
        mockExitAccountFlow.mockImplementationOnce(() => {
            capturedListener({ preventDefault })
        })

        const { result } = renderHook(() => useNameMultisigScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(preventDefault).not.toHaveBeenCalled()
    })
})
