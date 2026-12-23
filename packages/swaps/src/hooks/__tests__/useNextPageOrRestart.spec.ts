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
import { expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import { useNextPageOrRestart } from '../useNextPageOrRestart'

type Query = Parameters<typeof useNextPageOrRestart>[0]

test("one list's restart ending does not let another's be cut short", async () => {
    const restarts: (() => void)[] = []
    const fetchNextPage = vi.fn(async () => ({
        error: new PeraNetworkError('client', {
            status: 422,
            backendCode: 'invalid_cursor',
        }),
    }))
    const refetch = vi.fn(
        () => new Promise<void>(resolve => restarts.push(resolve)),
    )
    const query = { fetchNextPage, refetch } as unknown as Query
    const { result, rerender } = renderHook(
        ({ listKey }) => useNextPageOrRestart(query, listKey),
        { initialProps: { listKey: 'a' } },
    )
    await act(async () => void result.current())
    rerender({ listKey: 'b' })
    await act(async () => void result.current())
    expect(refetch).toHaveBeenCalledTimes(2)

    await act(async () => restarts[0]())
    await act(async () => void result.current())

    expect(fetchNextPage).toHaveBeenCalledTimes(2)
})
