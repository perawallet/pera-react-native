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
import {
    createChromeFake,
    type ChromeFake,
} from '@perawallet/wallet-extension-platform-chrome/test-utils'
import { closeCurrentTab, openExpandedTab } from '../navigation'

describe('openExpandedTab', () => {
    let fake: ChromeFake

    beforeEach(() => {
        fake = createChromeFake()
        globalThis.chrome = fake.chrome
    })

    it('opens expanded.html without a flow', async () => {
        await openExpandedTab()
        expect(fake.createdTabs).toEqual([
            { url: 'chrome-extension://test-extension-id/expanded.html' },
        ])
    })

    it('opens expanded.html with a flow query param', async () => {
        await openExpandedTab('scan')
        expect(fake.createdTabs[0].url).toBe(
            'chrome-extension://test-extension-id/expanded.html?flow=scan',
        )
    })

    it("carries a flow's chain as a chain query param", async () => {
        await openExpandedTab('ledger-ble', 'ethereum')
        expect(fake.createdTabs[0].url).toBe(
            'chrome-extension://test-extension-id/expanded.html?flow=ledger-ble&chain=ethereum',
        )
    })

    it('opens expanded.html with the scan flow', async () => {
        await openExpandedTab('scan')
        expect(fake.createdTabs[0].url).toBe(
            'chrome-extension://test-extension-id/expanded.html?flow=scan',
        )
    })

    it('creates a new tab when no expanded tab is already open', async () => {
        await openExpandedTab('add-account')

        expect(fake.createdTabs).toEqual([
            {
                url: 'chrome-extension://test-extension-id/expanded.html?flow=add-account',
            },
        ])
        expect(fake.tabUpdates).toEqual([])
        expect(fake.windowUpdates).toEqual([])
    })

    it('focuses and re-points an already-open expanded tab instead of creating a new one', async () => {
        fake.openTabs.push({
            id: 7,
            url: 'chrome-extension://test-extension-id/expanded.html',
            windowId: 42,
        })

        await openExpandedTab('add-account')

        expect(fake.createdTabs).toEqual([])
        expect(fake.tabUpdates).toEqual([
            {
                id: 7,
                changes: {
                    active: true,
                    url: 'chrome-extension://test-extension-id/expanded.html?flow=add-account',
                },
            },
        ])
        expect(fake.windowUpdates).toEqual([
            { windowId: 42, changes: { focused: true } },
        ])
    })

    it('focuses an existing expanded tab regardless of which flow it currently shows', async () => {
        fake.openTabs.push({
            id: 3,
            url: 'chrome-extension://test-extension-id/expanded.html?flow=scan',
            windowId: 9,
        })

        await openExpandedTab()

        expect(fake.createdTabs).toEqual([])
        expect(fake.tabUpdates).toEqual([
            {
                id: 3,
                changes: {
                    active: true,
                    url: 'chrome-extension://test-extension-id/expanded.html',
                },
            },
        ])
    })
})

describe('closeCurrentTab', () => {
    let fake: ChromeFake

    beforeEach(() => {
        fake = createChromeFake()
        globalThis.chrome = fake.chrome
    })

    it('removes the tab hosting the calling extension page', async () => {
        fake.setCurrentTab({
            id: 5,
            url: 'chrome-extension://test-extension-id/expanded.html?flow=scan',
            windowId: 1,
        })

        await closeCurrentTab()

        expect(fake.removedTabIds).toEqual([5])
    })

    it('does nothing when there is no current tab', async () => {
        await closeCurrentTab()

        expect(fake.removedTabIds).toEqual([])
    })
})

