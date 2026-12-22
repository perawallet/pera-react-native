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

import React from 'react'
import { act, renderHook } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const mocks = vi.hoisted(() => ({
    fetchAndPersistAssets: vi.fn(),
    invalidateAssetQueries: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-assets', () => mocks)

import { getAccountBalancesQueryKey } from '../querykeys'
import { useRefreshHeldAssetMutation } from '../useRefreshHeldAssetMutation'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const VARIABLES = { accountAddress: 'ADDR', scope: SCOPE, assetId: '1' }
const BALANCES_KEY = getAccountBalancesQueryKey('ADDR', SCOPE)

const setup = () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(BALANCES_KEY, {})
    const { result } = renderHook(() => useRefreshHeldAssetMutation(), {
        wrapper: ({ children }: { children: React.ReactNode }) =>
            React.createElement(
                QueryClientProvider,
                { client: queryClient },
                children,
            ),
    })
    return { queryClient, result }
}

describe('useRefreshHeldAssetMutation', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.fetchAndPersistAssets.mockResolvedValue(undefined)
    })
    afterEach(() => onlineManager.setOnline(true))

    it('fetches the asset, then has the asset and balance reads run again', async () => {
        const { queryClient, result } = setup()

        await act(async () => result.current.refreshHeldAsset(VARIABLES))

        expect(mocks.fetchAndPersistAssets).toHaveBeenCalledWith(['1'], SCOPE, {
            isOnDemand: true,
        })
        expect(mocks.invalidateAssetQueries).toHaveBeenCalledWith(queryClient)
        expect(queryClient.getQueryState(BALANCES_KEY)?.isInvalidated).toBe(
            true,
        )
    })

    it('settles when the fetch fails', async () => {
        mocks.fetchAndPersistAssets.mockRejectedValue(new Error('down'))
        const { result } = setup()

        await act(async () => result.current.refreshHeldAsset(VARIABLES))

        expect(result.current.isRefreshing).toBe(false)
    })

    it('settles offline instead of waiting for a connection', async () => {
        onlineManager.setOnline(false)
        const { result } = setup()

        await act(async () => result.current.refreshHeldAsset(VARIABLES))

        expect(result.current.isRefreshing).toBe(false)
    })
})
