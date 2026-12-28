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
import {
    REKEY_TARGETS,
    type RekeyTargetName,
} from '../../../constants/rekeyTargets'
import {
    registerTargetFixtureChain,
    sourceAccount,
    targetA,
    targetB,
} from '../../../screens/__tests__/authorityTargetFixture'
import { useRekeySelectTargetScreen } from '../useRekeySelectTargetScreen'

import type { AuthorityTargetCategory } from '@perawallet/wallet-core-accounts'

const mockNavigate = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
    }),
}))

const mockOpenAddAccountFlow = vi.fn()
vi.mock('@modules/onboarding', () => ({
    useOpenAddAccountFlow: () => ({
        openAddAccountFlow: mockOpenAddAccountFlow,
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

type Case = {
    name: RekeyTargetName
    category: AuthorityTargetCategory
    otherCategory: AuthorityTargetCategory
    parentRoute: string
    addAccountTarget: object
}

const CASES: Case[] = [
    {
        name: 'standard',
        category: 'standard',
        otherCategory: 'hardware',
        parentRoute: 'RekeyToStandard',
        addAccountTarget: { screen: 'AddAccountHome' },
    },
    {
        name: 'ledger',
        category: 'hardware',
        otherCategory: 'standard',
        parentRoute: 'RekeyToLedger',
        addAccountTarget: { screen: 'ImportAccountOptions' },
    },
    {
        name: 'shared',
        category: 'shared',
        otherCategory: 'standard',
        parentRoute: 'RekeyToShared',
        addAccountTarget: {
            screen: 'AddAccountOptions',
            params: { chainId: 'algorand' },
        },
    },
]

describe.each(CASES)(
    'useRekeySelectTargetScreen for $name',
    ({ name, category, otherCategory, parentRoute, addAccountTarget }) => {
        const kindId = `fixture-${category}`
        const otherKindId = `fixture-${otherCategory}`
        const renderScreenHook = () =>
            renderHook(() => useRekeySelectTargetScreen(REKEY_TARGETS[name]))

        beforeEach(() => {
            vi.clearAllMocks()
        })

        it('lists the targets the chain accepts under its category', () => {
            const adapter = registerTargetFixtureChain(
                [
                    { id: kindId, category },
                    { id: otherKindId, category: otherCategory },
                ],
                { [kindId]: ['A'], [otherKindId]: ['B'] },
            )

            const { result } = renderScreenHook()

            expect(result.current.targets).toEqual([targetA])
            expect(adapter.authority!.isEligibleTarget).toHaveBeenCalledWith(
                kindId,
                targetA,
                sourceAccount,
                [sourceAccount, targetA, targetB],
                expect.objectContaining({ chainId: 'algorand' }),
            )
        })

        it('lists nothing when the chain files no kind under its category', () => {
            registerTargetFixtureChain(
                [{ id: otherKindId, category: otherCategory }],
                { [otherKindId]: ['A', 'B'] },
            )

            const { result } = renderScreenHook()

            expect(result.current.targets).toEqual([])
        })

        it("scopes the target rows to the chain the new authority's address is on", () => {
            const { result } = renderScreenHook()

            expect(result.current.chainId).toBe('algorand')
        })

        it('handleSelect navigates to the Confirm screen with source and target addresses', () => {
            registerTargetFixtureChain([{ id: kindId, category }], {
                [kindId]: ['A'],
            })
            const { result } = renderScreenHook()

            act(() => {
                result.current.handleSelect(targetA)
            })

            expect(mockNavigate).toHaveBeenCalledWith(parentRoute, {
                screen: `${parentRoute}Confirm`,
                params: {
                    sourceAddress: 'SRC',
                    targetAddress: 'A',
                },
            })
        })

        it('handleAddAccount opens Add Account and returns to this picker', () => {
            const { result } = renderScreenHook()

            act(() => {
                result.current.handleAddAccount()
            })

            expect(mockOpenAddAccountFlow).toHaveBeenCalledWith(
                addAccountTarget,
                {
                    name: parentRoute,
                    params: {
                        screen: `${parentRoute}SelectTarget`,
                        params: { sourceAddress: 'SRC' },
                    },
                },
            )
        })
    },
)
