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
import { capabilityState } from '@test-utils/capability-mock'
import { registerAlgorandAccountsAdapter } from '@test-utils/algorandAccountsAdapter'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useCreateQuantumAccount } from '../useCreateQuantumAccount'

const mockBuildSingleKeyAccount = vi.fn()
const chainState = { mintsPostQuantumKind: true }
vi.mock('@perawallet/wallet-core-accounts', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-accounts')
    >('@perawallet/wallet-core-accounts')
    return {
        ...actual,
        ensureAccountsWritable: async () => {},
        postQuantumKeyKindOf: (chainId: ChainId) =>
            chainState.mintsPostQuantumKind
                ? actual.postQuantumKeyKindOf(chainId)
                : undefined,
        useCreateAccount: () => ({
            buildSingleKeyAccount: mockBuildSingleKeyAccount,
        }),
    }
})

const mockPush = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ push: mockPush }),
}))

const mockShowError = vi.fn()
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@hooks/useCapability', async () =>
    (await import('@test-utils/capability-mock')).capabilityHookMock(),
)

const mockTrackChainOnboardingEvent = vi.fn()
vi.mock('../../utils', async () => ({
    ...(await vi.importActual<object>('../../utils')),
    trackChainOnboardingEvent: (...args: unknown[]) =>
        mockTrackChainOnboardingEvent(...args),
}))

vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-shared')),
    deferToNextCycle: (callback: () => Promise<void>) => callback(),
}))

const ACCOUNT = { id: 'new', chains: {} }
const RETURN_TO = {
    name: 'RekeyToQuantum',
    params: {
        screen: 'RekeyToQuantumSelectTarget',
        params: { sourceAddress: 'SRC' },
    },
} as never

const render = (chainId: ChainId = 'algorand') =>
    renderHook(() => useCreateQuantumAccount({ chainId, returnTo: RETURN_TO }))

describe('useCreateQuantumAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerAlgorandAccountsAdapter()
        capabilityState.reset()
        chainState.mintsPostQuantumKind = true
    })

    it('can create when the capability is on and the chain mints a Quantum kind', () => {
        const { result } = render()

        expect(result.current.canCreateQuantumAccount).toBe(true)
    })

    it('cannot create while quantum accounts are off', async () => {
        capabilityState.turnOff('quantumAccounts')
        const { result } = render()

        await act(async () => {
            result.current.createQuantumAccount()
        })

        expect(result.current.canCreateQuantumAccount).toBe(false)
        expect(mockBuildSingleKeyAccount).not.toHaveBeenCalled()
    })

    it('cannot create on a chain with no post-quantum kind', async () => {
        chainState.mintsPostQuantumKind = false
        const { result } = render()

        await act(async () => {
            result.current.createQuantumAccount()
        })

        expect(result.current.canCreateQuantumAccount).toBe(false)
        expect(mockBuildSingleKeyAccount).not.toHaveBeenCalled()
    })

    it('builds the account, tracks the event and hands it to naming', async () => {
        mockBuildSingleKeyAccount.mockResolvedValue(ACCOUNT)
        const { result } = render()

        await act(async () => {
            result.current.createQuantumAccount()
        })

        expect(mockBuildSingleKeyAccount).toHaveBeenCalledTimes(1)
        expect(mockTrackChainOnboardingEvent).toHaveBeenCalledWith(
            expect.anything(),
            'algorand',
        )
        expect(mockPush).toHaveBeenCalledWith('AddAccount', {
            screen: 'NameAccount',
            params: {
                account: ACCOUNT,
                returnTo: RETURN_TO,
                chainId: 'algorand',
            },
        })
        expect(result.current.isCreatingQuantumAccount).toBe(false)
    })

    it('shows the Quantum creating title while the key generates', () => {
        mockBuildSingleKeyAccount.mockReturnValue(new Promise(() => {}))
        const { result } = render()

        act(() => {
            result.current.createQuantumAccount()
        })

        expect(result.current.isCreatingQuantumAccount).toBe(true)
        expect(result.current.creatingTitleKey).toBe(
            'onboarding.add_account.quantum_creating_title',
        )
    })

    it('shows the error and lets the user try again when keygen throws', async () => {
        const error = new Error('keygen failed')
        mockBuildSingleKeyAccount.mockRejectedValue(error)
        const { result } = render()

        await act(async () => {
            result.current.createQuantumAccount()
        })

        expect(mockShowError).toHaveBeenCalledWith(
            error,
            'onboarding.create_account.error_title',
        )
        expect(mockPush).not.toHaveBeenCalled()
        expect(result.current.isCreatingQuantumAccount).toBe(false)
    })

    it('builds once when tapped twice while generating', async () => {
        let resolveBuild: (account: unknown) => void = () => {}
        mockBuildSingleKeyAccount.mockReturnValue(
            new Promise(resolve => {
                resolveBuild = resolve
            }),
        )
        const { result } = render()

        await act(async () => {
            result.current.createQuantumAccount()
            result.current.createQuantumAccount()
        })

        expect(result.current.isCreatingQuantumAccount).toBe(true)
        expect(mockBuildSingleKeyAccount).toHaveBeenCalledTimes(1)

        await act(async () => {
            resolveBuild(ACCOUNT)
        })
    })
})
