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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const mockBuildHd = vi.fn()
const mockBuildNext = vi.fn()
let mockHasHDWallet = false
let mockHasMultipleHdSeeds = false

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useCreateAccount: () => ({ buildHdWalletAccount: mockBuildHd }),
    useCreateNextHDAccount: () => ({
        buildNextHDAccount: mockBuildNext,
        hasHDWallet: mockHasHDWallet,
    }),
    useHdSeedGroups: () => ({
        hasMultipleHdSeeds: mockHasMultipleHdSeeds,
    }),
}))

// `@routes/navigationRef` is resolved eagerly, so the mock factory runs before
// the test body — declare the spies via vi.hoisted so they're initialized in time.
const mockDispatch = vi.hoisted(() => vi.fn())
const mockGetCurrentRoute = vi.hoisted(() =>
    vi.fn((): { name: string } => ({ name: 'CardOnboardingStatus' })),
)
vi.mock('@routes/navigationRef', () => ({
    navigationRef: {
        dispatch: mockDispatch,
        getCurrentRoute: mockGetCurrentRoute,
    },
}))

// Tag the push action so we can assert what was dispatched without coupling to
// React Navigation's internal action shape.
const mockPush = vi.hoisted(() =>
    vi.fn((name: string, params: unknown) => ({ kind: 'push', name, params })),
)
vi.mock('@react-navigation/native', () => ({
    StackActions: { push: mockPush },
}))

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({
        showError: mockShowError,
    }),
}))

vi.mock('@hooks/useLanguage')

import { useCardAddAccount } from '../useCardAddAccount'

const RETURN_TO = {
    name: 'PeraCard',
    params: {
        screen: 'CardOnboarding',
        params: {
            screen: 'CardOnboardingStatus',
            params: { autoConnectSelected: true },
        },
    },
}

const NEW_ACCOUNT = {
    chains: { algorand: { address: 'NEW' } },
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
} as WalletAccount

beforeEach(() => {
    vi.clearAllMocks()
    mockHasHDWallet = false
    mockHasMultipleHdSeeds = false
    mockBuildHd.mockResolvedValue(NEW_ACCOUNT)
    mockBuildNext.mockResolvedValue(NEW_ACCOUNT)
})

describe('useCardAddAccount', () => {
    it('lets the user pick a wallet when there are multiple HD wallets', async () => {
        mockHasHDWallet = true
        mockHasMultipleHdSeeds = true
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('AddAccount', {
                screen: 'SelectHDWallet',
                params: { chainId: 'algorand', returnTo: RETURN_TO },
            }),
        )
        // Pushed (not navigated) so PeraCard stays beneath for the returnTo.
        expect(mockDispatch).toHaveBeenCalledWith(
            mockPush.mock.results[0].value,
        )
        expect(mockBuildNext).not.toHaveBeenCalled()
    })

    it('builds the next account and goes straight to NameAccount for a single HD wallet', async () => {
        mockHasHDWallet = true
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        await waitFor(() => expect(mockBuildNext).toHaveBeenCalled())
        // The push is deferred a frame past the sheet teardown, so it lands
        // after the build resolves rather than in the same tick.
        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('AddAccount', {
                screen: 'NameAccount',
                params: { account: NEW_ACCOUNT, returnTo: RETURN_TO },
            }),
        )
    })

    it('builds once when tapped again before the naming screen opens', async () => {
        mockHasHDWallet = true
        const { result } = renderHook(() => useCardAddAccount())

        act(() => {
            result.current.handleCreateAccount()
            result.current.handleCreateAccount()
        })
        await waitFor(() => expect(mockDispatch).toHaveBeenCalled())

        expect(mockBuildNext).toHaveBeenCalledTimes(1)
        expect(mockDispatch).toHaveBeenCalledTimes(1)
    })

    it('builds nothing while an account is being named', () => {
        mockHasHDWallet = true
        mockGetCurrentRoute.mockReturnValueOnce({ name: 'NameAccount' })
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        expect(mockBuildNext).not.toHaveBeenCalled()
    })

    it('can create again after a failed build', async () => {
        mockHasHDWallet = true
        mockBuildNext.mockRejectedValueOnce(new Error('derive failed'))
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())
        await waitFor(() => expect(mockShowError).toHaveBeenCalled())
        act(() => result.current.handleCreateAccount())

        await waitFor(() => expect(mockBuildNext).toHaveBeenCalledTimes(2))
    })

    it('creates a universal wallet then names it when there is no HD wallet', async () => {
        mockHasHDWallet = false
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        await waitFor(() =>
            expect(mockBuildHd).toHaveBeenCalledWith({
                account: 0,
                keyIndex: 0,
            }),
        )
        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('AddAccount', {
                screen: 'NameAccount',
                params: { account: NEW_ACCOUNT, returnTo: RETURN_TO },
            }),
        )
    })

    it('falls back to the wallet picker when the build returns null', async () => {
        mockHasHDWallet = true
        mockBuildNext.mockResolvedValue(null)
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        await waitFor(() =>
            expect(mockPush).toHaveBeenCalledWith('AddAccount', {
                screen: 'SelectHDWallet',
                params: { chainId: 'algorand', returnTo: RETURN_TO },
            }),
        )
        expect(mockShowError).not.toHaveBeenCalled()
    })

    it('shows an error toast when account creation throws', async () => {
        mockHasHDWallet = true
        mockBuildNext.mockRejectedValue(new Error('nope'))
        const { result } = renderHook(() => useCardAddAccount())

        act(() => result.current.handleCreateAccount())

        await waitFor(() =>
            expect(mockShowError).toHaveBeenCalledWith(
                expect.any(Error),
                'onboarding.create_account.error_title',
            ),
        )
        expect(mockPush).not.toHaveBeenCalled()
    })
})
