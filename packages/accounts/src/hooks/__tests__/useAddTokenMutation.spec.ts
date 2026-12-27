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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, beforeEach, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    DatabaseClearedError,
    endDatabaseSessions,
} from '@perawallet/wallet-core-database'
import { logger } from '@perawallet/wallet-core-shared'

const mocks = vi.hoisted(() => ({
    addAccountToken: vi.fn(),
    removeAccountToken: vi.fn(),
    insertAssetHolding: vi.fn(),
    getAccountAddedTokens: vi.fn(),
    fetchAndPersistAssets: vi.fn(),
    getAssetById: vi.fn(),
    fetchAndPersistAccount: vi.fn(),
}))

vi.mock('../../db', () => ({
    addAccountToken: mocks.addAccountToken,
    removeAccountToken: mocks.removeAccountToken,
    insertAssetHolding: mocks.insertAssetHolding,
    getAccountAddedTokens: mocks.getAccountAddedTokens,
}))

vi.mock('../../sync/account-syncer', () => ({
    fetchAndPersistAccount: mocks.fetchAndPersistAccount,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    fetchAndPersistAssets: mocks.fetchAndPersistAssets,
    getAssetById: mocks.getAssetById,
}))

import { TokenMetadataUnavailableError } from '../../errors'
import { useAddTokenMutation } from '../useAddTokenMutation'
import {
    hiddenAssetIdsOf,
    useHiddenTokensStore,
} from '../../store/hiddenTokens'
import { keptAssetIdsOf, useKeptTokensStore } from '../../store/keptTokens'

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const VARIABLES = { accountAddress: '0xAA', scope: SCOPE, assetId: USDC }

const setup = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
    return { queryClient, wrapper }
}

beforeEach(() => {
    vi.clearAllMocks()
    useHiddenTokensStore.getState().resetState()
    useKeptTokensStore.getState().resetState()
    mocks.fetchAndPersistAssets.mockResolvedValue(undefined)
    mocks.getAssetById.mockResolvedValue({ assetId: USDC })
    mocks.fetchAndPersistAccount.mockResolvedValue({
        changed: true,
        holdingsChanged: true,
        observedCursor: 1,
    })
})

