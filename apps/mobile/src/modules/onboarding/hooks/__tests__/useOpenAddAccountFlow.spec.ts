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
import { useOpenAddAccountFlow } from '../useOpenAddAccountFlow'

const mockNavigate = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ navigate: mockNavigate }),
}))

const RETURN_TO = {
    name: 'RekeyToShared',
    params: {
        screen: 'RekeyToSharedSelectTarget',
        params: { sourceAddress: 'SRC' },
    },
}

describe('useOpenAddAccountFlow', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useAccountFlowReturnStore.getState().clearReturnTo()
    })

    it('holds the return target for the visit and opens Add Account at the target screen', () => {
        const { result } = renderHook(() => useOpenAddAccountFlow())

        act(() => {
            result.current.openAddAccountFlow(
                {
                    screen: 'AddAccountOptions',
                    params: { chainId: 'algorand' },
                },
                RETURN_TO,
            )
        })

        expect(useAccountFlowReturnStore.getState().returnTo).toEqual(RETURN_TO)
        expect(mockNavigate).toHaveBeenCalledWith('AddAccount', {
            screen: 'AddAccountOptions',
            params: { chainId: 'algorand' },
        })
    })
})
