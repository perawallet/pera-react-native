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
import { AppState } from 'react-native'
import { QueryClient } from '@tanstack/react-query'
import { persistQueryClientSubscribe } from '@tanstack/react-query-persist-client'
import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'
import { createQueryCachePersister } from '../query-cache-persister'
import { shouldDehydrateQuery } from '../query-persistence'

const PERSISTED_KEY = ['currencies', 'list']
const NEVER_PERSISTED_KEY = ['accounts', 'balance']

describe('createQueryCachePersister', () => {
    let stored: string | null
    let setItem: ReturnType<typeof vi.fn<(key: string, value: string) => void>>
    let emitAppState: (state: string) => void
    let queryClient: QueryClient
    let persister: ReturnType<typeof createQueryCachePersister>
    let unsubscribe: () => void

    const settle = () => vi.advanceTimersByTimeAsync(10_000)
    const storedData = async () => {
        const client = await persister.restoreClient()
        return client?.clientState.queries.map(({ state }) => state.data)
    }

    beforeEach(() => {
        vi.useFakeTimers()
        stored = null
        setItem = vi.fn((_key, value) => {
            stored = value
        })
        const listeners = new Set<(state: string) => void>()
        emitAppState = state => listeners.forEach(listener => listener(state))
        vi.spyOn(AppState, 'addEventListener').mockImplementation(
            (_event, listener) => {
                const onChange = listener as (state: string) => void
                listeners.add(onChange)
                return {
                    remove: () => listeners.delete(onChange),
                } as unknown as ReturnType<typeof AppState.addEventListener>
            },
        )
        queryClient = new QueryClient()
        persister = createQueryCachePersister({
            getItem: () => stored,
            setItem,
            removeItem: () => {
                stored = null
            },
        } as unknown as KeyValueStorageService)
        unsubscribe = persistQueryClientSubscribe({
            queryClient,
            persister,
            dehydrateOptions: { shouldDehydrateQuery },
        })
    })

    afterEach(() => {
        unsubscribe()
        queryClient.clear()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('does not write again when only a query that is never persisted changed', async () => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await settle()
        expect(setItem).toHaveBeenCalledTimes(1)

        queryClient.setQueryData(NEVER_PERSISTED_KEY, 1)
        await queryClient.invalidateQueries({ queryKey: NEVER_PERSISTED_KEY })
        await settle()

        expect(setItem).toHaveBeenCalledTimes(1)
    })

    it('keeps the storage key that existing installs already use', async () => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await settle()

        expect(setItem).toHaveBeenCalledWith(
            'REACT_QUERY_OFFLINE_CACHE',
            expect.any(String),
        )
    })

    it('writes once for the changes made within the interval, with the last value', async () => {
        for (const code of ['EUR', 'GBP', 'TRY']) {
            queryClient.setQueryData(PERSISTED_KEY, [code])
            await vi.advanceTimersByTimeAsync(2000)
        }
        await settle()

        expect(setItem).toHaveBeenCalledTimes(1)
        await expect(storedData()).resolves.toEqual([['TRY']])
    })

    it.each([
        [
            'a refetch that returned the same data',
            () => queryClient.setQueryData(PERSISTED_KEY, ['EUR']),
        ],
        [
            'an invalidation',
            () => queryClient.invalidateQueries({ queryKey: PERSISTED_KEY }),
        ],
        [
            'a removal',
            () => queryClient.removeQueries({ queryKey: PERSISTED_KEY }),
        ],
    ])('writes again after %s', async (_name, change) => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await settle()

        await change()
        await settle()

        expect(setItem).toHaveBeenCalledTimes(2)
    })

    it('saves a waiting change as soon as the app goes to the background', async () => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await vi.advanceTimersByTimeAsync(10)
        expect(setItem).not.toHaveBeenCalled()

        emitAppState('background')
        await vi.advanceTimersByTimeAsync(0)

        await expect(storedData()).resolves.toEqual([['EUR']])
    })

    it('saves a change made in the background within a second', async () => {
        vi.spyOn(AppState, 'currentState', 'get').mockReturnValue('background')

        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await vi.advanceTimersByTimeAsync(1000)

        expect(setItem).toHaveBeenCalledTimes(1)
    })

    it('tries a failed write again on the next event', async () => {
        setItem.mockImplementationOnce(() => {
            throw new Error('disk full')
        })
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await settle()

        queryClient.setQueryData(NEVER_PERSISTED_KEY, 1)
        await settle()

        await expect(storedData()).resolves.toEqual([['EUR']])
    })

    it('does not write a cache that was removed while its save was waiting', async () => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])

        await persister.removeClient()
        await settle()

        expect(setItem).not.toHaveBeenCalled()
    })

    // The wipe removes the storage key itself instead of calling
    // `removeClient`, which is safe only while this holds.
    it('writes nothing a wipe removed when its queries went while their save was waiting', async () => {
        queryClient.setQueryData(PERSISTED_KEY, ['EUR'])
        await settle()
        queryClient.setQueryData(PERSISTED_KEY, ['EUR', 'USD'])

        queryClient.removeQueries()
        stored = null
        await settle()

        await expect(storedData()).resolves.toEqual([])
        expect(stored).not.toContain('EUR')
    })
})
