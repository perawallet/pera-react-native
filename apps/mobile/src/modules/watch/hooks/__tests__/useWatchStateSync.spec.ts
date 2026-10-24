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
import { act, renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { qrKeyOf, type BuildWatchStateInput } from '../../state'
import { useWatchStateSync } from '../useWatchStateSync'

const sources = vi.hoisted(() => ({
    input: null as unknown as BuildWatchStateInput,
}))

vi.mock('../useWatchStateSources', () => ({
    useWatchStateSources: () => sources.input,
}))

const watch = () =>
    getProvider().watch as unknown as {
        pushState: ReturnType<typeof vi.fn>
        clearState: ReturnType<typeof vi.fn>
        syncQrCodes: ReturnType<typeof vi.fn>
        syncImages: ReturnType<typeof vi.fn>
    }

const input = (
    overrides: Partial<BuildWatchStateInput> = {},
): BuildWatchStateInput => ({
    locale: 'en',
    network: { isMainnet: true, label: 'MainNet' },
    isPrivacyMode: false,
    hasAccounts: true,
    strings: { requests: 'Requests' },
    now: 1000,
    currencyCode: 'USD',
    usdToPreferred: new Decimal(1),
    requests: [],
    portfolio: {
        total: new Decimal('10'),
        totalAlgo: new Decimal('50'),
        change: null,
        accounts: [{ name: 'Main', value: new Decimal('10') }],
    },
    receive: [
        {
            address: 'A'.repeat(58),
            name: 'Main',
            paymentUri: 'algorand://AAAA',
            chain: 'algorand:mainnet',
        },
    ],
    favorites: [],
    nfts: [
        {
            assetId: '7',
            title: 'Seven',
            imageUrl: 'https://example.test/7.png',
        },
    ],
    ...overrides,
})

const lastPushed = () => JSON.parse(watch().pushState.mock.calls.at(-1)![0])

describe('useWatchStateSync', () => {
    beforeEach(() => {
        sources.input = input()
        watch().pushState.mockClear()
        watch().clearState.mockClear()
        watch().syncQrCodes.mockClear()
        watch().syncImages.mockClear()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('pushes once for unchanged content even as time passes', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})
        expect(watch().pushState).toHaveBeenCalledTimes(1)

        sources.input = input({ now: 99_000 })
        rerender()
        await act(async () => {})

        expect(watch().pushState).toHaveBeenCalledTimes(1)
    })

    it('stamps the push with the time it is sent', async () => {
        vi.spyOn(Date, 'now').mockReturnValue(7000)

        renderHook(() => useWatchStateSync())
        await act(async () => {})

        expect(lastPushed().updatedAt).toBe(7000)
    })

    it('pushes again when a value changes', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})

        sources.input = input({
            strings: { requests: 'Anfragen' },
            locale: 'de',
        })
        rerender()
        await act(async () => {})

        expect(watch().pushState).toHaveBeenCalledTimes(2)
        expect(lastPushed()).toMatchObject({
            locale: 'de',
            strings: { requests: 'Anfragen' },
        })
    })

    it('pushes nothing while a section is still loading', async () => {
        sources.input = input({ portfolio: undefined })

        renderHook(() => useWatchStateSync())
        await act(async () => {})

        expect(watch().pushState).not.toHaveBeenCalled()
    })

    it('does not re-push content the watch already has after a loading gap', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})

        sources.input = input({ portfolio: undefined })
        rerender()
        await act(async () => {})
        sources.input = input()
        rerender()
        await act(async () => {})

        expect(watch().pushState).toHaveBeenCalledTimes(1)
    })

    it('sends the QR codes and NFT images the state refers to', async () => {
        renderHook(() => useWatchStateSync())
        await act(async () => {})

        expect(watch().syncQrCodes).toHaveBeenCalledWith([
            { key: qrKeyOf('algorand://AAAA'), payload: 'algorand://AAAA' },
        ])
        expect(watch().syncImages).toHaveBeenCalledWith([
            { key: '7', url: 'https://example.test/7.png' },
        ])
    })

    it('syncs QR codes and images once for equal content in new arrays', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})

        sources.input = input({ now: 5000 })
        rerender()
        await act(async () => {})

        expect(watch().syncQrCodes).toHaveBeenCalledTimes(1)
        expect(watch().syncImages).toHaveBeenCalledTimes(1)
    })

    it('sends no QR codes and no images in privacy mode', async () => {
        sources.input = input({ isPrivacyMode: true })

        renderHook(() => useWatchStateSync())
        await act(async () => {})

        expect(watch().syncQrCodes).toHaveBeenCalledWith([])
        expect(watch().syncImages).toHaveBeenCalledWith([])
        expect(watch().syncQrCodes).toHaveBeenCalledTimes(1)
        expect(watch().syncImages).toHaveBeenCalledTimes(1)
    })

    it('re-sends the QR codes after the watch was cleared and an account returns', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})

        sources.input = input({ hasAccounts: false })
        rerender()
        await act(async () => {})
        expect(watch().syncQrCodes).toHaveBeenLastCalledWith([])
        expect(watch().syncImages).toHaveBeenLastCalledWith([])

        sources.input = input()
        rerender()
        await act(async () => {})

        expect(watch().syncQrCodes).toHaveBeenCalledTimes(3)
        expect(watch().syncQrCodes).toHaveBeenLastCalledWith([
            { key: qrKeyOf('algorand://AAAA'), payload: 'algorand://AAAA' },
        ])
        expect(watch().syncImages).toHaveBeenLastCalledWith([
            { key: '7', url: 'https://example.test/7.png' },
        ])
    })

    it('clears the watch when the last account is removed', async () => {
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})
        expect(watch().clearState).not.toHaveBeenCalled()

        sources.input = input({ hasAccounts: false })
        rerender()
        await act(async () => {})
        sources.input = input({ hasAccounts: false, now: 2000 })
        rerender()
        await act(async () => {})

        expect(watch().clearState).toHaveBeenCalledTimes(1)
        expect(watch().pushState).toHaveBeenCalledTimes(1)
    })

    it('pushes again once an account comes back after a clear', async () => {
        sources.input = input({ hasAccounts: false })
        const { rerender } = renderHook(() => useWatchStateSync())
        await act(async () => {})
        expect(watch().pushState).not.toHaveBeenCalled()

        sources.input = input()
        rerender()
        await act(async () => {})

        expect(watch().pushState).toHaveBeenCalledTimes(1)
    })
})
