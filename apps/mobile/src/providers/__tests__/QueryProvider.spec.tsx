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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { AppState } from 'react-native'
import { act, render, renderHook, waitFor } from '@testing-library/react'
import {
    QueryClientProvider,
    focusManager,
    hashKey,
    useMutation,
    useQuery,
} from '@tanstack/react-query'
import {
    PeraServiceUnavailableError,
    logger,
} from '@perawallet/wallet-core-shared'
import type {
    PersistedClient,
    Persister,
} from '@tanstack/react-query-persist-client'
import { PERSISTED_CACHE_BUSTER } from '../query-persistence'
import { QueryProvider, queryClient } from '../QueryProvider'
import { setOnPeraBackendUnavailable } from '../queryClient'
import * as queryClientModule from '../queryClient'

// Its query reads the backend's chain list; this spec covers the client policy.
vi.mock('../PeraServedChainsSync', () => ({ PeraServedChainsSync: () => null }))

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

describe('queryClient mutation error policy', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        queryClient.getMutationCache().clear()
    })

    it('defaults mutations to state errors, not render-phase throws', () => {
        expect(queryClient.getDefaultOptions().mutations?.throwOnError).toBe(
            false,
        )
    })

    it('surfaces a failed mutation as error state without crashing the tree', async () => {
        vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationFn: () =>
                        Promise.reject(new Error('backend exploded')),
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        // Reaching these assertions at all is the regression: with the old
        // global `throwOnError: true`, the rejection re-threw during render.
        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error?.message).toBe('backend exploded')
    })

    it('logs non-transient mutation failures centrally with the mutation key', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationKey: ['test-mutation'],
                    mutationFn: () => Promise.reject(new Error('boom')),
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).toHaveBeenCalledWith(
            'Mutation failed',
            expect.objectContaining({
                errorSummary: 'Error',
                mutationKey: ['test-mutation'],
            }),
        )
    })

    it('does not log a failure its mutation check marks as expected', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationKey: ['checked-mutation'],
                    mutationFn: () => Promise.reject(new Error('refused')),
                    meta: {
                        isExpectedFailure: (error: unknown) =>
                            error instanceof Error &&
                            error.message === 'refused',
                    },
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })

    it('names the error, status and url of an HTTP mutation failure in the log context', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        // A 4xx is not transient, so it must reach the central logger with the
        // flat fields; the raw Error alone prints as an empty string there.
        const httpError = Object.assign(new Error('Bad Request'), {
            name: 'HTTPError',
            response: {
                status: 400,
                url: 'https://baanx.test/v1/card/status',
            },
        })
        const { result } = renderHook(
            () =>
                useMutation({
                    mutationKey: ['http-failure'],
                    mutationFn: () => Promise.reject(httpError),
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).toHaveBeenCalledWith(
            'Mutation failed',
            expect.objectContaining({
                errorSummary: 'HTTPError 400 https://baanx.test/v1/card/status',
                mutationKey: ['http-failure'],
            }),
        )
        expect(Object.keys(errorSpy.mock.calls[0][1] as object)[0]).toBe(
            'errorSummary',
        )
    })

    it('skips central error logging for transient network failures', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        // ky's isHTTPError guard is deliberately shape-based (name match) to
        // survive cross-realm errors, so a name-shaped fake is a faithful
        // stand-in for a real 5xx HTTPError without app->ky imports.
        const transientError = Object.assign(new Error('Service unavailable'), {
            name: 'HTTPError',
            response: { status: 503 },
        })
        const { result } = renderHook(
            () =>
                useMutation({
                    mutationFn: () => Promise.reject(transientError),
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })

    it('skips central error logging when the Pera service is not deployed', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useMutation({
                    mutationFn: () =>
                        Promise.reject(
                            new PeraServiceUnavailableError({
                                chainId: 'algorand',
                                networkId: 'betanet',
                            }),
                        ),
                }),
            { wrapper },
        )

        act(() => {
            result.current.mutate(undefined)
        })

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })
})

