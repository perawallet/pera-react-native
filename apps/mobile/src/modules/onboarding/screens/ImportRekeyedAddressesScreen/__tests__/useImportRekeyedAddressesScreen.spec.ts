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
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { useImportRekeyedAddressesScreen } from '../useImportRekeyedAddressesScreen'
import { useRoute } from '@react-navigation/native'
import {
    useAllAccounts,
    useAddAccounts,
    useSelectedAccountId,
} from '@perawallet/wallet-core-accounts'
import { useExitAccountFlow } from '@modules/onboarding/hooks'

// Real rekeyed candidates are watch accounts WITHOUT keyPairId; the discovered
// auth address lives in the chain-state slice, not on the account.
const MOCK_ACCOUNTS = [
    {
        id: '1',
        name: '',
        custody: { kind: 'watch' } as const,
        chains: { algorand: { address: 'ACC1' } },
    },
    {
        id: '2',
        name: '',
        custody: { kind: 'watch' } as const,
        chains: { algorand: { address: 'ACC2' } },
    },
]

vi.mock('@react-navigation/native', () => ({
    useRoute: vi.fn(),
}))

const mockStoreAccounts: { current: unknown[] } = { current: [] }

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: vi.fn(),
    useAddAccounts: vi.fn(),
    useSelectedAccountId: vi.fn(),
    addressOn: (
        account: { chains: Record<string, { address: string }> },
        scope: { chainId: string },
    ) => account.chains[scope.chainId]?.address,
    getAllAccounts: () => mockStoreAccounts.current,
}))

vi.mock('@hooks/useLanguage')

const mockHaptics = vi.hoisted(() => ({ success: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@modules/onboarding/hooks', () => ({
    useExitAccountFlow: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<Record<string, unknown>>()),
    deferToNextCycle: (cb: () => void) => setTimeout(cb, 0),
}))

describe('useImportRekeyedAddressesScreen', () => {
    const mockExitAccountFlow = vi.fn()
    const mockAddAccounts = vi.fn()
    const mockSetSelectedAccountId = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        mockStoreAccounts.current = []

        vi.mocked(useRoute).mockReturnValue({
            params: { accounts: MOCK_ACCOUNTS, hasImportedAccounts: true },
        } as unknown as ReturnType<typeof useRoute>)

        vi.mocked(useAllAccounts).mockReturnValue([])

        vi.mocked(useAddAccounts).mockReturnValue({
            addAccounts: mockAddAccounts,
        })

        vi.mocked(useSelectedAccountId).mockReturnValue({
            selectedAccountId: null,
            setSelectedAccountId: mockSetSelectedAccountId,
        })

        vi.mocked(useExitAccountFlow).mockReturnValue({
            exitAccountFlow: mockExitAccountFlow,
            exitFailedAccountFlow: vi.fn(),
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('initializes with no accounts selected', () => {
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        expect(result.current.selectedAddresses.size).toBe(0)
        expect(result.current.canContinue).toBe(false)
    })

    it('toggling selection updates state', () => {
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        act(() => {
            result.current.toggleSelection('ACC1')
        })

        expect(result.current.selectedAddresses.has('ACC1')).toBe(true)
        expect(result.current.selectedAddresses.has('ACC2')).toBe(false)
        expect(result.current.canContinue).toBe(true)

        act(() => {
            result.current.toggleSelection('ACC1')
        })

        expect(result.current.selectedAddresses.size).toBe(0)
        expect(result.current.canContinue).toBe(false)
    })

    it('tracks already imported addresses without selecting any', () => {
        vi.mocked(useAllAccounts).mockReturnValue([
            { ...MOCK_ACCOUNTS[0] }, // ACC1 is already imported
        ])

        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        expect(result.current.alreadyImportedAddresses.has('ACC1')).toBe(true)
        expect(result.current.selectedAddresses.size).toBe(0)
    })

    it('handleContinue imports selected accounts and finishes onboarding', () => {
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        // Select both accounts
        act(() => {
            result.current.toggleSelection('ACC1')
            result.current.toggleSelection('ACC2')
        })

        act(() => {
            result.current.handleContinue()
        })

        // Immediate state update
        expect(result.current.isImporting).toBe(true)

        // Run deferred task
        act(() => {
            vi.runAllTimers()
        })

        expect(mockAddAccounts).toHaveBeenCalledWith(MOCK_ACCOUNTS)
        expect(mockHaptics.success).toHaveBeenCalledTimes(1)
        // Pin the persisted shape: watch with no key, never a signer type.
        const persisted = mockAddAccounts.mock.calls[0][0] as Array<{
            custody: { kind: string }
            chains: Record<string, { keyPairId?: string }>
        }>
        for (const account of persisted) {
            expect(account.custody.kind).toBe('watch')
            expect(account.chains.algorand.keyPairId).toBeUndefined()
        }
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        expect(mockExitAccountFlow).toHaveBeenCalled()
    })

    it('adds only the picked accounts, so one added since render survives', () => {
        mockStoreAccounts.current = [
            {
                id: 'c',
                custody: { kind: 'local', seed: null },
                chains: {
                    algorand: { address: 'CONCURRENT', keyPairId: 'pkc' },
                },
            },
        ]

        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        act(() => {
            result.current.toggleSelection('ACC1')
        })
        act(() => {
            result.current.handleContinue()
        })
        act(() => {
            vi.runAllTimers()
        })

        expect(mockAddAccounts).toHaveBeenCalledWith([MOCK_ACCOUNTS[0]])
    })

    it('handleContinue exits flow without importing if no accounts selected', () => {
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        expect(result.current.selectedAddresses.size).toBe(0)

        act(() => {
            result.current.handleContinue()
        })

        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(mockHaptics.success).toHaveBeenCalledTimes(1)
        expect(mockAddAccounts).not.toHaveBeenCalled()
        expect(mockSetSelectedAccountId).not.toHaveBeenCalled()
        expect(result.current.isImporting).toBe(false)
    })

    it('plays no success haptic on skip or an empty continue when nothing was imported before it', () => {
        vi.mocked(useRoute).mockReturnValue({
            params: { accounts: MOCK_ACCOUNTS },
        } as unknown as ReturnType<typeof useRoute>)
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        act(() => {
            result.current.handleSkip()
        })
        act(() => {
            result.current.handleContinue()
        })

        expect(mockExitAccountFlow).toHaveBeenCalledTimes(2)
        expect(mockHaptics.success).not.toHaveBeenCalled()
    })

    it('still plays success after picking accounts when nothing was imported before', () => {
        vi.mocked(useRoute).mockReturnValue({
            params: { accounts: MOCK_ACCOUNTS },
        } as unknown as ReturnType<typeof useRoute>)
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())

        act(() => {
            result.current.toggleSelection('ACC1')
        })
        act(() => {
            result.current.handleContinue()
        })
        act(() => {
            vi.runAllTimers()
        })

        expect(mockHaptics.success).toHaveBeenCalledTimes(1)
    })

    it('handleSkip exits the account flow', () => {
        const { result } = renderHook(() => useImportRekeyedAddressesScreen())
        act(() => {
            result.current.handleSkip()
        })
        expect(mockExitAccountFlow).toHaveBeenCalled()
        expect(mockHaptics.success).toHaveBeenCalledTimes(1)
    })
})