describe('useAddTokenMutation', () => {
    it('shows a token the user hid once they add it again', async () => {
        useHiddenTokensStore.getState().setTokenHidden({
            address: VARIABLES.accountAddress,
            scope: SCOPE,
            assetId: USDC,
            isHidden: true,
        })
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), { wrapper })

        await act(async () => {
            await result.current.addToken(VARIABLES)
        })

        expect(
            hiddenAssetIdsOf(
                useHiddenTokensStore.getState().hiddenTokens,
                VARIABLES.accountAddress,
                SCOPE,
            ),
        ).toEqual([])
    })

    it('keeps a token the user adds listed even if Pera flags it', async () => {
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), { wrapper })

        await act(async () => {
            await result.current.addToken(VARIABLES)
        })

        expect(
            keptAssetIdsOf(
                useKeptTokensStore.getState().keptTokens,
                VARIABLES.accountAddress,
                SCOPE,
            ),
        ).toEqual([USDC])
    })

    it('keeps nothing when the token cannot be read', async () => {
        mocks.getAssetById.mockResolvedValue(null)
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), { wrapper })

        await act(async () => {
            await result.current.addToken(VARIABLES).catch(() => undefined)
        })

        expect(useKeptTokensStore.getState().keptTokens).toEqual({})
    })

    it('stores the metadata through the bulk sync before recording the token and its holding', async () => {
        const order: string[] = []
        mocks.fetchAndPersistAssets.mockImplementation(async () => {
            order.push('metadata')
        })
        mocks.addAccountToken.mockImplementation(async () => {
            order.push('token')
        })
        mocks.insertAssetHolding.mockImplementation(async () => {
            order.push('holding')
        })
        const { queryClient, wrapper } = setup()
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await act(() => result.current.addToken(VARIABLES))

        expect(order).toEqual(['metadata', 'token', 'holding'])
        expect(mocks.fetchAndPersistAssets).toHaveBeenCalledWith([USDC], SCOPE)
        expect(mocks.getAssetById).toHaveBeenCalledWith({
            assetId: USDC,
            scope: SCOPE,
        })
        expect(invalidate).toHaveBeenCalled()
    })

    it('records nothing when the metadata sync fails', async () => {
        mocks.fetchAndPersistAssets.mockRejectedValue(new Error('offline'))
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await expect(
            act(() => result.current.addToken(VARIABLES)),
        ).rejects.toThrow('offline')
        expect(mocks.addAccountToken).not.toHaveBeenCalled()
    })

    it('records nothing when the sync stored no metadata for the token', async () => {
        mocks.getAssetById.mockResolvedValue(null)
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await expect(
            act(() => result.current.addToken(VARIABLES)),
        ).rejects.toBeInstanceOf(TokenMetadataUnavailableError)
        expect(mocks.addAccountToken).not.toHaveBeenCalled()
        expect(mocks.insertAssetHolding).not.toHaveBeenCalled()
        expect(mocks.fetchAndPersistAccount).not.toHaveBeenCalled()
    })

    it('reads the account once after recording the token, so a balance it already holds shows', async () => {
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await act(() => result.current.addToken(VARIABLES))

        expect(mocks.fetchAndPersistAccount).toHaveBeenCalledTimes(1)
        expect(mocks.fetchAndPersistAccount).toHaveBeenCalledWith(
            '0xAA',
            SCOPE,
            {
                isPriority: true,
            },
        )
        const [readOrder] =
            mocks.fetchAndPersistAccount.mock.invocationCallOrder
        expect(readOrder).toBeGreaterThan(
            mocks.addAccountToken.mock.invocationCallOrder[0]!,
        )
        expect(readOrder).toBeGreaterThan(
            mocks.insertAssetHolding.mock.invocationCallOrder[0]!,
        )
    })

    it.each([
        ['metadata sync', mocks.fetchAndPersistAssets, 0, 0],
        ['metadata read', mocks.getAssetById, 0, 0],
        ['token write', mocks.addAccountToken, 1, 0],
        ['holding write', mocks.insertAssetHolding, 1, 1],
    ])(
        'saves nothing more once the wallet is wiped during the %s',
        async (_step, wipedDuring, tokenWrites, holdingWrites) => {
            wipedDuring.mockImplementationOnce(async () => {
                void endDatabaseSessions()
                useKeptTokensStore.getState().resetState()
                return null
            })
            const { wrapper } = setup()
            const { result } = renderHook(() => useAddTokenMutation(), {
                wrapper,
            })

            await expect(
                act(() => result.current.addToken(VARIABLES)),
            ).rejects.toBeInstanceOf(DatabaseClearedError)

            expect(mocks.addAccountToken).toHaveBeenCalledTimes(tokenWrites)
            expect(mocks.insertAssetHolding).toHaveBeenCalledTimes(
                holdingWrites,
            )
            expect(mocks.fetchAndPersistAccount).not.toHaveBeenCalled()
            expect(useKeptTokensStore.getState().keptTokens).toEqual({})
        },
    )

    it('logs no token when the wallet was wiped during the account read', async () => {
        mocks.fetchAndPersistAccount.mockRejectedValue(
            new DatabaseClearedError(),
        )
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const { wrapper } = setup()
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await act(() => result.current.addToken(VARIABLES))

        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    })

    it('still adds the token when the account read fails, leaving the balance to the next sync', async () => {
        mocks.fetchAndPersistAccount.mockRejectedValue(new Error('rpc down'))
        const { queryClient, wrapper } = setup()
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { result } = renderHook(() => useAddTokenMutation(), {
            wrapper,
        })

        await act(() => result.current.addToken(VARIABLES))

        expect(mocks.addAccountToken).toHaveBeenCalledWith({
            accountAddress: '0xAA',
            scope: SCOPE,
            assetId: USDC,
        })
        expect(mocks.insertAssetHolding).toHaveBeenCalled()
        expect(invalidate).toHaveBeenCalled()
    })
})