describe('queryClient query error policy', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        queryClient.getQueryCache().clear()
    })

    // Every ungated Pera query does this on betanet/custom —
    // useCurrenciesQuery mounts on any screen showing a fiat value — so
    // reporting it would mean a crash-report non-fatal (and a dev RedBox) per
    // query, for an expected, permanent condition.
    it('skips central error logging when the Pera service is not deployed', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['pera-service-unavailable'],
                    queryFn: () =>
                        Promise.reject(
                            new PeraServiceUnavailableError({
                                chainId: 'algorand',
                                networkId: 'betanet',
                            }),
                        ),
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })

    it('does not log a failure its query marks as expected', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['expected-failure'],
                    queryFn: () => Promise.reject(new Error('expected')),
                    meta: { isExpectedFailure: true },
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })

    it('does not log a failure its query check marks as expected', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['checked-expected-failure'],
                    queryFn: () => Promise.reject(new Error('refused')),
                    meta: {
                        isExpectedFailure: (error: unknown) =>
                            error instanceof Error &&
                            error.message === 'refused',
                    },
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).not.toHaveBeenCalled()
    })

    it('logs a failure its query check does not recognise', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['checked-unexpected-failure'],
                    queryFn: () => Promise.reject(new Error('boom')),
                    meta: {
                        isExpectedFailure: (error: unknown) =>
                            error instanceof Error &&
                            error.message === 'refused',
                    },
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).toHaveBeenCalledWith('Query failed', expect.anything())
    })

    it('logs the failure when its query check throws', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['throwing-check'],
                    queryFn: () => Promise.reject(new Error('boom')),
                    meta: {
                        isExpectedFailure: () => {
                            throw new Error('broken check')
                        },
                    },
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).toHaveBeenCalledWith('Query failed', expect.anything())
    })

    it('names only the module of the key when a query answers with nothing', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['test-module', 'list', { search: 'rent' }],
                    queryFn: () => Promise.resolve(undefined),
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        const logged = errorSpy.mock.calls[0][1]?.error as Error
        expect(logged.message).toBe('["test-module"] data is undefined')
        expect(logged.stack).not.toContain('rent')
    })

    it('still logs an unrelated query failure centrally', async () => {
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderHook(
            () =>
                useQuery({
                    queryKey: ['unrelated-failure'],
                    queryFn: () => Promise.reject(new Error('boom')),
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(errorSpy).toHaveBeenCalledWith(
            'Query failed',
            expect.objectContaining({
                error: expect.any(Error),
                errorSummary: 'Error',
            }),
        )
        // The report body serializes the context in key order and Crashlytics
        // truncates it, so the summary must precede the stack-bearing error.
        expect(Object.keys(errorSpy.mock.calls[0][1] as object)[0]).toBe(
            'errorSummary',
        )
    })
})

describe('pera-service-unavailable listener wiring', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        queryClient.getQueryCache().clear()
        queryClient.getMutationCache().clear()
    })

    it('forwards a Pera service-unavailable query error to the registered handler', async () => {
        const handler = vi.fn()
        const unsubscribe = setOnPeraBackendUnavailable(handler)

        try {
            const { result } = renderHook(
                () =>
                    useQuery({
                        queryKey: ['pera-listener-query'],
                        queryFn: () =>
                            Promise.reject(
                                new PeraServiceUnavailableError({
                                    chainId: 'algorand',
                                    networkId: 'betanet',
                                }),
                            ),
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(handler).toHaveBeenCalledWith(
                    expect.any(PeraServiceUnavailableError),
                ),
            )
            expect(result.current.isError).toBe(true)
        } finally {
            unsubscribe()
        }
    })

    it('forwards a Pera service-unavailable mutation error to the registered handler', async () => {
        const handler = vi.fn()
        const unsubscribe = setOnPeraBackendUnavailable(handler)

        try {
            const { result } = renderHook(
                () =>
                    useMutation({
                        mutationFn: () =>
                            Promise.reject(
                                new PeraServiceUnavailableError({
                                    chainId: 'algorand',
                                    networkId: 'betanet',
                                }),
                            ),
                    }),
                { wrapper },
            )

            act(() => {
                result.current.mutate(undefined)
            })

            await waitFor(() =>
                expect(handler).toHaveBeenCalledWith(
                    expect.any(PeraServiceUnavailableError),
                ),
            )
        } finally {
            unsubscribe()
        }
    })

    it('does not forward an unrelated query failure to the handler', async () => {
        const handler = vi.fn()
        const unsubscribe = setOnPeraBackendUnavailable(handler)

        try {
            const { result } = renderHook(
                () =>
                    useQuery({
                        queryKey: ['unrelated-listener-query'],
                        queryFn: () => Promise.reject(new Error('boom')),
                    }),
                { wrapper },
            )

            await waitFor(() => expect(result.current.isError).toBe(true))
            expect(handler).not.toHaveBeenCalled()
        } finally {
            unsubscribe()
        }
    })
})

