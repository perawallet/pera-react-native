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

import { expect } from '@playwright/test'
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test'

/**
 * Replaces `chrome.action.openPopup` in every service worker of `context`.
 * Headless Chrome really opens the toolbar popup, which claims the approval and
 * is dismissed as soon as a test opens a tab of its own, and a dismissed popup
 * rejects its approval. This one opens nothing, so the popup.html tab a test
 * opens plays the toolbar popup; like the real API, it rejects when there is no
 * browser window to attach to.
 */
export const standInForToolbarPopup = async (
    context: BrowserContext,
): Promise<void> => {
    const install = (worker: Worker): Promise<void> =>
        worker
            .evaluate(() => {
                ;(
                    chrome.action as { openPopup: () => Promise<void> }
                ).openPopup = async () => {
                    const windows = await chrome.windows.getAll()
                    if (windows.length === 0) {
                        throw new Error('No browser window to open in')
                    }
                }
            })
            .catch(() => {})
    context.on('serviceworker', worker => void install(worker))
    await Promise.all(context.serviceWorkers().map(install))
}

/** The toolbar popup's real dimensions. */
const POPUP_VIEWPORT = { width: 360, height: 600 }

const APPROVAL_WINDOW_URL = 'approval.html?requestId='

export type ApprovalSurfaceKind = 'popup' | 'window'

export type OpenedApprovalSurface = {
    approvalPage: Page
    approvalErrors: Error[]
    /** Which surface the service worker actually opened. */
    surface: ApprovalSurfaceKind
}

/**
 * Without this, module-eval crashes in the bundle surface as bare selector
 * timeouts with no sign of the real cause.
 */
export const trackPageErrors = (targetPage: Page): Error[] => {
    const errors: Error[] = []
    targetPage.on('pageerror', error => errors.push(error))
    return errors
}

/**
 * Asks the service worker whether a *popup-surfaced* approval is pending.
 * `get-current-approval` deliberately skips entries whose surface is 'window'
 * (approval-bridge.ts), so this stays null for the whole window path.
 */
const pendingPopupApproval = (page: Page): Promise<unknown> =>
    page.evaluate(
        scope =>
            new Promise<unknown>(resolve => {
                const runtime = (
                    globalThis as unknown as {
                        chrome?: {
                            runtime?: {
                                sendMessage?: (
                                    message: unknown,
                                    callback: (r: unknown) => void,
                                ) => void
                            }
                        }
                    }
                ).chrome?.runtime
                if (!runtime?.sendMessage) {
                    resolve(null)
                    return
                }
                runtime.sendMessage(
                    { scope, kind: 'get-current-approval' },
                    resolve,
                )
            }),
        'pera-dapp-approval',
    )

/**
 * Waits for an approval surface to open and returns it, accepting whichever
 * one the service worker actually produced.
 *
 * Both are legitimate product paths, and which one we get is not ours to
 * choose: ApprovalWindowBridge.openViaPopupOrWindow tries
 * `chrome.action.openPopup()` first and only marks the entry
 * `surface: 'popup'` if that resolves true, otherwise falling back to
 * `chrome.windows.create('approval.html?...')` and `surface: 'window'`.
 * openPopup rejects when the toolbar popup is dismissed before finishing its
 * first load, which on a headless CI runner with no window manager it
 * routinely is — so requiring the popup surface made these specs fail on the
 * environment rather than on the product. It failed *permanently* rather than
 * slowly, too: once the entry is 'window', `get-current-approval` filters it
 * out forever, so no timeout or retry could ever turn that null into a value.
 *
 * Both surfaces mount the same DappRequestRoutes.web.tsx and route on
 * `approval.kind`, so every screen testID is identical either way.
 *
 * Callers that specifically assert one surface should keep driving it
 * directly — see walletconnect.spec.ts's window-fallback test, which closes
 * every page first so openPopup has nothing to attach to.
 */
export const openApprovalSurface = async ({
    context,
    page,
    extensionId,
    timeout = 20_000,
}: {
    context: BrowserContext
    /**
     * A live extension page to poll the service worker through. The window
     * surface is observable without it, but the popup surface is not.
     */
    page: Page
    extensionId: string
    timeout?: number
}): Promise<OpenedApprovalSurface> => {
    if (page.isClosed()) {
        throw new Error(
            'openApprovalSurface: `page` is closed, so the popup surface cannot be polled for — pass a live extension page.',
        )
    }

    // The window may have opened before this call (the approval is triggered
    // by the caller), so read the page list rather than only waiting for the
    // next 'page' event.
    let windowPage: Page | undefined
    await expect
        .poll(
            async () => {
                windowPage = context
                    .pages()
                    .find(candidate =>
                        candidate.url().includes(APPROVAL_WINDOW_URL),
                    )
                if (windowPage) return 'window'
                return (await pendingPopupApproval(page)) === null
                    ? null
                    : 'popup'
            },
            { timeout },
        )
        .not.toBeNull()

    if (windowPage) {
        await windowPage.waitForLoadState('domcontentloaded')
        // Attached after load because the service worker opened this page, not
        // us — the same trade-off the window-fallback test already makes.
        return {
            approvalPage: windowPage,
            approvalErrors: trackPageErrors(windowPage),
            surface: 'window',
        }
    }

    // Playwright can neither click the toolbar icon nor see its popup as a
    // 'page', so drive the popup surface by navigating a fresh tab straight to
    // popup.html — the same surface and get-current-approval discovery path
    // the real toolbar popup uses.
    const approvalPage = await context.newPage()
    await approvalPage.setViewportSize(POPUP_VIEWPORT)
    // Before navigation, so module-eval crashes on load are caught.
    const approvalErrors = trackPageErrors(approvalPage)
    await approvalPage.goto(`chrome-extension://${extensionId}/popup.html`)
    await approvalPage.waitForLoadState('domcontentloaded')
    return { approvalPage, approvalErrors, surface: 'popup' }
}

