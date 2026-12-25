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
import {
    consumePendingAccountRollback,
    takePendingAccountRollback,
} from '@perawallet/wallet-core-accounts'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useNameAccountScreen } from '../useNameAccountScreen'

const mockBuildHdWalletAccount = vi.fn()
const mockSaveAccount = vi.fn()
const mockSetSelectedAccountId = vi.fn()
const mockSetShouldPlayConfetti = vi.fn()
const mockExitAccountFlow = vi.fn()
const mockUpdateAccount = vi.fn()
const mockEnableChain = vi.fn()
const mockDisableChains = vi.fn()
const mockWithSelectedChains = vi.fn()
const mockRequestSheet = vi.fn()
const mockAccountChainOptions = vi.hoisted(() =>
    vi.fn((): { chainId: string; isEnabled: boolean }[] => []),
)

let mockRouteParams: Optional<{
    account?: unknown
    returnTo?: unknown
    chainId?: string
}>
const mockStoredAccounts = vi.hoisted(() => ({ accounts: [] as unknown[] }))
const mockHomeChain = vi.hoisted(() => ({ chainId: 'algorand' }))
const mockGetAccountDisplayName = vi.hoisted(() =>
    vi.fn(
        (account: { name?: string }, _chainId: string) =>
            account?.name ?? 'Account 1',
    ),
)

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({
        chainId: mockHomeChain.chainId,
        networkId: 'mainnet',
    }),
}))

vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return {
        ...actual,
        useRoute: () => ({ params: mockRouteParams }),
    }
})

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
    createMethodOf: () => 'create',
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => mockStoredAccounts.accounts,
    useCreateAccount: () => ({
        buildHdWalletAccount: mockBuildHdWalletAccount,
        saveAccount: mockSaveAccount,
    }),
    useUpdateAccount: () => mockUpdateAccount,
    useEnableChain: () => mockEnableChain,
    useDisableChains: () => mockDisableChains,
    withSelectedChains: (...args: unknown[]) => mockWithSelectedChains(...args),
    accountChainOptions: mockAccountChainOptions,
    consumePendingAccountRollback: vi.fn(),
    takePendingAccountRollback: vi.fn(() => null),
    getAllAccounts: () => mockStoredAccounts.accounts,
    useSelectedAccountId: () => ({
        selectedAccountId: null,
        setSelectedAccountId: mockSetSelectedAccountId,
    }),
    getAccountDisplayName: mockGetAccountDisplayName,
    isUnnamed: (account: { name?: string }) => !account.name?.trim(),
    nextAccountName: (accounts: { name?: string }[]) => {
        const shown = accounts.map(
            ({ name }) =>
                Number(
                    /^account_info\.account_number (\d+)$/.exec(
                        name ?? '',
                    )?.[1],
                ) || 0,
        )
        return `account_info.account_number ${Math.max(0, ...shown) + 1}`
    },
    accountNameKindOf: () => 'account',
    hdIndexOf: (account: { custody?: { seed?: string; hd?: unknown } }) =>
        account?.custody?.seed === 'bip39' ? account.custody.hd : undefined,
    signingKeyOn: () => undefined,
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
    findAccountByAddressOn: (
        accounts: { chains: Record<string, { address?: string }> }[],
        chainId: string,
        address: string,
    ) => accounts.find(a => a.chains[chainId]?.address === address),
    preferDefaultChain: (chainIds: string[]) => chainIds[0],
    isWatchAccount: (account: { custody?: { kind: string } }) =>
        account?.custody?.kind === 'watch',
    isHardwareWalletAccount: (account: { custody?: { kind: string } }) =>
        account?.custody?.kind === 'hardware',
    WalletAccount: {} as unknown,
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mockRequestSheet }),
}))

vi.mock('@utils/chainOptionDisplay', () => ({
    displayChainOption: (option: { chainId: string }) => ({
        ...option,
        displayName: option.chainId,
    }),
}))