describe('consumeInitialExpandedFlow', () => {
    // `consumed` is one-shot module state by design (that's the feature
    // under test) — reset the module between tests so each test gets its
    // own fresh "not yet consumed" instance instead of inheriting whatever
    // a previous test left behind.
    beforeEach(() => {
        vi.resetModules()
    })

    afterEach(() => {
        delete (globalThis as { __PERA_TEST_SEARCH__?: string })
            .__PERA_TEST_SEARCH__
        delete (globalThis as { location?: unknown }).location
        delete (globalThis as { history?: unknown }).history
    })

    it('returns a valid flow exactly once', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=add-account'
        const { consumeInitialExpandedFlow } = await import('../navigation')
        expect(consumeInitialExpandedFlow()).toBe('add-account')
        expect(consumeInitialExpandedFlow()).toBeNull()
    })

    it('returns the scan flow', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=scan'
        const { consumeInitialExpandedFlow } = await import('../navigation')
        expect(consumeInitialExpandedFlow()).toBe('scan')
    })

    it.each([
        'backup-restore-scan',
        'backup-setup',
        'backup-sync-devices',
        'recover-qr',
        'camera-access',
    ])('returns the %s flow', async flow => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = `?flow=${flow}`
        const { consumeInitialExpandedFlow } = await import('../navigation')
        expect(consumeInitialExpandedFlow()).toBe(flow)
    })

    it('keeps reporting the consumed flow after the one-shot read', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=ledger-usb'
        const { consumeInitialExpandedFlow, getConsumedExpandedFlow } =
            await import('../navigation')
        expect(getConsumedExpandedFlow()).toBeNull()

        consumeInitialExpandedFlow()
        consumeInitialExpandedFlow()

        expect(getConsumedExpandedFlow()).toBe('ledger-usb')
    })

    it('reports the chain that came with the consumed flow', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=ledger-ble&chain=ethereum'
        const { consumeInitialExpandedFlow, getConsumedExpandedChainId } =
            await import('../navigation')
        expect(getConsumedExpandedChainId()).toBeNull()

        consumeInitialExpandedFlow()

        expect(getConsumedExpandedChainId()).toBe('ethereum')
    })

    it('strips the chain from the URL with the flow', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=ledger-ble&chain=ethereum'
        ;(globalThis as { location?: { href: string } }).location = {
            href: 'chrome-extension://test-extension-id/expanded.html?flow=ledger-ble&chain=ethereum',
        }
        const replaceState = vi.fn()
        ;(
            globalThis as {
                history?: { replaceState: (...args: unknown[]) => void }
            }
        ).history = { replaceState }
        const { consumeInitialExpandedFlow } = await import('../navigation')

        consumeInitialExpandedFlow()

        expect(replaceState).toHaveBeenCalledWith(
            null,
            '',
            'chrome-extension://test-extension-id/expanded.html',
        )
    })

    it('rejects unknown flows', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=evil'
        const { consumeInitialExpandedFlow } = await import('../navigation')
        expect(consumeInitialExpandedFlow()).toBeNull()
    })

    it('strips ?flow= from the URL via history.replaceState after consuming a valid flow', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=add-account'
        ;(globalThis as { location?: { href: string } }).location = {
            href: 'chrome-extension://test-extension-id/expanded.html?flow=add-account',
        }
        const replaceState = vi.fn()
        ;(
            globalThis as {
                history?: {
                    replaceState: (
                        data: unknown,
                        title: string,
                        url?: string,
                    ) => void
                }
            }
        ).history = { replaceState }
        const { consumeInitialExpandedFlow } = await import('../navigation')

        expect(consumeInitialExpandedFlow()).toBe('add-account')

        expect(replaceState).toHaveBeenCalledTimes(1)
        expect(replaceState).toHaveBeenCalledWith(
            null,
            '',
            'chrome-extension://test-extension-id/expanded.html',
        )
    })

    it('does not touch the URL when the flow is invalid (nothing was consumed)', async () => {
        ;(
            globalThis as { __PERA_TEST_SEARCH__?: string }
        ).__PERA_TEST_SEARCH__ = '?flow=evil'
        ;(globalThis as { location?: { href: string } }).location = {
            href: 'chrome-extension://test-extension-id/expanded.html?flow=evil',
        }
        const replaceState = vi.fn()
        ;(
            globalThis as {
                history?: {
                    replaceState: (
                        data: unknown,
                        title: string,
                        url?: string,
                    ) => void
                }
            }
        ).history = { replaceState }
        const { consumeInitialExpandedFlow } = await import('../navigation')

        expect(consumeInitialExpandedFlow()).toBeNull()
        expect(replaceState).not.toHaveBeenCalled()
    })
})