/** Asserts the page is one of the two approval surfaces. */
export const expectApprovalSurfaceUrl = (approvalPage: Page): void => {
    expect(approvalPage.url()).toMatch(/(popup|approval)\.html/)
}

/**
 * How long an approval window's primary action stays disarmed after mount.
 * Mirrors `APPROVAL_ARMING_DELAY_MS` in `useApprovalArming.web.ts`, which this
 * tree cannot import; a drift there shows up here as a flake.
 */
const APPROVAL_ARMING_DELAY_MS = 500

/** Mirrors `TAP_TO_CONFIRM_WEB_MIN_CONFIRM_DELAY` in `constants/ui.ts`, plus slack. */
const TAP_TO_CONFIRM_GAP_MS = 400 + 100

/**
 * Arms an approval-window action: input inside the window, then the delay.
 * A bare `click()` would deadlock, as Playwright waits for the control to be
 * enabled before it moves the pointer that enables it.
 *
 * Arming listens for input on the whole window, so the pointer moves over a
 * corner rather than the control: the control remounts on every disabled flip
 * and has no box mid-remount. Moves repeat until it arms, because a blur
 * disarms the window and a move that lands before the listeners mount is lost.
 */
export const armApprovalAction = async (
    approvalPage: Page,
    control: Locator,
): Promise<void> => {
    await expect(control).toBeVisible()
    await expect(async () => {
        await approvalPage.mouse.move(4, 4)
        await approvalPage.mouse.move(8, 8)
        await expect(control).not.toHaveAttribute('aria-disabled', 'true', {
            timeout: APPROVAL_ARMING_DELAY_MS * 2,
        })
    }).toPass({ timeout: 15_000 })
}

/** Taps the review's "more below" hint: signing holds Confirm until a review that overflows is read to its end. */
export const scrollReviewToEnd = async (approvalPage: Page): Promise<void> => {
    const hint = approvalPage.getByTestId('review_scroll_hint')
    await hint.click()
    await expect(hint).toBeHidden()
}

/**
 * Arms the web tap-to-confirm, then taps twice with the required gap. Each tap
 * re-arms first: a blur between the taps disarms the window, and a tap on the
 * disarmed control is swallowed. The re-arm fits inside the armed state's
 * timeout (`TAP_TO_CONFIRM_WEB_ARMED_TIMEOUT`, 3s).
 */
export const tapToConfirm = async (
    approvalPage: Page,
    control: Locator,
): Promise<void> => {
    await armApprovalAction(approvalPage, control)
    await control.click()
    await approvalPage.waitForTimeout(TAP_TO_CONFIRM_GAP_MS)
    await armApprovalAction(approvalPage, control)
    await control.click()
}

/**
 * Arms Connect, then selects the first account unless one is already selected.
 * Connect stays disabled until the arming delay passes and input lands inside
 * the approval window, so only then does its state report the selection.
 */
export const selectAccountAndArmConnect = async (
    approvalPage: Page,
    connectButton: Locator,
): Promise<void> => {
    const firstAccount = approvalPage.getByRole('checkbox').first()
    await expect(firstAccount).toBeVisible({ timeout: 20_000 })
    await connectButton.hover()
    await approvalPage.waitForTimeout(APPROVAL_ARMING_DELAY_MS)
    if ((await connectButton.getAttribute('aria-disabled')) === 'true') {
        await firstAccount.click()
    }
    await expect(connectButton).not.toHaveAttribute('aria-disabled', 'true')
}

/**
 * Picks the first account in an EVM connect list, then arms Connect. A
 * page-opened window starts with none picked, and the rows wait for the same
 * arming as Connect. The radio's checked state is not exposed on web, so
 * Connect enabling is what shows the pick landed.
 */
export const selectEvmAccountAndArmConnect = async (
    approvalPage: Page,
    connectButton: Locator,
): Promise<Locator> => {
    const row = approvalPage.getByRole('radio').first()
    await expect(row).toBeVisible({ timeout: 20_000 })
    await armApprovalAction(approvalPage, row)
    await row.click()
    // Connect enables only once an account is picked.
    await armApprovalAction(approvalPage, connectButton)
    return row
}
