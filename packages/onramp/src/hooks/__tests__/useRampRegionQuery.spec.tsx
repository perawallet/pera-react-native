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
import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    test,
    vi,
} from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import React from 'react'
import { logger } from '@perawallet/wallet-core-shared'

import { mockRampRegion } from '../../test-handlers'
import { useRampRegionQuery } from '../useRampRegionQuery'

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function createWrapper(
    queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    }),
) {
    return ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
}

describe('onramp/useRampRegionQuery', () => {
    test('returns the transformed region on success', async () => {
        server.use(
            mockRampRegion({
                response: { country_code: 'US', country_name: 'United States' },
            }),
        )

        const { result } = renderHook(
            () =>
                useRampRegionQuery({
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                }),
            {
                wrapper: createWrapper(),
            },
        )

        await waitFor(() =>
            expect(result.current.data).toEqual({
                countryCode: 'US',
                countryName: 'United States',
            }),
        )
    })

    test('marks the region refusal as an expected failure', async () => {
        const errorSpy = vi.spyOn(logger, 'error')
        server.use(
            http.get('*/v1/ramp/regions/', () =>
                HttpResponse.json(
                    { detail: 'Not available in your region.' },
                    { status: 403 },
                ),
            ),
        )
        const queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })

        renderHook(
            () =>
                useRampRegionQuery({
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                }),
            { wrapper: createWrapper(queryClient) },
        )

        const query = queryClient.getQueryCache().getAll()[0]
        await waitFor(() => expect(query.state.status).toBe('error'))
        const isExpectedFailure = query.meta?.isExpectedFailure as (
            error: unknown,
        ) => boolean
        expect(isExpectedFailure(query.state.error)).toBe(true)
        // The request layer's own error hook sees it first.
        expect(errorSpy).not.toHaveBeenCalled()
        errorSpy.mockRestore()
    })
})
