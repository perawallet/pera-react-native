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

import type { Optional, Nullable } from '@perawallet/wallet-core-shared'

export type ExpandedFlow =
    | 'add-account'
    | 'scan'
    | 'ledger-usb'
    | 'ledger-ble'
    | 'asb-import'
    | 'backup-restore-scan'
    | 'backup-setup'
    | 'backup-sync-devices'
    | 'recover-qr'
    | 'camera-access'
    | 'resume'

const FLOWS: readonly string[] = [
    'add-account',
    'scan',
    'ledger-usb',
    'ledger-ble',
    'asb-import',
    'backup-restore-scan',
    'backup-setup',
    'backup-sync-devices',
    'recover-qr',
    'camera-access',
    'resume',
]

/**
 * Finds an already-open expanded tab, if any, so re-triggering a
 * blur-fragile flow focuses it instead of stacking a duplicate tab.
 * Querying by URL for the extension's own pages doesn't require the `tabs`
 * permission — that's only needed to read url/title of tabs the extension
 * doesn't own.
 */
const findExpandedTab = async (): Promise<Optional<chrome.tabs.Tab>> => {
    const tabs = await chrome.tabs.query({
        url: `${chrome.runtime.getURL('expanded.html')}*`,
    })
    return tabs[0]
}

/**
 * Opens (or deep-links into) the full-tab surface, for the flows the 360x600
 * toolbar popup can't host: the QR scanner, the Ledger WebHID/Web Bluetooth
 * device pickers and the backup-file open/save dialogs, all of which take
 * focus and so close the popup. Chrome auto-closes the popup when the created tab takes
 * focus, which is the intended hand-off.
 *
 * If an expanded tab is already open, it's focused and re-pointed at the new
 * `?flow=` instead of stacking a second tab. `chainId` rides along as
 * `&chain=` for a flow that already knows its chain.
 */
export const openExpandedTab = async (
    flow?: ExpandedFlow,
    chainId?: string,
): Promise<void> => {
    const query = new URLSearchParams()
    if (flow) query.set('flow', flow)
    if (flow && chainId) query.set('chain', chainId)
    const search = query.toString()
    const url = chrome.runtime.getURL(
        search ? `expanded.html?${search}` : 'expanded.html',
    )

    const existing = await findExpandedTab()
    if (existing?.id !== undefined) {
        await chrome.tabs.update(existing.id, { active: true, url })
        if (existing.windowId !== undefined) {
            await chrome.windows.update(existing.windowId, { focused: true })
        }
        return
    }

    await chrome.tabs.create({ url })
}

/** Opens an arbitrary external URL in a new browser tab (webview pushWebView
 * → real tab on web; the injected window.pera provider supplies connect/sign). */
export const openExternalTab = (url: string): void => {
    void chrome.tabs.create({ url })
}

/**
 * Closes the tab hosting the calling extension page. `window.close()`
 * can't close a chrome.tabs.create'd tab, but tabs.getCurrent/remove can,
 * and neither needs the `tabs` permission for the extension's own page.
 */
export const closeCurrentTab = async (): Promise<void> => {
    const tab = await chrome.tabs.getCurrent()
    if (tab?.id !== undefined) await chrome.tabs.remove(tab.id)
}

let consumed = false
let consumedFlow: Nullable<ExpandedFlow> = null
let consumedChainId: Nullable<string> = null

const readSearch = (): string => {
    const testSeam = (globalThis as { __PERA_TEST_SEARCH__?: string })
        .__PERA_TEST_SEARCH__
    if (typeof testSeam === 'string') return testSeam
    const loc = (globalThis as { location?: { search?: string } }).location
    return loc?.search ?? ''
}

/**
 * Strips `?flow=` from the address bar after it's been consumed, so a manual
 * reload of the expanded tab can't re-trigger the same navigation. Best
 * effort: silently no-ops if `location`/`history` aren't present (e.g. the
 * `__PERA_TEST_SEARCH__` seam has no matching fake location installed).
 */
const stripFlowFromUrl = (): void => {
    const loc = (globalThis as { location?: { href?: string } }).location
    const historyObj = (
        globalThis as {
            history?: {
                replaceState: (
                    data: unknown,
                    title: string,
                    url?: string,
                ) => void
            }
        }
    ).history
    if (!loc?.href || typeof historyObj?.replaceState !== 'function') return
    const url = new URL(loc.href)
    url.searchParams.delete('flow')
    url.searchParams.delete('chain')
    historyObj.replaceState(null, '', url.toString())
}

/**
 * One-shot read of the ?flow= deep-link param the popup passed to
 * expanded.html. Consumed exactly once so re-renders/HMR can't re-trigger a
 * navigation, and the param is stripped from the URL so a manual tab reload
 * doesn't re-trigger it either.
 */
export const consumeInitialExpandedFlow = (): Nullable<ExpandedFlow> => {
    if (consumed) return null
    consumed = true
    const params = new URLSearchParams(readSearch())
    const flow = params.get('flow')
    if (flow === null || !FLOWS.includes(flow)) return null
    stripFlowFromUrl()
    consumedFlow = flow as ExpandedFlow
    consumedChainId = params.get('chain')
    return consumedFlow
}

/** The `&chain=` the popup passed with the consumed flow; not validated here. */
export const getConsumedExpandedChainId = (): Nullable<string> =>
    consumedChainId

/**
 * The flow this tab was opened for, once `consumeInitialExpandedFlow` has
 * read it. Unlike that one-shot read, it stays set for the tab's lifetime, so
 * a screen deep in the flow can tell a hand-off tab from a plain one.
 */
export const getConsumedExpandedFlow = (): Nullable<ExpandedFlow> =>
    consumedFlow
