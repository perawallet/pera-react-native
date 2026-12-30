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

import { renderHook, act, waitFor } from '@test-utils/render'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useWatchAccountScreen } from '../useWatchAccountScreen'
import { type WalletAccount } from '@perawallet/wallet-core-accounts'
import { useFocusEffect } from '@react-navigation/native'
import {
    nameServiceChainAdapters,
    useNameResolutionQuery,
    type NameAddressVerification,
} from '@perawallet/wallet-core-names'
import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    FIXTURE_CHAIN_ID,
    fixtureCodec,
} from '@packages/chain-contract/src/__tests__/testing'
import {
    registerAlgorandAccountsAdapter,
    registerAlgorandAddressCodec,
} from '@test-utils/algorandAccountsAdapter'
import {
    allCapabilities,
    ETHEREUM_CHAIN_ID,
    fixtureEthereumDescriptor,
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'

const VALID_ALGORAND_ADDRESS =
    'RP35URKAEVP6PA3WIJGDGA3FZKNV76E7Y2QZPEJ4TDLV72T326B3IOFX7A'
const OTHER_ALGORAND_ADDRESS =
    'T2A7FPKQ3YON2JT5A5CSN4JWNDMUGJY6WX4H6HEH2UPKWSPSPBG5O7X4UM'
// The fixture chain's codec reads addresses case-insensitively and normalizes
// them to lower case.
const FIXTURE_ADDRESS = `fx${'ab'.repeat(20)}`

// A pinned, checksum-valid Algorand address used to exercise the
// quantum-looking-address code path. Not derived from any real quantum
// keypair — `@perawallet/wallet-core-kms` is globally stubbed in
// vitest.setup.ts, so this is a plain literal rather than a live derivation.
const QUANTUM_TEST_ADDRESS =
    'XGOHUMHM7JDVEMHV4GP6JRFDVMLIF72P76O5756D2C427WJOM7PFB6ZXK4'

const ETHEREUM_ADDRESS = `0x${'ab'.repeat(20)}`

const mockNavigate = vi.fn()
const mockPush = vi.fn()
const mockGoBack = vi.fn()

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
        push: mockPush,
        goBack: mockGoBack,
    }),
}))

const watched = (chainId: string, address: string) => ({
    id: 'watched',
    custody: { kind: 'watch' },
    chains: { [chainId]: { address } },
})
const mockImportWatchAccount = vi.fn(async (chainId: string, address: string) =>
    watched(chainId, address),
)
const mockUseAllAccounts = vi.fn((): WalletAccount[] => [])
const mockShowError = vi.fn()

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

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
        useAccountsStore: (selector: (state: unknown) => unknown) => {
            const state = {
                importWatchAccount: mockImportWatchAccount,
            }
            return selector(state)
        },
    }
})

const watchAccountsOff = vi.hoisted(() => new Set<string>())

vi.mock('@hooks/useCapability', () => ({
    useCapabilityCheck:
        () =>
        ({ chain }: { chain?: { chainId: string } }) =>
            chain === undefined || !watchAccountsOff.has(chain.chainId),
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<object>(
        '@perawallet/wallet-core-shared',
    )
    return {
        ...actual,
        generateOrderedUniqueId: () => 'mock-uuid',
        useDebouncedValue: (value: string) => value,
    }
})

const mockVerifyNameAddress = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-names', async importOriginal => ({
    ...(await importOriginal<object>()),
    useNameResolutionQuery: vi.fn(),
    verifyNameAddress: mockVerifyNameAddress,
}))

const mockErrorToast = vi.hoisted(() => vi.fn())

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mockErrorToast }),
}))

const DEFAULT_FIXTURE_CHAIN_ID = 'fixturedefault' as ChainId

const mockRetry = vi.fn()

const mockResolution = (
    data?: { name: string; address: string },
    {
        isLoading = false,
        isError = false,
        chainId = data?.name.endsWith('.eth') ? 'ethereum' : 'algorand',
        networkId = 'mainnet',
    } = {},
) =>
    vi.mocked(useNameResolutionQuery).mockReturnValue({
        data,
        scope: data ? { chainId, networkId } : undefined,
        isLoading,
        isError,
        retry: mockRetry,
    } as unknown as ReturnType<typeof useNameResolutionQuery>)

