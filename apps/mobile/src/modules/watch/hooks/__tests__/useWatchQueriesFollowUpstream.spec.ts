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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { createQueryClientWrapper } from '@test-utils/render'
import { useWatchQueriesFollowUpstream } from '../useWatchQueriesFollowUpstream'

const land = (queryClient: QueryClient, queryKey: string[]) =>
    queryClient.fetchQuery({ queryKey, queryFn: async () => 1 })

const isInvalidated = (queryClient: QueryClient, queryKey: string[]) =>
    queryClient.getQueryState(queryKey)?.isInvalidated

describe('useWatchQueriesFollowUpstream', () => {
    let queryClient: QueryClient

    const mount = () =>
        renderHook(() => useWatchQueriesFollowUpstream(), {
            wrapper: createQueryClientWrapper(queryClient),
        })

    beforeEach(() => {
        vi.useFakeTimers()
        // The shared test client collects idle queries at once, which would
        // take the watch query out from under the assertions.
        queryClient = new QueryClient()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it.each(['accounts', 'assets'])(
        'invalidates the watch queries once after a %s query lands',
        async prefix => {
            await land(queryClient, ['watch', 'favorites'])
            const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
            mount()

            await land(queryClient, [prefix, 'one'])
            await land(queryClient, [prefix, 'two'])
            await vi.advanceTimersByTimeAsync(999)
            expect(invalidate).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(1)

            expect(invalidate).toHaveBeenCalledTimes(1)
            expect(invalidate).toHaveBeenCalledWith({ queryKey: ['watch'] })
            expect(isInvalidated(queryClient, ['watch', 'favorites'])).toBe(
                true,
            )
        },
    )

    it('follows a later burst with a later invalidation', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        mount()

        await land(queryClient, ['accounts', 'one'])
        await vi.advanceTimersByTimeAsync(1000)
        await land(queryClient, ['accounts', 'two'])
        await vi.advanceTimersByTimeAsync(1000)

        expect(invalidate).toHaveBeenCalledTimes(2)
    })

    // The watch's own refetches succeed too; reacting would loop.
    it('ignores the watch queries landing', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        mount()

        await land(queryClient, ['watch', 'favorites'])
        await vi.advanceTimersByTimeAsync(5000)

        expect(invalidate).not.toHaveBeenCalled()
    })

    it('ignores queries the watch does not derive from', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        mount()

        await land(queryClient, ['currencies', 'rates'])
        await vi.advanceTimersByTimeAsync(5000)

        expect(invalidate).not.toHaveBeenCalled()
    })

    it('stops following once unmounted', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { unmount } = mount()

        unmount()
        await land(queryClient, ['accounts', 'one'])
        await vi.advanceTimersByTimeAsync(5000)

        expect(invalidate).not.toHaveBeenCalled()
    })

    it('drops an invalidation still waiting when unmounted', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { unmount } = mount()

        await land(queryClient, ['accounts', 'one'])
        unmount()
        await vi.advanceTimersByTimeAsync(5000)

        expect(invalidate).not.toHaveBeenCalled()
    })
})
