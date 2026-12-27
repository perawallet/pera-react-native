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

import { renderHook } from '@test-utils/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    query: {} as Record<string, unknown>,
    hasInternet: true,
    refetch: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-card', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-card')),
    useCardTransactionsQuery: () => mocks.query,
}))
vi.mock('@modules/network', () => ({
    useNetworkStatus: () => ({ hasInternet: mocks.hasInternet }),
}))

import { useRecentCardTransactions } from '../useRecentCardTransactions'
import { registerAlgorandCardAdapter } from '@test-utils/cardChainAdapter'

const loadState = (query: object, hasInternet = true) => {
    mocks.hasInternet = hasInternet
    mocks.query = {
        transactions: [],
        isLoading: false,
        isPending: false,
        isPaused: false,
        isError: false,
        isFetching: false,
        refetch: mocks.refetch,
        ...query,
    }
    return renderHook(() => useRecentCardTransactions()).result.current
        .loadState
}

describe('useRecentCardTransactions', () => {
    beforeEach(() => {
        registerAlgorandCardAdapter()
        mocks.refetch.mockClear()
    })

    it('reports a failed read as an error that can be retried', () => {
        const state = loadState({ isError: true })

        expect(state).toMatchObject({ isError: true, isOffline: false })
        state.onRetry()
        expect(mocks.refetch).toHaveBeenCalledTimes(1)
    })

    it.each([
        [
            'the first read waits for a connection',
            { isPending: true, isPaused: true },
            true,
        ],
        ['a read failed without internet', { isError: true }, false],
    ])('is offline when %s', (_, query, hasInternet) => {
        expect(loadState(query, hasInternet).isOffline).toBe(true)
    })

    it('stays a plain empty list when only a refresh waits for a connection', () => {
        expect(loadState({ isPaused: true })).toMatchObject({
            isOffline: false,
            isError: false,
        })
    })
})