const registerDefaultFixtureChain = () => {
    const { chains } = getProvider()
    if (!chains.has(DEFAULT_FIXTURE_CHAIN_ID)) {
        chains.register(
            {
                ...fixtureEthereumDescriptor,
                id: DEFAULT_FIXTURE_CHAIN_ID,
                enabledByDefault: true,
            },
            allCapabilities(true),
        )
    }
    if (!addressCodecs.has(DEFAULT_FIXTURE_CHAIN_ID)) {
        addressCodecs.register({
            ...fixtureCodec,
            chainId: DEFAULT_FIXTURE_CHAIN_ID,
        })
    }
}

const heldVerdict = () => {
    let answer: (verdict: NameAddressVerification) => void = () => {}
    mockVerifyNameAddress.mockImplementationOnce(
        () =>
            new Promise(resolve => {
                answer = resolve
            }),
    )
    return (verdict: NameAddressVerification) =>
        act(async () => answer(verdict))
}

const renderTyped = (text: string) => {
    const view = renderHook(() => useWatchAccountScreen())
    act(() => {
        view.result.current.handleAddressChange(text)
    })
    return view
}

const tapWatch = (result: {
    current: ReturnType<typeof useWatchAccountScreen>
}) => act(async () => result.current.handleWatchAccount())

const heldBy = (address: string) =>
    mockUseAllAccounts.mockReturnValue([
        {
            id: 'existing',
            chains: { algorand: { address } },
            custody: { kind: 'watch' },
        } as WalletAccount,
    ])

