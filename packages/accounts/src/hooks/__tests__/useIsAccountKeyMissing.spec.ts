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

// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useAccountRecoveryStore } from '../../store'
import { useIsAccountKeyMissing } from '../useIsAccountKeyMissing'

describe('useIsAccountKeyMissing', () => {
    beforeEach(() => {
        useAccountRecoveryStore.getState().resetState()
    })

    test('is false for an account the reconciliation did not flag', () => {
        const { result } = renderHook(() => useIsAccountKeyMissing('a'))

        expect(result.current).toBe(false)
    })

    test('is true for an account whose key the reconciliation found gone', () => {
        const { result } = renderHook(() => useIsAccountKeyMissing('a'))

        act(() => {
            useAccountRecoveryStore.getState().setReconciliation({
                foundAccounts: [],
                keylessAccountIds: ['a'],
            })
        })

        expect(result.current).toBe(true)
    })

    test('is false for a different account than the one flagged', () => {
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [],
            keylessAccountIds: ['a'],
        })

        const { result } = renderHook(() => useIsAccountKeyMissing('b'))

        expect(result.current).toBe(false)
    })
})