describe('queryClient focus policy', () => {
    it('keeps refetch-on-focus off so focus wiring only pauses background polls', () => {
        expect(
            queryClient.getDefaultOptions().queries?.refetchOnWindowFocus,
        ).toBe(false)
    })
})

describe('focusManager wiring', () => {
    const noopPersister: Persister = {
        persistClient: vi.fn(),
        restoreClient: vi.fn(async () => undefined),
        removeClient: vi.fn(),
    }

    afterEach(() => {
        focusManager.setFocused(undefined)
        vi.restoreAllMocks()
    })

    it('follows AppState transitions and unsubscribes on unmount', () => {
        let listener: ((state: string) => void) | undefined
        const remove = vi.fn()
        vi.spyOn(AppState, 'addEventListener').mockImplementation(
            (_event, handler) => {
                listener = handler as (state: string) => void
                return { remove } as ReturnType<
                    typeof AppState.addEventListener
                >
            },
        )

        const { unmount } = render(
            <QueryProvider persister={noopPersister}>{null}</QueryProvider>,
        )

        act(() => listener?.('background'))
        expect(focusManager.isFocused()).toBe(false)

        act(() => listener?.('active'))
        expect(focusManager.isFocused()).toBe(true)

        unmount()
        expect(remove).toHaveBeenCalled()
    })
})

describe('Pera-service-unavailable toast registration', () => {
    const noopPersister: Persister = {
        persistClient: vi.fn(),
        restoreClient: vi.fn(async () => undefined),
        removeClient: vi.fn(),
    }

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('registers the toast handler when the provider mounts', () => {
        const spy = vi
            .spyOn(queryClientModule, 'setOnPeraBackendUnavailable')
            .mockReturnValue(() => {})

        render(<QueryProvider persister={noopPersister}>{null}</QueryProvider>)

        expect(spy).toHaveBeenCalledTimes(1)
    })
})

describe('legacy name cache restore', () => {
    afterEach(() => {
        queryClient.clear()
    })

    it('hydrates a cache persisted under the old name prefix into the names keys', async () => {
        const address = 'ADDR'
        const scope = 'algorand:mainnet'
        const persister: Persister = {
            persistClient: vi.fn(),
            removeClient: vi.fn(),
            restoreClient: vi.fn(async (): Promise<PersistedClient> => ({
                timestamp: Date.now(),
                buster: PERSISTED_CACHE_BUSTER,
                clientState: {
                    mutations: [],
                    queries: [
                        {
                            queryKey: ['nfd', 'address', { address, scope }],
                            queryHash: hashKey([
                                'nfd',
                                'address',
                                { address, scope },
                            ]),
                            state: {
                                data: { name: 'alice.algo' },
                                dataUpdateCount: 1,
                                dataUpdatedAt: Date.now(),
                                error: null,
                                errorUpdateCount: 0,
                                errorUpdatedAt: 0,
                                fetchFailureCount: 0,
                                fetchFailureReason: null,
                                fetchMeta: null,
                                isInvalidated: false,
                                status: 'success',
                                fetchStatus: 'idle',
                            },
                        },
                    ],
                },
            })),
        }

        render(<QueryProvider persister={persister}>{null}</QueryProvider>)

        await waitFor(() =>
            expect(
                queryClient.getQueryData([
                    'names',
                    'address',
                    { address, scope },
                ]),
            ).toEqual({ name: 'alice.algo' }),
        )
    })
})