describe('useWatchAccountScreen', () => {
    beforeEach(() => {
        registerAlgorandAccountsAdapter()
        registerAlgorandAddressCodec()
        const { chains } = getProvider()
        if (!chains.has(FIXTURE_CHAIN_ID)) {
            chains.register(
                {
                    ...fixtureEthereumDescriptor,
                    id: FIXTURE_CHAIN_ID,
                    enabledByDefault: false,
                },
                allCapabilities(true),
            )
        }
        if (!addressCodecs.has(FIXTURE_CHAIN_ID)) {
            addressCodecs.register(fixtureCodec)
        }
        nameServiceChainAdapters.reset()
        for (const [chainId, service] of [
            ['algorand', 'nfd'],
            [ETHEREUM_CHAIN_ID, 'ens'],
            [FIXTURE_CHAIN_ID, 'ens'],
            [DEFAULT_FIXTURE_CHAIN_ID, 'ens'],
        ] as const) {
            nameServiceChainAdapters.register({
                chainId,
                service,
                isValidAddress: () => true,
            })
        }
        watchAccountsOff.clear()
        vi.clearAllMocks()
        mockImportWatchAccount.mockReset()
        mockVerifyNameAddress.mockReset()
        mockVerifyNameAddress.mockResolvedValue('verified')
        mockUseAllAccounts.mockReturnValue([])
        mockResolution()
    })

    it('initializes with empty address and invalid state', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        expect(result.current.address).toBe('')
        expect(result.current.isValidAddress).toBe(false)
        expect(result.current.isDuplicateAddress).toBe(false)
    })

    it('handleAddressChange updates address', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('some-address')
        })

        expect(result.current.address).toBe('some-address')
    })

    it('isValidAddress reflects address validity', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('invalid')
        })
        expect(result.current.isValidAddress).toBe(false)

        act(() => {
            result.current.handleAddressChange(VALID_ALGORAND_ADDRESS)
        })
        expect(result.current.isValidAddress).toBe(true)
    })

    it('isDuplicateAddress is true when address already exists', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'existing',
                chains: { algorand: { address: VALID_ALGORAND_ADDRESS } },
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange(VALID_ALGORAND_ADDRESS)
        })

        expect(result.current.isDuplicateAddress).toBe(true)
    })

    it('isDuplicateAddress is false for invalid address even if it exists', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'existing',
                chains: { algorand: { address: 'invalid' } },
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('invalid')
        })

        expect(result.current.isDuplicateAddress).toBe(false)
    })

    it('handleWatchAccount does nothing for invalid address', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('invalid-address')
        })

        act(() => {
            result.current.handleWatchAccount()
        })

        expect(mockImportWatchAccount).not.toHaveBeenCalled()
        expect(mockPush).not.toHaveBeenCalled()
    })

    it('handleWatchAccount does nothing for duplicate address', () => {
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'existing',
                chains: { algorand: { address: VALID_ALGORAND_ADDRESS } },
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])

        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange(VALID_ALGORAND_ADDRESS)
        })

        act(() => {
            result.current.handleWatchAccount()
        })

        expect(mockImportWatchAccount).not.toHaveBeenCalled()
        expect(mockPush).not.toHaveBeenCalled()
    })

    it('handleWatchAccount adds the watch account through the store and names the one it returns', async () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange(VALID_ALGORAND_ADDRESS)
        })

        act(() => {
            result.current.handleWatchAccount()
        })

        expect(mockImportWatchAccount).toHaveBeenCalledWith(
            'algorand',
            VALID_ALGORAND_ADDRESS,
            undefined,
        )
        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('NameAccount', {
                account: watched('algorand', VALID_ALGORAND_ADDRESS),
                chainId: 'algorand',
            }),
        )
        expect(mockFunnel.started.mock.calls).toEqual([['watch']])
        expect(mockFunnel.added).toHaveBeenCalledWith(
            'watch',
            'algorand',
            expect.any(Array),
        )
    })

    describe('with Ethereum registered', () => {
        beforeEach(() => {
            registerEthereumChain()
        })

        afterEach(() => {
            restoreAlgorandOnlyChains()
        })

        it('imports an ENS name as an Ethereum watch account at the address it resolves to, named after it', async () => {
            mockResolution({ name: 'alice.eth', address: ETHEREUM_ADDRESS })
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange('alice.eth')
            })
            await tapWatch(result)

            expect(result.current.truncatedResolvedAddress).toBe(
                addressCodecs.get(ETHEREUM_CHAIN_ID).truncate(ETHEREUM_ADDRESS),
            )
            expect(mockImportWatchAccount).toHaveBeenCalledWith(
                ETHEREUM_CHAIN_ID,
                ETHEREUM_ADDRESS,
                'alice.eth',
            )
        })

        it("searches names on the watchable chains, so the record is the watched chain's", () => {
            renderHook(() => useWatchAccountScreen())

            const scopes = vi.mocked(useNameResolutionQuery).mock.lastCall?.[0]
            expect(scopes?.map(scope => scope.chainId)).toEqual([
                'algorand',
                ETHEREUM_CHAIN_ID,
            ])
        })

        it('tracks watching a 0x address on ethereum', async () => {
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(ETHEREUM_ADDRESS)
            })
            act(() => {
                result.current.handleWatchAccount()
            })

            await waitFor(() =>
                expect(mockFunnel.added).toHaveBeenCalledWith(
                    'watch',
                    ETHEREUM_CHAIN_ID,
                    expect.any(Array),
                ),
            )
            expect(mockImportWatchAccount).toHaveBeenCalledWith(
                ETHEREUM_CHAIN_ID,
                ETHEREUM_ADDRESS,
                undefined,
            )
        })
    })

    it('imports an NFD name on Algorand at the address it resolves to, named after it', async () => {
        mockResolution({ name: 'alice.algo', address: VALID_ALGORAND_ADDRESS })
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('alice.algo')
        })
        await tapWatch(result)

        expect(mockImportWatchAccount).toHaveBeenCalledWith(
            'algorand',
            VALID_ALGORAND_ADDRESS,
            'alice.algo',
        )
    })

    it('imports nothing for a name that resolves to nothing', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('nobody.eth')
        })
        act(() => {
            result.current.handleWatchAccount()
        })

        expect(result.current.isValidAddress).toBe(false)
        expect(mockImportWatchAccount).not.toHaveBeenCalled()
    })

    it('shows why, and stays, when the store refuses the address', async () => {
        const failure = new Error('already watched')
        mockImportWatchAccount.mockRejectedValueOnce(failure)
        mockUseAllAccounts.mockReturnValue([
            {
                id: 'existing',
                chains: { algorand: { address: OTHER_ALGORAND_ADDRESS } },
                custody: { kind: 'watch' },
            } as WalletAccount,
        ])
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange(VALID_ALGORAND_ADDRESS)
        })
        act(() => {
            result.current.handleWatchAccount()
        })

        await waitFor(() =>
            expect(mockShowError).toHaveBeenCalledWith(
                failure,
                'errors.general.title',
            ),
        )
        expect(mockPush).not.toHaveBeenCalled()
    })

    it('resolves NFD name to address when input contains a dot', () => {
        mockResolution({ name: 'alice.algo', address: VALID_ALGORAND_ADDRESS })

        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('alice.algo')
        })

        expect(result.current.isNameResolved).toBe(true)
        expect(result.current.resolvedName).toBe('alice.algo')
        expect(result.current.resolvedAddress).toBe(VALID_ALGORAND_ADDRESS)
        expect(result.current.isValidAddress).toBe(true)
    })

    it('does not resolve NFD when input has no dot', () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('alice')
        })

        expect(result.current.isNameResolved).toBe(false)
        expect(result.current.resolvedName).toBeUndefined()
    })

    it('accepts a quantum-derived address and creates a plain watch account (FR-6)', async () => {
        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange(QUANTUM_TEST_ADDRESS)
        })

        expect(result.current.isValidAddress).toBe(true)

        act(() => {
            result.current.handleWatchAccount()
        })

        expect(mockImportWatchAccount).toHaveBeenCalledWith(
            'algorand',
            QUANTUM_TEST_ADDRESS,
            undefined,
        )
        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('NameAccount', {
                account: watched('algorand', QUANTUM_TEST_ADDRESS),
                chainId: 'algorand',
            }),
        )
    })

    it('shows resolving state during NFD lookup', () => {
        mockResolution(undefined, { isLoading: true })

        const { result } = renderHook(() => useWatchAccountScreen())

        act(() => {
            result.current.handleAddressChange('alice.algo')
        })

        expect(result.current.isNameResolving).toBe(true)
    })

    describe('on a second registered chain', () => {
        it("accepts an address that chain's codec validates and watches it there", async () => {
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(
                    FIXTURE_ADDRESS.toUpperCase(),
                )
            })

            expect(result.current.isValidAddress).toBe(true)

            act(() => {
                result.current.handleWatchAccount()
            })

            expect(mockImportWatchAccount).toHaveBeenCalledWith(
                FIXTURE_CHAIN_ID,
                FIXTURE_ADDRESS.toUpperCase(),
                undefined,
            )
            await waitFor(() =>
                expect(mockPush).toHaveBeenCalledWith('NameAccount', {
                    account: watched(
                        FIXTURE_CHAIN_ID,
                        FIXTURE_ADDRESS.toUpperCase(),
                    ),
                    chainId: FIXTURE_CHAIN_ID,
                }),
            )
        })

        it('rejects an address no registered codec validates', () => {
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange('not-an-address')
            })
            act(() => {
                result.current.handleWatchAccount()
            })

            expect(result.current.isValidAddress).toBe(false)
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
        })

        it('rejects its addresses while that chain cannot watch accounts', () => {
            watchAccountsOff.add(FIXTURE_CHAIN_ID)
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(FIXTURE_ADDRESS)
            })
            act(() => {
                result.current.handleWatchAccount()
            })

            expect(result.current.isValidAddress).toBe(false)
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
        })

        it('offers every registered chain that can watch accounts to the scanner', () => {
            const { result } = renderHook(() => useWatchAccountScreen())

            expect(result.current.watchableChainIds).toEqual(
                expect.arrayContaining(['algorand', FIXTURE_CHAIN_ID]),
            )
        })

        it('leaves a chain that cannot watch accounts out of the scanner chains', () => {
            watchAccountsOff.add(FIXTURE_CHAIN_ID)
            const { result } = renderHook(() => useWatchAccountScreen())

            expect(result.current.watchableChainIds).toContain('algorand')
            expect(result.current.watchableChainIds).not.toContain(
                FIXTURE_CHAIN_ID,
            )
        })

        it("uses Algorand's copy while every chain it can watch on is in Algorand's family", () => {
            const { result } = renderHook(() => useWatchAccountScreen())

            expect(result.current.descriptionKey).toBe(
                'onboarding.watch_account.description',
            )
            expect(result.current.invalidAddressKey).toBe(
                'onboarding.watch_account.invalid_address',
            )
        })

        it('ignores a codec whose chain is not registered', () => {
            const unregisteredChainId = 'fixtureorphan' as ChainId
            const orphanAddress = `orphan-${'1'.repeat(8)}`
            if (!addressCodecs.has(unregisteredChainId)) {
                addressCodecs.register({
                    ...fixtureCodec,
                    chainId: unregisteredChainId,
                    isValid: address => address === orphanAddress,
                })
            }
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(orphanAddress)
            })

            expect(result.current.isValidAddress).toBe(false)
        })

        it('flags an address already held on that chain, compared through its codec', () => {
            mockUseAllAccounts.mockReturnValue([
                {
                    id: 'existing',
                    chains: {
                        [FIXTURE_CHAIN_ID]: { address: FIXTURE_ADDRESS },
                    },
                    custody: { kind: 'watch' },
                } as unknown as WalletAccount,
            ])
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(
                    FIXTURE_ADDRESS.toUpperCase(),
                )
            })

            expect(result.current.isDuplicateAddress).toBe(true)
        })

        it('watches on the default chain when a non-default chain registered first accepts the address too', async () => {
            const defaultChainId = DEFAULT_FIXTURE_CHAIN_ID
            registerDefaultFixtureChain()
            const { result } = renderHook(() => useWatchAccountScreen())

            act(() => {
                result.current.handleAddressChange(FIXTURE_ADDRESS)
            })
            act(() => {
                result.current.handleWatchAccount()
            })

            expect(mockImportWatchAccount).toHaveBeenCalledWith(
                defaultChainId,
                FIXTURE_ADDRESS,
                undefined,
            )
            await waitFor(() =>
                expect(mockPush).toHaveBeenCalledWith('NameAccount', {
                    account: watched(defaultChainId, FIXTURE_ADDRESS),
                    chainId: defaultChainId,
                }),
            )
        })
    })

    describe('watching by name', () => {
        const NAME = 'alice.algo'

        beforeEach(() => {
            mockResolution({ name: NAME, address: VALID_ALGORAND_ADDRESS })
        })

        it('checks the resolved name, address and scope on chain, then watches that address', async () => {
            const answer = heldVerdict()
            const { result } = renderTyped('Alice.ALGO')

            await tapWatch(result)

            expect(result.current.isVerifyingName).toBe(true)
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
            await answer('verified')

            expect(mockVerifyNameAddress.mock.calls).toEqual([
                [
                    {
                        name: NAME,
                        address: VALID_ALGORAND_ADDRESS,
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                        signal: expect.any(AbortSignal),
                    },
                ],
            ])
            expect(mockImportWatchAccount.mock.calls).toEqual([
                ['algorand', VALID_ALGORAND_ADDRESS, NAME],
            ])
            expect(mockPush).toHaveBeenCalledWith('NameAccount', {
                account: watched('algorand', VALID_ALGORAND_ADDRESS),
                chainId: 'algorand',
            })
            expect(result.current.isVerifyingName).toBe(false)
        })

        it.each([
            {
                verdict: 'mismatch',
                title: 'send_funds.destination.nfd_mismatch_title',
                body: 'send_funds.destination.nfd_mismatch_body',
            },
            {
                verdict: 'expired',
                title: 'send_funds.destination.name_expired_title',
                body: 'address_entry.name_expired_save_body',
            },
            {
                verdict: 'unavailable',
                title: 'send_funds.destination.nfd_unavailable_title',
                body: 'send_funds.destination.nfd_unavailable_body',
            },
        ] as const)(
            'adds nothing and says why when the check answers $verdict',
            async ({ verdict, title, body }) => {
                mockVerifyNameAddress.mockResolvedValue(verdict)
                const { result } = renderTyped(NAME)

                await tapWatch(result)

                expect(mockErrorToast).toHaveBeenCalledWith(
                    title,
                    body,
                    expect.anything(),
                )
                expect(mockImportWatchAccount).not.toHaveBeenCalled()
                expect(mockPush).not.toHaveBeenCalled()
                expect(result.current.isVerifyingName).toBe(false)
            },
        )

        it('shows the error and adds nothing when the check throws', async () => {
            const failure = new Error('no adapter')
            mockVerifyNameAddress.mockRejectedValueOnce(failure)
            const { result } = renderTyped(NAME)

            await tapWatch(result)

            expect(mockShowError).toHaveBeenCalledWith(
                failure,
                'errors.general.title',
            )
            expect(mockFunnel.failed).toHaveBeenCalledWith('watch', failure)
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
        })

        it('checks nothing until the user submits', async () => {
            const { result } = renderTyped(NAME)

            expect(mockVerifyNameAddress).not.toHaveBeenCalled()
            await tapWatch(result)

            expect(mockVerifyNameAddress).toHaveBeenCalledTimes(1)
        })

        it('never checks a plain address', async () => {
            mockResolution()
            const { result } = renderTyped(VALID_ALGORAND_ADDRESS)

            await tapWatch(result)

            expect(mockImportWatchAccount).toHaveBeenCalledTimes(1)
            expect(mockVerifyNameAddress).not.toHaveBeenCalled()
        })

        it("gives nothing for another name's result, even one whose address is held", async () => {
            mockResolution({
                name: 'alice2.algo',
                address: VALID_ALGORAND_ADDRESS,
            })
            heldBy(VALID_ALGORAND_ADDRESS)
            const { result } = renderTyped(NAME)

            await tapWatch(result)

            expect(result.current).toMatchObject({
                resolvedAddress: '',
                truncatedResolvedAddress: '',
                resolvedName: undefined,
                isNameResolved: false,
                isValidAddress: false,
                isDuplicateAddress: false,
            })
            expect(mockVerifyNameAddress).not.toHaveBeenCalled()
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
        })

        type View = ReturnType<typeof renderTyped>

        const INTERRUPTIONS = [
            {
                interruption: 'the field is edited',
                interrupt: ({ result }: View) =>
                    act(() => result.current.handleAddressChange('alice.alg')),
            },
            {
                interruption: 'another screen takes focus',
                interrupt: () => {
                    const onFocus = vi.mocked(useFocusEffect).mock.lastCall?.[0]
                    const onBlur = onFocus?.()
                    expect(onBlur).toEqual(expect.any(Function))
                    act(() => {
                        onBlur?.()
                    })
                },
            },
            {
                interruption: 'the screen unmounts',
                interrupt: ({ unmount }: View) => unmount(),
            },
            {
                interruption: 'the network changes',
                interrupt: ({ rerender }: View) => {
                    mockResolution(
                        { name: NAME, address: VALID_ALGORAND_ADDRESS },
                        { networkId: 'testnet' },
                    )
                    rerender()
                },
            },
        ]

        describe.each(['verified', 'mismatch'] as const)(
            'when the answer is %s but came too late',
            verdict => {
                it.each(INTERRUPTIONS)(
                    'does nothing with it once $interruption',
                    async ({ interrupt }) => {
                        const answer = heldVerdict()
                        const view = renderTyped(NAME)
                        await tapWatch(view.result)

                        interrupt(view)
                        await answer(verdict)

                        expect(mockImportWatchAccount).not.toHaveBeenCalled()
                        expect(mockPush).not.toHaveBeenCalled()
                        expect(mockErrorToast).not.toHaveBeenCalled()
                    },
                )
            },
        )

        it('keeps a plain address importing once when the abandoned check settles', async () => {
            const answer = heldVerdict()
            mockImportWatchAccount.mockImplementationOnce(
                () => new Promise(() => {}),
            )
            const { result } = renderTyped(NAME)
            await tapWatch(result)

            mockResolution()
            act(() => {
                result.current.handleAddressChange(OTHER_ALGORAND_ADDRESS)
            })
            await tapWatch(result)
            await answer('verified')
            await tapWatch(result)

            expect(mockImportWatchAccount.mock.calls).toEqual([
                ['algorand', OTHER_ALGORAND_ADDRESS, undefined],
            ])
        })

        it('checks again when the same name is retyped after a cancel, and imports once', async () => {
            const answerFirst = heldVerdict()
            const answerSecond = heldVerdict()
            const { result } = renderTyped(NAME)
            await tapWatch(result)

            act(() => {
                result.current.handleAddressChange(NAME)
            })
            await tapWatch(result)
            await answerFirst('verified')
            await answerSecond('verified')

            expect(mockVerifyNameAddress).toHaveBeenCalledTimes(2)
            expect(mockImportWatchAccount).toHaveBeenCalledTimes(1)
        })

        it('imports once, and only on the latest check, after a double tap', async () => {
            const answerFirst = heldVerdict()
            const answerSecond = heldVerdict()
            const { result } = renderTyped(NAME)

            await tapWatch(result)
            await tapWatch(result)
            await answerFirst('verified')

            expect(mockImportWatchAccount).not.toHaveBeenCalled()
            await answerSecond('verified')
            expect(mockImportWatchAccount).toHaveBeenCalledTimes(1)
        })

        it('watches on the chain the name was found on, not the default one', async () => {
            registerDefaultFixtureChain()
            mockResolution(
                { name: 'alice.eth', address: FIXTURE_ADDRESS },
                { chainId: FIXTURE_CHAIN_ID },
            )
            const { result } = renderTyped('alice.eth')

            await tapWatch(result)

            expect(mockImportWatchAccount.mock.calls).toEqual([
                [FIXTURE_CHAIN_ID, FIXTURE_ADDRESS, 'alice.eth'],
            ])
        })

        it('flags a name whose address is already held, without checking it', async () => {
            heldBy(VALID_ALGORAND_ADDRESS)
            const { result } = renderTyped(NAME)

            await tapWatch(result)

            expect(result.current.isDuplicateAddress).toBe(true)
            expect(mockVerifyNameAddress).not.toHaveBeenCalled()
            expect(mockImportWatchAccount).not.toHaveBeenCalled()
        })

        it('reports a failed search and retries it when the same name is entered again', () => {
            mockResolution(undefined, { isError: true })
            const { result } = renderTyped(NAME)

            expect(result.current.isNameLookupFailed).toBe(true)
            expect(result.current.isValidAddress).toBe(false)
            expect(mockRetry).not.toHaveBeenCalled()

            act(() => {
                result.current.handleAddressChange(NAME)
            })

            expect(mockRetry).toHaveBeenCalledTimes(1)
        })

        it('strips the whitespace a pasted name brings with it', async () => {
            const { result } = renderTyped(` ${NAME}\n`)

            await tapWatch(result)

            expect(result.current.address).toBe(NAME)
            expect(mockImportWatchAccount).toHaveBeenCalledWith(
                'algorand',
                VALID_ALGORAND_ADDRESS,
                NAME,
            )
        })

        it.each([
            { shape: 'no chain accepts', address: 'not-an-address' },
            {
                shape: "another chain's than the one searched",
                address: FIXTURE_ADDRESS,
            },
        ])(
            'stays invalid when the search returns an address $shape',
            async ({ address }) => {
                mockResolution({ name: NAME, address })
                const { result } = renderTyped(NAME)

                await tapWatch(result)

                expect(result.current.isValidAddress).toBe(false)
                expect(mockVerifyNameAddress).not.toHaveBeenCalled()
                expect(mockImportWatchAccount).not.toHaveBeenCalled()
            },
        )
    })
})
