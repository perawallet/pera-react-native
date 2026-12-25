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
import { useAccountFlowReturnStore } from '../useAccountFlowReturnStore'
import { useExitAccountFlow } from '../useExitAccountFlow'

const mocks = vi.hoisted(() => ({ accounts: [] as object[] }))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<object>()),
    getAllAccounts: () => mocks.accounts,
}))

const mockNavigate = vi.fn()
const mockReset = vi.fn()

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({
        navigate: mockNavigate,
        reset: mockReset,
    }),
}))

const mockFinishCameraTab = vi.fn()

vi.mock('@hooks/useFinishCameraTab', () => ({
    useFinishCameraTab: () => ({ finishCameraTab: mockFinishCameraTab }),
}))

const mockSetIsOnboarding = vi.fn()
let mockIsOnboarding = false

vi.mock('../useOnboardingStore', () => ({
    useIsOnboarding: () => ({
        isOnboarding: mockIsOnboarding,
        setIsOnboarding: mockSetIsOnboarding,
    }),
}))

describe('useExitAccountFlow', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockIsOnboarding = false
        mocks.accounts = [{}]
        useAccountFlowReturnStore.getState().clearReturnTo()
    })

    it('navigates to TabBar Home when not in onboarding flow', () => {
        mockIsOnboarding = false

        const { result } = renderHook(() => useExitAccountFlow())

        act(() => {
            result.current.exitAccountFlow()
        })

        expect(mockReset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'TabBar', params: { screen: 'Home' } }],
        })
        expect(mockSetIsOnboarding).not.toHaveBeenCalled()
    })

    it('finishes a camera tab after the normal exit', () => {
        const { result } = renderHook(() => useExitAccountFlow())

        act(() => {
            result.current.exitAccountFlow()
        })

        expect(mockReset).toHaveBeenCalled()
        expect(mockFinishCameraTab).toHaveBeenCalledWith()
    })

    it('exits the same way after a failed import but tells a camera tab it failed', () => {
        const { result } = renderHook(() => useExitAccountFlow())

        act(() => {
            result.current.exitFailedAccountFlow()
        })

        expect(mockReset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'TabBar', params: { screen: 'Home' } }],
        })
        expect(mockFinishCameraTab).toHaveBeenCalledWith('failed')
    })

    it.each(['exitAccountFlow', 'exitFailedAccountFlow'] as const)(
        'starts onboarding over when %s leaves a wallet that is still empty',
        exit => {
            mockIsOnboarding = true
            mocks.accounts = []
            const { result } = renderHook(() => useExitAccountFlow())

            act(() => result.current[exit]())

            expect(mockReset).toHaveBeenCalledExactlyOnceWith({
                index: 0,
                routes: [{ name: 'OnboardingHome' }],
            })
            // An account a later backup sync brings in must open the wallet.
            expect(mockSetIsOnboarding).toHaveBeenCalledWith(false)
            expect(mockFinishCameraTab).toHaveBeenCalledOnce()
        },
    )

    it('sets isOnboarding to false when in onboarding flow', () => {
        mockIsOnboarding = true

        const { result } = renderHook(() => useExitAccountFlow())

        act(() => {
            result.current.exitAccountFlow()
        })

        expect(mockSetIsOnboarding).toHaveBeenCalledWith(false)
        expect(mockNavigate).not.toHaveBeenCalled()
        expect(mockReset).not.toHaveBeenCalled()
    })

    it('navigates to a provided return target instead of Home', () => {
        const returnTo = {
            name: 'PeraCard',
            params: {
                screen: 'CardOnboarding',
                params: { screen: 'CardOnboardingStatus' },
            },
        }

        const { result } = renderHook(() => useExitAccountFlow())

        act(() => {
            result.current.exitAccountFlow(returnTo)
        })

        expect(mockNavigate).toHaveBeenCalledWith(
            returnTo.name,
            returnTo.params,
            { pop: true },
        )
        expect(mockReset).not.toHaveBeenCalled()
        expect(mockSetIsOnboarding).not.toHaveBeenCalled()
    })

    describe('with a return target set for the visit', () => {
        const visitReturnTo = {
            name: 'RekeyToLedger',
            params: {
                screen: 'RekeyToLedgerSelectTarget',
                params: { sourceAddress: 'SRC' },
            },
        }

        beforeEach(() => {
            useAccountFlowReturnStore.getState().setReturnTo(visitReturnTo)
        })

        it('returns to it from an exit that names no target, then forgets it', () => {
            const { result } = renderHook(() => useExitAccountFlow())

            act(() => {
                result.current.exitAccountFlow()
            })

            expect(mockNavigate).toHaveBeenCalledWith(
                visitReturnTo.name,
                visitReturnTo.params,
                { pop: true },
            )
            expect(mockReset).not.toHaveBeenCalled()
            expect(useAccountFlowReturnStore.getState().returnTo).toBeNull()
        })

        it('returns to it after a failed import too', () => {
            const { result } = renderHook(() => useExitAccountFlow())

            act(() => {
                result.current.exitFailedAccountFlow()
            })

            expect(mockNavigate).toHaveBeenCalledWith(
                visitReturnTo.name,
                visitReturnTo.params,
                { pop: true },
            )
        })

        it('lets a target threaded from the route win', () => {
            const routeReturnTo = { name: 'PeraCard' }
            const { result } = renderHook(() => useExitAccountFlow())

            act(() => {
                result.current.exitAccountFlow(routeReturnTo)
            })

            expect(mockNavigate).toHaveBeenCalledWith('PeraCard', undefined, {
                pop: true,
            })
        })
    })
})