vi.mock('../ChooseNetworksContent', () => ({
    ChooseNetworksContent: () => null,
}))

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({
        showError: mockShowError,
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
                if (
                    key === 'onboarding.name_account.wallet_label' &&
                    opts?.count
                ) {
                    return `Wallet ${opts.count}`
                }
                if (key === 'account_info.account_number' && opts?.number) {
                    return `${key} ${opts.number}`
                }
                return key
            },
            i18n: { changeLanguage: vi.fn(), language: 'en' },
        }),
    }
})

type ScreenResult = { current: ReturnType<typeof useNameAccountScreen> }

const openSheet = (result: ScreenResult) => {
    act(() => result.current.handleEditNetworks())
    const [{ contents }] = mockRequestSheet.mock.calls.at(-1)! as [
        { contents: { props: { onChange: (chainIds: string[]) => void } } },
    ]
    return contents.props.onChange
}

const chooseInSheet = (result: ScreenResult, chainIds: string[]) => {
    const onChange = openSheet(result)
    act(() => onChange(chainIds))
}

describe('useNameAccountScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockRouteParams = undefined
        mockStoredAccounts.accounts = []
        mockHomeChain.chainId = 'algorand'
        mockAccountChainOptions.mockReturnValue([])
    })

    describe('network selection', () => {
        const hdCustody = {
            kind: 'local',
            seed: 'bip39',
            hd: { account: 0, keyIndex: 0 },
        }
        const draft = {
            id: 'draft',
            name: '',
            chains: {
                algorand: { address: 'ADDR', keyPairId: 'kp' },
                ethereum: { address: '0xabc', keyPairId: 'kp-evm' },
            },
            custody: hdCustody,
        }
        const optionsOf = (enabled: string[], others: string[]) => [
            ...enabled.map(chainId => ({ chainId, isEnabled: true })),
            ...others.map(chainId => ({ chainId, isEnabled: false })),
        ]

        beforeEach(() => {
            mockAccountChainOptions.mockReturnValue(
                optionsOf(['algorand', 'ethereum'], ['base']),
            )
        })

        it('starts a new HD account on the chains it was drafted with', () => {
            mockRouteParams = { account: draft }

            const { result } = renderHook(() => useNameAccountScreen())

            expect(result.current.isChoosingNetworks).toBe(true)
            expect(result.current.selectedChainIds).toEqual([
                'algorand',
                'ethereum',
            ])
        })

        it('offers no choice when the account reaches a single chain', () => {
            mockAccountChainOptions.mockReturnValue(optionsOf(['algorand'], []))
            mockRouteParams = { account: draft }

            const { result } = renderHook(() => useNameAccountScreen())

            expect(result.current.isChoosingNetworks).toBe(false)
        })

        it('offers no choice for an account that is not HD', () => {
            mockRouteParams = {
                account: { ...draft, custody: { kind: 'watch' } },
            }

            const { result } = renderHook(() => useNameAccountScreen())

            expect(result.current.isChoosingNetworks).toBe(false)
        })

        it('saves a new account on the chains chosen in the sheet', async () => {
            mockRouteParams = { account: draft }
            const chosen = {
                ...draft,
                chains: {
                    algorand: draft.chains.algorand,
                    base: { address: '0xabc', keyPairId: 'kp-evm' },
                },
            }
            mockWithSelectedChains.mockResolvedValue(chosen)
            const { result } = renderHook(() => useNameAccountScreen())

            chooseInSheet(result, ['algorand', 'base'])
            expect(result.current.selectedChainIds).toEqual([
                'algorand',
                'base',
            ])
            act(() => {
                result.current.handleNameChange('Named')
            })
            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockWithSelectedChains).toHaveBeenCalledWith(draft, [
                'algorand',
                'base',
            ])
            expect(mockSaveAccount).toHaveBeenCalledWith({
                ...chosen,
                name: 'Named',
            })
        })

        it('lets a new account drop the chain it was created on', async () => {
            mockRouteParams = { account: draft }
            const { result } = renderHook(() => useNameAccountScreen())

            chooseInSheet(result, ['ethereum'])

            expect(result.current.selectedChainIds).toEqual(['ethereum'])
        })

        it('keeps the selection until the sheet reports a change', async () => {
            mockRouteParams = { account: draft }
            const { result } = renderHook(() => useNameAccountScreen())

            openSheet(result)

            expect(result.current.selectedChainIds).toEqual([
                'algorand',
                'ethereum',
            ])
        })

        describe('on an imported account', () => {
            const stored = {
                ...draft,
                id: 'imported',
                name: 'Account #1',
                chains: {
                    algorand: {
                        address: 'ADDR',
                        keyPairId: 'kp',
                        enabledBy: 'discovery',
                    },
                    ethereum: {
                        address: '0xabc',
                        keyPairId: 'kp-evm',
                        enabledBy: 'created',
                    },
                },
            }

            beforeEach(() => {
                mockStoredAccounts.accounts = [stored]
                mockRouteParams = { account: stored }
            })

            it('requires the chains discovery found activity on', async () => {
                const { result } = renderHook(() => useNameAccountScreen())

                chooseInSheet(result, [])

                expect(result.current.selectedChainIds).toEqual(['algorand'])
            })

            it('renames it, then enables the chains added and disables the inactive ones dropped', async () => {
                const { result } = renderHook(() => useNameAccountScreen())

                chooseInSheet(result, ['base'])
                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockUpdateAccount).toHaveBeenCalledWith(stored)
                expect(mockEnableChain).toHaveBeenCalledExactlyOnceWith(
                    'imported',
                    'base',
                    'user',
                )
                expect(mockDisableChains).toHaveBeenCalledExactlyOnceWith(
                    'imported',
                    ['ethereum'],
                )
                expect(mockWithSelectedChains).not.toHaveBeenCalled()
                expect(
                    mockEnableChain.mock.invocationCallOrder[0],
                ).toBeLessThan(mockDisableChains.mock.invocationCallOrder[0]!)
            })

            it('keeps a chain discovery found activity on after the choice was made', async () => {
                const { result } = renderHook(() => useNameAccountScreen())
                chooseInSheet(result, [])
                mockStoredAccounts.accounts = [
                    {
                        ...stored,
                        chains: {
                            ...stored.chains,
                            ethereum: {
                                ...stored.chains.ethereum,
                                enabledBy: 'discovery',
                            },
                        },
                    },
                ]

                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockDisableChains).not.toHaveBeenCalled()
            })

            it('changes no chains when the user never edits them', async () => {
                const { result } = renderHook(() => useNameAccountScreen())

                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockEnableChain).not.toHaveBeenCalled()
                expect(mockDisableChains).not.toHaveBeenCalled()
            })
        })
    })

    describe('with chains added after the hand-over', () => {
        const routeAccount = {
            id: 'imported',
            name: 'Account #1',
            chains: { algorand: { address: 'ADDR', keyPairId: 'kp' } },
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
        }
        const storedAccount = {
            ...routeAccount,
            chains: {
                ...routeAccount.chains,
                ethereum: { address: '0xabc', keyPairId: 'kp-evm' },
            },
        }

        it('renames the stored account, keeping chains the handed-over copy lacks', async () => {
            mockStoredAccounts.accounts = [storedAccount]
            mockRouteParams = { account: routeAccount }
            const { result } = renderHook(() => useNameAccountScreen())

            act(() => {
                result.current.handleNameChange('Named')
            })
            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockUpdateAccount).toHaveBeenCalledWith({
                ...storedAccount,
                name: 'Named',
            })
            expect(mockSaveAccount).not.toHaveBeenCalled()
        })
    })

    it("names and creates on the wallet's home chain when the route names none", () => {
        mockHomeChain.chainId = 'ethereum'

        const { result } = renderHook(() => useNameAccountScreen())

        expect(result.current.chainId).toBe('ethereum')
    })

    describe('on another chain', () => {
        const CHAIN_ID = 'second-chain'
        const account = {
            id: 'chain-1',
            name: 'Account #1',
            chains: { [CHAIN_ID]: { address: '0xabc', keyPairId: 'kp' } },
            custody: { kind: 'local', seed: null },
        }

        it("names the account on a chain it holds when the given chain isn't one of them", () => {
            mockRouteParams = { account, chainId: 'dropped-chain' }

            const { result } = renderHook(() => useNameAccountScreen())

            expect(result.current.chainId).toBe(CHAIN_ID)
        })

        it('updates an account already stored under its id instead of adding it again', async () => {
            mockStoredAccounts.accounts = [account]
            mockRouteParams = { account, chainId: CHAIN_ID }
            const { result } = renderHook(() => useNameAccountScreen())

            act(() => {
                result.current.handleNameChange('Named')
            })
            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockUpdateAccount).toHaveBeenCalledWith({
                ...account,
                name: 'Named',
            })
            expect(mockSaveAccount).not.toHaveBeenCalled()
            expect(mockSetSelectedAccountId).toHaveBeenCalledWith('chain-1')
        })
    })

    it('offers the next account number when no account is passed', () => {
        const { result } = renderHook(() => useNameAccountScreen())

        expect(result.current.walletDisplay).toBe(
            'account_info.account_number 1',
        )
        expect(result.current.account).toBeUndefined()
        expect(result.current.isCreating).toBe(false)
    })

    it('initializes with account display name when account is passed', () => {
        mockRouteParams = {
            account: {
                id: '1',
                chains: { algorand: { address: 'ADDR', keyPairId: 'kp1' } },
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 0 },
                },
                name: 'My Wallet',
            },
        }

        const { result } = renderHook(() => useNameAccountScreen())

        expect(result.current.walletDisplay).toBe('My Wallet')
        expect(result.current.account).toBeDefined()
    })

    describe('pre-filled name', () => {
        it.each([
            [
                'a Universal Wallet account',
                {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 0 },
                },
            ],
            [
                'a Ledger account',
                {
                    kind: 'hardware',
                    device: {
                        manufacturer: 'ledger',
                        deviceId: 'device-1',
                        deviceName: 'Nano X',
                        transportType: 'ble',
                    },
                    accountIndex: 0,
                },
            ],
            ['an Algo25 account', { kind: 'local', seed: null }],
            ['a watch account', { kind: 'watch' }],
        ])('numbers %s', (_, custody) => {
            mockRouteParams = {
                account: {
                    id: 'numbered',
                    chains: { algorand: { address: 'ADDR', keyPairId: 'kp' } },
                    custody,
                },
            }

            const { result } = renderHook(() => useNameAccountScreen())

            expect(result.current.walletDisplay).toBe(
                'account_info.account_number 1',
            )
            expect(result.current.accountTitle).toBe(
                'account_info.account_number 1',
            )
        })

        it('saves the offered name when it is left unchanged', async () => {
            mockRouteParams = {
                account: {
                    id: 'numbered',
                    chains: { algorand: { address: 'ADDR', keyPairId: 'kp' } },
                    custody: {
                        kind: 'local',
                        seed: 'bip39',
                        hd: { account: 1, keyIndex: 0 },
                    },
                },
            }
            const { result } = renderHook(() => useNameAccountScreen())

            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockSaveAccount).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'numbered',
                    name: 'account_info.account_number 1',
                }),
            )
        })

        it('saves the numbered name once the user edits it', async () => {
            mockRouteParams = {
                account: {
                    id: 'numbered',
                    chains: { algorand: { address: 'ADDR', keyPairId: 'kp' } },
                    custody: {
                        kind: 'local',
                        seed: 'bip39',
                        hd: { account: 1, keyIndex: 0 },
                    },
                },
            }
            const { result } = renderHook(() => useNameAccountScreen())

            act(() => {
                result.current.handleNameChange('Savings')
            })
            await act(async () => {
                await result.current.handleFinish()
            })

            expect(mockSaveAccount).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'numbered', name: 'Savings' }),
            )
        })

        describe('uniqueness', () => {
            const hdRouteAccount = (
                id: string,
                address: string,
                name?: string,
            ) => ({
                id,
                name,
                chains: { algorand: { address, keyPairId: 'kp' } },
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 0 },
                },
            })
            const stored = (id: string, address: string, name: string) => ({
                id,
                name,
                chains: { algorand: { address } },
                custody: { kind: 'watch' },
            })

            it('offers one past the highest number another account shows, leaving gaps', async () => {
                mockStoredAccounts.accounts = [
                    stored('other', 'OTHER', 'account_info.account_number 2'),
                    stored('third', 'THIRD', 'account_info.account_number 1'),
                ]
                mockRouteParams = { account: hdRouteAccount('new', 'ADDR') }
                const { result } = renderHook(() => useNameAccountScreen())

                expect(result.current.walletDisplay).toBe(
                    'account_info.account_number 3',
                )
                expect(result.current.accountTitle).toBe(
                    'account_info.account_number 3',
                )
                expect(result.current.nameError).toBeUndefined()
                expect(result.current.isFinishDisabled).toBe(false)

                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockSaveAccount).toHaveBeenCalledWith(
                    expect.objectContaining({
                        id: 'new',
                        name: 'account_info.account_number 3',
                    }),
                )
            })

            it('flags a typed name another account shows, ignoring case and spaces, and blocks Finish', async () => {
                mockStoredAccounts.accounts = [
                    stored('other', 'OTHER', 'Savings'),
                ]
                mockRouteParams = { account: hdRouteAccount('new', 'ADDR') }
                const { result } = renderHook(() => useNameAccountScreen())

                act(() => {
                    result.current.handleNameChange('  sAVINGS ')
                })

                expect(result.current.nameError).toBe('account_info.name_taken')
                expect(result.current.isFinishDisabled).toBe(true)

                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockSaveAccount).not.toHaveBeenCalled()
                expect(mockUpdateAccount).not.toHaveBeenCalled()
            })

            it('does not count the stored record being named, found by id', () => {
                mockStoredAccounts.accounts = [stored('new', 'ADDR', 'Savings')]
                mockRouteParams = {
                    account: hdRouteAccount('new', 'ADDR', 'Savings'),
                }
                const { result } = renderHook(() => useNameAccountScreen())

                expect(result.current.walletDisplay).toBe('Savings')
                expect(result.current.nameError).toBeUndefined()
                expect(result.current.isFinishDisabled).toBe(false)
            })

            it('does not count the stored record being named, found by address', () => {
                mockStoredAccounts.accounts = [
                    stored('stored', 'ADDR', 'Savings'),
                ]
                mockRouteParams = {
                    account: hdRouteAccount('route-copy', 'ADDR', 'Savings'),
                }
                const { result } = renderHook(() => useNameAccountScreen())

                expect(result.current.nameError).toBeUndefined()
                expect(result.current.isFinishDisabled).toBe(false)
            })

            it('keeps the name an already-stored record has, even when another account shares it', () => {
                mockStoredAccounts.accounts = [
                    stored('watched', 'WATCHED', 'Alice'),
                    stored('other', 'OTHER', 'Alice'),
                ]
                mockRouteParams = {
                    account: stored('watched', 'WATCHED', 'Alice'),
                }
                const { result } = renderHook(() => useNameAccountScreen())

                expect(result.current.walletDisplay).toBe('Alice')
                expect(result.current.nameError).toBeUndefined()
                expect(result.current.isFinishDisabled).toBe(false)
            })

            it('blocks Finish on an empty or blank name', () => {
                mockRouteParams = { account: hdRouteAccount('new', 'ADDR') }
                const { result } = renderHook(() => useNameAccountScreen())

                act(() => {
                    result.current.handleNameChange('   ')
                })

                expect(result.current.nameError).toBeUndefined()
                expect(result.current.isFinishDisabled).toBe(true)
            })

            it('saves the name trimmed', async () => {
                mockRouteParams = { account: hdRouteAccount('new', 'ADDR') }
                const { result } = renderHook(() => useNameAccountScreen())

                act(() => {
                    result.current.handleNameChange('  Savings  ')
                })
                await act(async () => {
                    await result.current.handleFinish()
                })

                expect(mockSaveAccount).toHaveBeenCalledWith(
                    expect.objectContaining({ name: 'Savings' }),
                )
            })
        })
    })

    it('handleNameChange updates walletDisplay', () => {
        const { result } = renderHook(() => useNameAccountScreen())

        act(() => {
            result.current.handleNameChange('New Name')
        })

        expect(result.current.walletDisplay).toBe('New Name')
    })

    it('previews the typed name on the account card', () => {
        const { result } = renderHook(() => useNameAccountScreen())

        act(() => {
            result.current.handleNameChange('New Name')
        })

        expect(result.current.previewName).toBe('New Name')
    })

    it.each([
        ['empty', ''],
        ['blank', '   '],
    ])('previews the offered name while the field is %s', (_, typed) => {
        const { result } = renderHook(() => useNameAccountScreen())

        act(() => {
            result.current.handleNameChange(typed)
        })

        expect(result.current.previewName).toBe('account_info.account_number 1')
    })

    it('previews the typed name without surrounding spaces', () => {
        const { result } = renderHook(() => useNameAccountScreen())

        act(() => {
            result.current.handleNameChange('  New Name  ')
        })

        expect(result.current.previewName).toBe('New Name')
    })

    it('handleFinish updates account name and exits when account is provided', async () => {
        const account = {
            id: '1',
            chains: { algorand: { address: 'ADDR', keyPairId: 'kp1' } },
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            name: 'Old Name',
        }
        mockRouteParams = { account }

        const { result } = renderHook(() => useNameAccountScreen())

        act(() => {
            result.current.handleNameChange('Renamed')
        })

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockSaveAccount).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'Renamed',
                chains: { algorand: { address: 'ADDR', keyPairId: 'kp1' } },
            }),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('1')
        expect(mockSetShouldPlayConfetti).toHaveBeenCalledWith(true)
        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(mockBuildHdWalletAccount).not.toHaveBeenCalled()
        expect(mockFunnel.added).toHaveBeenCalledWith('create', 'algorand', [])
    })

    it('does not report an account that was stored before naming', async () => {
        const account = {
            id: 'eth-watch',
            chains: { ethereum: { address: '0xabc' } },
            custody: { kind: 'watch' },
            name: 'Watched',
        }
        mockStoredAccounts.accounts = [account]
        mockRouteParams = { account, chainId: 'ethereum' }
        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(mockFunnel.added).not.toHaveBeenCalled()
    })

    it('reports a save that failed, once', async () => {
        const error = new Error('storage unavailable')
        mockSaveAccount.mockRejectedValueOnce(error)
        mockRouteParams = {
            account: {
                id: '1',
                chains: { algorand: { address: 'ADDR', keyPairId: 'kp1' } },
                custody: { kind: 'local', seed: null },
                name: 'New',
            },
        }
        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockFunnel.failed.mock.calls).toEqual([['create', error]])
        expect(mockFunnel.added).not.toHaveBeenCalled()
    })

    it('handleFinish forwards a returnTo target to the exit flow', async () => {
        const returnTo = {
            name: 'PeraCard',
            params: {
                screen: 'CardOnboarding',
                params: { screen: 'CardOnboardingStatus' },
            },
        }
        mockRouteParams = {
            account: {
                id: '1',
                chains: { algorand: { address: 'ADDR', keyPairId: 'kp1' } },
                custody: {
                    kind: 'local',
                    seed: 'bip39',
                    hd: { account: 0, keyIndex: 0 },
                },
                name: 'Old Name',
            },
            returnTo,
        }

        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockExitAccountFlow).toHaveBeenCalledWith(returnTo)
    })

    it('handleFinish creates HD wallet account when no account is provided', async () => {
        mockBuildHdWalletAccount.mockResolvedValue({
            id: 'new-account',
            chains: { algorand: { address: 'NEW_ADDR' } },
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
        })

        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockBuildHdWalletAccount).toHaveBeenCalledWith({
            account: 0,
            keyIndex: 0,
        })
        expect(mockSaveAccount).toHaveBeenCalledWith(
            expect.objectContaining({
                chains: { algorand: { address: 'NEW_ADDR' } },
            }),
        )
        expect(mockSetSelectedAccountId).toHaveBeenCalledWith('new-account')
        expect(mockExitAccountFlow).toHaveBeenCalled()
    })

    it('handleFinish shows error toast on failure', async () => {
        mockBuildHdWalletAccount.mockRejectedValue(new Error('Creation failed'))

        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(mockShowError).toHaveBeenCalledWith(
            expect.any(Error),
            'onboarding.create_account.error_title',
        )
        expect(mockExitAccountFlow).not.toHaveBeenCalled()
        expect(result.current.isCreating).toBe(false)
    })

    it.each([
        { fails: false, rollbacks: 0 },
        { fails: true, rollbacks: 1 },
    ])(
        'leaving rolls the account back unless it is being saved (failed: $fails)',
        async ({ fails, rollbacks }) => {
            mockRouteParams = { account: { id: 'new', name: '', chains: {} } }
            let settle = () => {}
            mockSaveAccount.mockImplementationOnce(
                () =>
                    new Promise<void>((resolve, reject) => {
                        settle = () =>
                            fails ? reject(new Error('full')) : resolve()
                    }),
            )
            const { result, unmount } = renderHook(() => useNameAccountScreen())
            const finishing = result.current.handleFinish()
            await vi.waitFor(() => expect(mockSaveAccount).toHaveBeenCalled())
            if (fails) {
                await act(async () => {
                    settle()
                    await finishing
                })
            }

            unmount()

            expect(consumePendingAccountRollback).toHaveBeenCalledTimes(
                rollbacks,
            )
            settle()
            await finishing
        },
    )

    it.each([
        { outcome: 'fails', hasRouteAccount: true, rollbacks: 1 },
        { outcome: 'fails', hasRouteAccount: false, rollbacks: 1 },
        { outcome: 'succeeds', hasRouteAccount: true, rollbacks: 0 },
        { outcome: 'fails once stored', hasRouteAccount: true, rollbacks: 0 },
    ])(
        'leaving during a save that $outcome (route account: $hasRouteAccount) rolls back $rollbacks times',
        async ({ outcome, hasRouteAccount, rollbacks }) => {
            const draft = { id: 'new', name: '', chains: {} }
            if (hasRouteAccount) mockRouteParams = { account: draft }
            const rollback = vi.fn(async () => {})
            vi.mocked(takePendingAccountRollback).mockReturnValueOnce(rollback)
            let settle = () => {}
            const step = hasRouteAccount
                ? mockSaveAccount
                : mockBuildHdWalletAccount
            step.mockImplementationOnce(
                () =>
                    new Promise((resolve, reject) => {
                        settle = () => {
                            if (outcome === 'fails once stored') {
                                mockStoredAccounts.accounts = [draft]
                            }
                            if (hasRouteAccount && outcome !== 'succeeds') {
                                reject(new Error('full'))
                            } else resolve(draft)
                        }
                    }),
            )
            if (!hasRouteAccount) {
                // Nothing is pending until the build ends, after the screen is left.
                vi.mocked(takePendingAccountRollback)
                    .mockReset()
                    .mockReturnValueOnce(null)
                    .mockReturnValueOnce(rollback)
                    .mockReturnValue(null)
                mockSaveAccount.mockRejectedValueOnce(new Error('full'))
            }
            const { result, unmount } = renderHook(() => useNameAccountScreen())
            const finishing = result.current.handleFinish()
            await vi.waitFor(() => expect(step).toHaveBeenCalled())

            unmount()
            expect(rollback).not.toHaveBeenCalled()
            settle()
            await finishing

            expect(rollback).toHaveBeenCalledTimes(rollbacks)
        },
    )

    it('handleFinish resets isCreating after completion', async () => {
        mockBuildHdWalletAccount.mockResolvedValue({
            chains: { algorand: { address: 'ADDR' } },
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
        })

        const { result } = renderHook(() => useNameAccountScreen())

        await act(async () => {
            await result.current.handleFinish()
        })

        expect(result.current.isCreating).toBe(false)
    })
})
