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
import { act, renderHook, waitFor } from '@testing-library/react'
import {
    QueryClient,
    QueryClientProvider,
    onlineManager,
} from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { assessSiteSafety } from '../../assess'
import { usePhishingListStore } from '../../store/store'
import { useSiteSafetyQuery } from '../useSiteSafetyQuery'

vi.mock('../../assess', () => ({ assessSiteSafety: vi.fn() }))

const BLOCKED = {
    kind: 'blocked',
    host: 'phish.example',
    reason: 'phishing-list',
} as const

const createWrapper = (staleTime = 0) => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime } },
    })
    return ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children)
}

describe('useSiteSafetyQuery', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        usePhishingListStore.getState().resetState()
        vi.mocked(assessSiteSafety).mockResolvedValue(BLOCKED)
    })

    afterEach(() => {
        onlineManager.setOnline(true)
    })

    it('reports checking, then the verdict for the hosts it was given', async () => {
        const { result } = renderHook(
            () =>
                useSiteSafetyQuery({
                    urls: ['https://Phish.example/path', undefined],
                }),
            { wrapper: createWrapper() },
        )

        expect(result.current).toEqual({
            verdict: { kind: 'clear' },
            isChecking: true,
        })
        await waitFor(() => expect(result.current.isChecking).toBe(false))
        expect(result.current.verdict).toEqual(BLOCKED)
        expect(assessSiteSafety).toHaveBeenCalledWith({
            urls: ['phish.example'],
            isFlaggedByWalletConnectVerify: false,
        })
    })

    it('checks again when a new copy of the lists is activated', async () => {
        const { result } = renderHook(
            () => useSiteSafetyQuery({ urls: ['https://phish.example'] }),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isChecking).toBe(false))

        act(() => {
            usePhishingListStore.getState().activateGeneration('metamask', {
                generation: 2,
                refreshedAt: 1,
                origin: 'downloaded',
            })
        })

        await waitFor(() => expect(assessSiteSafety).toHaveBeenCalledTimes(2))
    })

    it('keeps the last verdict for the same site while a new copy re-checks it', async () => {
        let resolveRecheck: (verdict: typeof BLOCKED) => void = () => {}
        const { result } = renderHook(
            () => useSiteSafetyQuery({ urls: ['https://phish.example'] }),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isChecking).toBe(false))
        vi.mocked(assessSiteSafety).mockReturnValueOnce(
            new Promise(resolve => {
                resolveRecheck = resolve
            }),
        )

        act(() => {
            usePhishingListStore.getState().activateGeneration('metamask', {
                generation: 2,
                refreshedAt: 1,
                origin: 'downloaded',
            })
        })

        await waitFor(() => expect(assessSiteSafety).toHaveBeenCalledTimes(2))
        expect(result.current).toEqual({ verdict: BLOCKED, isChecking: false })
        await act(async () => resolveRecheck(BLOCKED))
    })

    it('checks a different site from scratch', async () => {
        const { result, rerender } = renderHook(
            ({ url }) => useSiteSafetyQuery({ urls: [url] }),
            {
                wrapper: createWrapper(),
                initialProps: { url: 'https://phish.example' },
            },
        )
        await waitFor(() => expect(result.current.isChecking).toBe(false))
        vi.mocked(assessSiteSafety).mockReturnValueOnce(new Promise(() => {}))

        rerender({ url: 'https://other.example' })

        expect(result.current).toEqual({
            verdict: { kind: 'clear' },
            isChecking: true,
        })
    })

    it('answers while offline', async () => {
        onlineManager.setOnline(false)

        const { result } = renderHook(
            () => useSiteSafetyQuery({ urls: ['https://phish.example'] }),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.verdict).toEqual(BLOCKED))
    })

    it.each([
        ['an unchecked answer', { kind: 'unchecked', host: 'a.example' }],
        [
            'a look-alike found without the lists',
            {
                kind: 'look-alike',
                host: 'a.example',
                imitates: { name: 'Uniswap', domain: 'uniswap.org' },
                isListUnread: true,
            },
        ],
    ] as const)(
        'reads again on the next mount after %s, without checking anew',
        async (_case, unread) => {
            vi.mocked(assessSiteSafety).mockResolvedValueOnce(unread)
            const wrapper = createWrapper(60_000)
            const first = renderHook(
                () => useSiteSafetyQuery({ urls: ['https://a.example'] }),
                { wrapper },
            )
            await waitFor(() =>
                expect(first.result.current.verdict).toEqual(unread),
            )

            const second = renderHook(
                () => useSiteSafetyQuery({ urls: ['https://a.example'] }),
                { wrapper },
            )

            expect(second.result.current).toEqual({
                verdict: unread,
                isChecking: false,
            })
            await waitFor(() =>
                expect(second.result.current.verdict).toEqual(BLOCKED),
            )
            expect(assessSiteSafety).toHaveBeenCalledTimes(2)
        },
    )

    it('reuses a fresh answer from a good read', async () => {
        const wrapper = createWrapper(60_000)
        const first = renderHook(
            () => useSiteSafetyQuery({ urls: ['https://phish.example'] }),
            { wrapper },
        )
        await waitFor(() =>
            expect(first.result.current.verdict).toEqual(BLOCKED),
        )

        renderHook(
            () => useSiteSafetyQuery({ urls: ['https://phish.example'] }),
            { wrapper },
        )

        expect(assessSiteSafety).toHaveBeenCalledTimes(1)
    })

    it('checks the hosts in the order the caller gave them', async () => {
        const { result } = renderHook(
            () =>
                useSiteSafetyQuery({
                    urls: ['https://z.example', 'https://a.example'],
                }),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.isChecking).toBe(false))
        expect(assessSiteSafety).toHaveBeenCalledWith({
            urls: ['z.example', 'a.example'],
            isFlaggedByWalletConnectVerify: false,
        })
    })

    it('never reads a failed check as clear', async () => {
        vi.mocked(assessSiteSafety).mockRejectedValue(new Error('boom'))

        const { result } = renderHook(
            () =>
                useSiteSafetyQuery({
                    urls: ['https://perawallet.app', 'https://a.example'],
                }),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.isChecking).toBe(false))
        expect(result.current.verdict).toEqual({
            kind: 'unchecked',
            host: 'a.example',
        })
    })

    it('neither checks nor waits when disabled', () => {
        const { result } = renderHook(
            () =>
                useSiteSafetyQuery({
                    urls: ['https://phish.example'],
                    isEnabled: false,
                }),
            { wrapper: createWrapper() },
        )

        expect(result.current.isChecking).toBe(false)
        expect(assessSiteSafety).not.toHaveBeenCalled()
    })
})
