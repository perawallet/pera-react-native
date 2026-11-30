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
import { renderHook, act } from '@testing-library/react'
import { useRekeyToQuantumSelectTargetScreen } from '../useRekeyToQuantumSelectTargetScreen'
import {
    registerTargetFixtureChain,
    sourceAccount,
    targetA,
    targetB,
} from '../../../__tests__/authorityTargetFixture'

const mockNavigate = vi.fn()
const mockCreateQuantumAccount = vi.fn()
const mockCreateState = {
    canCreateQuantumAccount: true,
    isCreatingQuantumAccount: false,
}
const mockUseCreateQuantumAccount = vi.fn((_params: unknown) => ({
    ...mockCreateState,
    createQuantumAccount: mockCreateQuantumAccount,
}))
vi.mock('@modules/onboarding', () => ({
    useCreateQuantumAccount: (params: unknown) =>
        mockUseCreateQuantumAccount(params),
}))
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
    }),
}))

vi.mock('@react-navigation/native', () => ({
    useRoute: () => ({
        params: { sourceAddress: 'SRC' },
    }),
}))

// The real target lookup, so the screen lists what the fixture chain accepts.
vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
}))

describe('useRekeyToQuantumSelectTargetScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCreateState.canCreateQuantumAccount = true
        mockCreateState.isCreatingQuantumAccount = false
    })

    it('lists the targets the chain accepts under its quantum kinds', () => {
        const adapter = registerTargetFixtureChain(
            [
                { id: 'fixture-quantum', category: 'postQuantum' },
                { id: 'fixture-standard', category: 'standard' },
            ],
            { 'fixture-quantum': ['A'], 'fixture-standard': ['B'] },
        )

        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        expect(result.current.targets).toEqual([targetA])
        expect(adapter.authority!.isEligibleTarget).toHaveBeenCalledWith(
            'fixture-quantum',
            targetA,
            sourceAccount,
            [sourceAccount, targetA, targetB],
            expect.objectContaining({ chainId: 'algorand' }),
        )
    })

    it('lists nothing when the chain files no kind under quantum', () => {
        registerTargetFixtureChain(
            [{ id: 'fixture-standard', category: 'standard' }],
            { 'fixture-standard': ['A', 'B'] },
        )

        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        expect(result.current.targets).toEqual([])
    })

    it("scopes the target rows to the chain the new authority's address is on", () => {
        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        expect(result.current.chainId).toBe('algorand')
    })

    it('handleSelect navigates to the Confirm screen with source and target addresses', () => {
        registerTargetFixtureChain(
            [{ id: 'fixture-quantum', category: 'postQuantum' }],
            { 'fixture-quantum': ['A'] },
        )
        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        act(() => {
            result.current.handleSelect(targetA)
        })

        expect(mockNavigate).toHaveBeenCalledWith('RekeyToQuantum', {
            screen: 'RekeyToQuantumConfirm',
            params: {
                sourceAddress: 'SRC',
                targetAddress: 'A',
            },
        })
    })

    it('creates the account and returns to this picker after naming', () => {
        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        act(() => {
            result.current.handleCreateQuantumAccount()
        })

        expect(mockUseCreateQuantumAccount).toHaveBeenCalledWith({
            chainId: 'algorand',
            returnTo: {
                name: 'RekeyToQuantum',
                params: {
                    screen: 'RekeyToQuantumSelectTarget',
                    params: { sourceAddress: 'SRC' },
                },
            },
        })
        expect(mockCreateQuantumAccount).toHaveBeenCalledTimes(1)
    })

    it('exposes whether a Quantum account can be created and is being created', () => {
        mockCreateState.canCreateQuantumAccount = false
        mockCreateState.isCreatingQuantumAccount = true

        const { result } = renderHook(() =>
            useRekeyToQuantumSelectTargetScreen(),
        )

        expect(result.current.canCreateQuantumAccount).toBe(false)
        expect(result.current.isCreatingQuantumAccount).toBe(true)
    })
})
