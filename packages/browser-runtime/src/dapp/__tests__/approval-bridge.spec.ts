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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DAPP_APPROVAL_TTL_MS } from '@perawallet/wallet-core-dapp/wire'
import {
    APPROVAL_KEEPALIVE_INTERVAL_MS,
    APPROVAL_KEEPALIVE_MAX_MS,
    APPROVAL_POPUP_PORT_PREFIX,
    APPROVAL_WITHDRAWN,
    ApprovalWindowBridge,
    DAPP_APPROVAL_SCOPE,
    POPUP_OPEN_TIMEOUT_MS,
    WITHDRAWN_PASSKEY_HOLD_MS,
    type ConnectionRequestSubmitted,
} from '../approval-bridge'

// A chrome fake capturing windows.create + the two onMessage/onRemoved listeners.
// idOverrides lets a test force a specific sequence of window ids (e.g. to
// simulate Chrome reusing an id after a window fully closes), instead of the
// default ever-incrementing counter. `actionOpenPopup` opts the fake into
// exposing chrome.action.openPopup: 'resolve'/'reject' settle immediately;
// 'manual' returns a promise the test settles itself via the returned
// resolveOpenPopup/rejectOpenPopup, to observe the gap while the bridge is
// still awaiting tryOpenActionPopup. Omitted entirely simulates older Chrome
// where chrome.action.openPopup doesn't exist.
const getPlatformInfoMock = vi.fn(async () => ({}))

const makeChrome = (
    idOverrides?: number[],
    actionOpenPopup?: 'resolve' | 'reject' | 'manual',
    lastFocused?: Partial<chrome.windows.Window>,
) => {
    let onMessage: Function = () => {}
    let onRemoved: Function = () => {}
    let onConnect: Function = () => {}
    const created: any[] = []
    let nextWindowId = 100
    let idIndex = 0
    let resolveOpenPopup: (() => void) | undefined
    let rejectOpenPopup: ((error: Error) => void) | undefined
    const openPopup = vi.fn(() => {
        if (actionOpenPopup === 'manual') {
            return new Promise<void>((resolve, reject) => {
                resolveOpenPopup = resolve
                rejectOpenPopup = reject
            })
        }
        return actionOpenPopup === 'reject'
            ? Promise.reject(new Error('openPopup unavailable'))
            : Promise.resolve(undefined)
    })
    return {
        chromeLike: {
            runtime: {
                id: 'ext-id',
                getURL: (p: string) => `chrome-extension://ext-id/${p}`,
                getPlatformInfo: getPlatformInfoMock,
                onMessage: { addListener: (fn: Function) => (onMessage = fn) },
                onConnect: { addListener: (fn: Function) => (onConnect = fn) },
            },
            windows: {
                create: vi.fn(async (opts: any) => {
                    created.push(opts)
                    const id = idOverrides
                        ? idOverrides[idIndex++]
                        : nextWindowId++
                    return { id }
                }),
                remove: vi.fn(async () => {}),
                onRemoved: { addListener: (fn: Function) => (onRemoved = fn) },
                ...(lastFocused
                    ? { getLastFocused: vi.fn(async () => lastFocused) }
                    : {}),
            },
            ...(actionOpenPopup ? { action: { openPopup } } : {}),
        } as unknown as typeof chrome,
        created,
        openPopup,
        resolveOpenPopup: () => resolveOpenPopup?.(),
        rejectOpenPopup: (error: Error) => rejectOpenPopup?.(error),
        fireMessage: (msg: unknown, sender: unknown) =>
            new Promise(resolve => onMessage(msg, sender, resolve)),
        closeWindow: (id: number) => onRemoved(id),
        // A port the popup opened, and the disconnect its document closing fires.
        connectPort: (name: string, sender: unknown) => {
            let onDisconnect: Function = () => {}
            onConnect({
                name,
                sender,
                onDisconnect: {
                    addListener: (fn: Function) => (onDisconnect = fn),
                },
            })
            return { disconnect: () => onDisconnect() }
        },
    }
}

// Flushes both the microtask queue and a macrotask tick — enough for the
// tryOpenActionPopup -> (fallback) openApprovalWindow -> windows.create
// chain to fully settle before assertions run.
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const trustedSender = {
    id: 'ext-id',
    url: 'chrome-extension://ext-id/approval.html',
}

// The smallest valid connection-proposal context. Cases that only exercise the
// bridge's surface routing, capacity or decision matching vary nothing but the
// request id and origin.
const proposalCtx = (
    requestId: string,
    origin: string,
): Parameters<ApprovalWindowBridge['openConnectionProposal']>[0] => ({
    requestId,
    origin,
    proposalId: requestId,
    connectionKind: 'walletconnect-v1',
    peer: { name: 'dApp', url: origin },
    requested: {
        networks: ['mainnet'],
        chains: ['algorand'],
        methods: ['algo_signTxn'],
    },
    expiresAt: 1,
})

const PASSKEY_CREATE: Parameters<ApprovalWindowBridge['openPasskeyCreate']>[0] =
    {
        requestId: 'pkc-withdrawn',
        origin: 'https://webauthn.io',
        rpId: 'webauthn.io',
        options: {} as never,
    }

describe('ApprovalWindowBridge', () => {
    describe('approval window position', () => {
        const FOCUSED = { left: 100, top: 50, width: 1400, height: 900 }

        const openAndCapture = async (
            lastFocused?: Partial<chrome.windows.Window>,
        ) => {
            const { chromeLike, created } = makeChrome(
                undefined,
                undefined,
                lastFocused,
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            void bridge.openConnectionProposal(
                proposalCtx('pos', 'https://x.com'),
            )
            await flush()
            return created[0]
        }

        it('places the window at the top-right of the focused window', async () => {
            const opts = await openAndCapture(FOCUSED)

            expect(opts.left).toBe(100 + 1400 - 360)
            expect(opts.top).toBe(50)
        })

        it('pins to the focused window origin when it is narrower than the popup', async () => {
            const opts = await openAndCapture({
                left: 10,
                top: 20,
                width: 300,
                height: 400,
            })

            expect(opts.left).toBe(10)
            expect(opts.top).toBe(20)
        })

        it.each([
            ['no focused window is available', undefined],
            [
                'the focused window is minimised',
                { ...FOCUSED, state: 'minimized' as const },
            ],
            ['the focused window has no bounds', { state: 'normal' as const }],
        ])('leaves placement to Chrome when %s', async (_, lastFocused) => {
            const opts = await openAndCapture(lastFocused)

            expect(opts.left).toBeUndefined()
            expect(opts.top).toBeUndefined()
        })
    })

    describe('worker keepalive', () => {
        beforeEach(() => {
            vi.useFakeTimers()
            getPlatformInfoMock.mockClear()
        })
        afterEach(() => {
            vi.useRealTimers()
        })

        it('calls an extension API on each interval while an approval is pending, and stops once it settles', async () => {
            const { chromeLike, closeWindow } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = bridge.openConnectionProposal(
                proposalCtx('k1', 'https://k.com'),
            )
            await vi.advanceTimersByTimeAsync(0)

            await vi.advanceTimersByTimeAsync(
                APPROVAL_KEEPALIVE_INTERVAL_MS * 3,
            )
            expect(getPlatformInfoMock).toHaveBeenCalledTimes(3)

            closeWindow(100)
            expect(await decision).toBeNull()
            await vi.advanceTimersByTimeAsync(
                APPROVAL_KEEPALIVE_INTERVAL_MS * 3,
            )
            expect(getPlatformInfoMock).toHaveBeenCalledTimes(3)
        })

        it('keeps the worker alive while a submitted send awaits its outcome, and stops once it is reported', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'k-send')
            await vi.advanceTimersByTimeAsync(0)
            void fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'submit-connection-request',
                    requestId: 'k-send',
                    signedTransactions: [
                        {
                            scope: {
                                chainId: 'ethereum',
                                networkId: 'mainnet',
                            },
                            id: '0xh',
                            bytes: 'AQID',
                        },
                    ],
                },
                trustedSender,
            )
            const { reportOutcome } =
                (await decision) as ConnectionRequestSubmitted
            getPlatformInfoMock.mockClear()

            await vi.advanceTimersByTimeAsync(
                APPROVAL_KEEPALIVE_INTERVAL_MS * 2,
            )
            expect(getPlatformInfoMock).toHaveBeenCalledTimes(2)

            reportOutcome({ ok: true, txId: '0xh' })
            await vi.advanceTimersByTimeAsync(
                APPROVAL_KEEPALIVE_INTERVAL_MS * 2,
            )
            expect(getPlatformInfoMock).toHaveBeenCalledTimes(2)
        })

        it('lets the worker idle out once an approval has been pending past the cap', async () => {
            const { chromeLike } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            void bridge.openConnectionProposal(
                proposalCtx('k2', 'https://k.com'),
            )
            await vi.advanceTimersByTimeAsync(0)

            await vi.advanceTimersByTimeAsync(APPROVAL_KEEPALIVE_MAX_MS)
            const callsAtCap = getPlatformInfoMock.mock.calls.length
            await vi.advanceTimersByTimeAsync(
                APPROVAL_KEEPALIVE_INTERVAL_MS * 4,
            )

            expect(getPlatformInfoMock.mock.calls.length).toBeLessThanOrEqual(
                callsAtCap + 1,
            )
        })

        // The handler withdraws the window before an idled worker forgets
        // it, so the user never approves into an approval that is gone.
        it('outlasts the EIP-1193 handler expiry of a request on screen', () => {
            expect(APPROVAL_KEEPALIVE_MAX_MS).toBeGreaterThan(
                DAPP_APPROVAL_TTL_MS,
            )
        })
    })

    it('opens a 360x600 popup at approval.html?requestId and resolves on approve', async () => {
        const { chromeLike, created, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('q1', 'https://x.com'),
        )
        // chrome.action is absent from this fake, so the open falls back
        // to the window path after the tryOpenActionPopup check settles.
        await flush()

        expect(created[0].type).toBe('popup')
        expect(created[0].width).toBe(360)
        expect(created[0].height).toBe(600)
        expect(created[0].url).toContain('approval.html?requestId=q1')

        // The window fetches its context (sender-gated).
        const ctx = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'q1',
            },
            trustedSender,
        )
        expect(ctx).toMatchObject({
            requestId: 'q1',
            origin: 'https://x.com',
            kind: 'connection-proposal',
        })

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'q1',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision).toEqual({ approvedAddresses: ['A'] })
    })

    it.each([
        [
            'carries the shown site warning',
            'unchecked',
            { approvedAddresses: ['A'], shownSiteWarning: 'unchecked' },
        ],
        ['drops a warning that is no string', 42, { approvedAddresses: ['A'] }],
    ])('%s with the approval', async (_case, shownSiteWarning, expected) => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openConnectionProposal(
            proposalCtx('q1', 'https://x.com'),
        )
        await flush()

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'q1',
                approvedAddresses: ['A'],
                shownSiteWarning,
            },
            trustedSender,
        )

        expect(await decision).toStrictEqual(expected)
    })

    it('resolves null when the approval window is closed without a decision', async () => {
        const { chromeLike, closeWindow } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openConnectionProposal(
            proposalCtx('q2', 'https://y.com'),
        )
        // No chrome.action in this fake → falls back to the window. flush()
        // drains tryOpenActionPopup -> openApprovalWindow so the window (id
        // 100) is registered before the close, exactly as in real Chrome
        // (onRemoved can only fire for an already-created, registered window).
        await flush()
        closeWindow(100)
        expect(await decision).toBeNull()
    })

    it('ignores resolve messages from an untrusted sender', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openConnectionProposal(
            proposalCtx('q3', 'https://z.com'),
        )
        const ack = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'q3',
                approvedAddresses: ['A'],
            },
            { id: 'ext-id', url: 'https://evil.com/x' }, // page origin, not extension
        )
        expect(ack).toMatchObject({ ok: false })
        // decision stays pending; close it to avoid a dangling promise in the test
        // (assert it did NOT resolve to the injected addresses):
        let settled = false
        void decision.then(() => (settled = true))
        await Promise.resolve()
        expect(settled).toBe(false)
    })

    it('does not leak the closed window id after a completed approval (no cross-talk on window-id reuse)', async () => {
        // Chrome can hand out the same window id again once the previous
        // window is fully closed, so force id 100 to be reused for the
        // second popup.
        const { chromeLike, fireMessage, closeWindow } = makeChrome([100, 100])
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision1 = bridge.openConnectionProposal(
            proposalCtx('q4', 'https://a.com'),
        )
        // Round-trip a get-approval first so the windowId registration
        // (which happens on the microtask after windows.create resolves)
        // has definitely landed before we resolve. flush() first drains the
        // tryOpenActionPopup -> openApprovalWindow fallback chain.
        await flush()
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'q4',
            },
            trustedSender,
        )
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'q4',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision1).toEqual({ approvedAddresses: ['A'] })

        // Chrome now fires the genuine onRemoved for the window finish()
        // just closed itself. windowToRequest no longer has id 100, so this is
        // an unmatched removal and is ignored — it must not affect the reused
        // id for the next approval below.
        closeWindow(100)

        // A brand-new approval reuses window id 100. If the stale entry
        // leaked, registration would immediately (and wrongly) settle this
        // decision to null via the drain-on-registration path, before
        // anyone acted on it.
        const decision2 = bridge.openConnectionProposal(
            proposalCtx('q5', 'https://b.com'),
        )
        await flush()
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'q5',
            },
            trustedSender,
        )
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'q5',
                approvedAddresses: ['B'],
            },
            trustedSender,
        )
        expect(await decision2).toEqual({ approvedAddresses: ['B'] })
    })

    it('opens the toolbar popup via chrome.action.openPopup and never creates a window', async () => {
        const { chromeLike, created, openPopup, fireMessage } = makeChrome(
            undefined,
            'resolve',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('p1', 'https://x.com'),
        )

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'p1',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision).toEqual({ approvedAddresses: ['A'] })
        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(0)
    })

    it('falls back to windows.create when chrome.action.openPopup rejects', async () => {
        const { chromeLike, created, openPopup, fireMessage } = makeChrome(
            undefined,
            'reject',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('p2', 'https://x.com'),
        )
        await flush()

        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(1)
        expect(created[0].url).toContain('approval.html?requestId=p2')

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'p2',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision).toEqual({ approvedAddresses: ['A'] })
    })

    it('falls back to windows.create when chrome.action is absent', async () => {
        const { chromeLike, created, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('p3', 'https://x.com'),
        )
        await flush()

        expect(created.length).toBe(1)
        expect(created[0].url).toContain('approval.html?requestId=p3')

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'reject-approval',
                requestId: 'p3',
            },
            trustedSender,
        )
        expect(await decision).toBeNull()
    })

    it('a foreign window close during a fallback window create does not reject it (no stale-id reuse)', async () => {
        // No chrome.action → the approval falls back to a window, which Chrome
        // assigns id 300. A foreign window (e.g. a just-closed popup) is removed
        // with that same, soon-to-be-reused id while windows.create is still in
        // flight — the exact race the old removedBeforeRegistered stash turned
        // into a spurious cancel (the real-dapp "sign window instantly closes"
        // bug). With the stash gone, the unmatched removal is ignored.
        const { chromeLike, fireMessage, closeWindow } = makeChrome([300])
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('s9', 'https://x.com'),
        )
        // Before create resolves and registers id 300, the foreign id 300 is
        // removed.
        closeWindow(300)
        await flush()

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 's9',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision).toEqual({ approvedAddresses: ['A'] })
    })

    it('get-current-approval returns the pending approval; untrusted sender gets {ok:false}', async () => {
        const { chromeLike, fireMessage } = makeChrome(undefined, 'resolve')
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('p4', 'https://current.com'),
        )
        // The popup only genuinely opens (and only then advertises
        // surface: 'popup') after tryOpenActionPopup resolves — flush lets
        // that happen before asserting get-current-approval sees it.
        await flush()

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toMatchObject({
            kind: 'connection-proposal',
            requestId: 'p4',
            origin: 'https://current.com',
        })

        const untrusted = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            { id: 'ext-id', url: 'https://evil.com/x' },
        )
        expect(untrusted).toMatchObject({ ok: false })
    })

    it('get-current-approval also returns a pending connection-request approval (every kind prefers the toolbar popup)', async () => {
        const { chromeLike, fireMessage } = makeChrome(undefined, 'resolve')
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionRequest({
            requestId: 's7',
            origin: 'https://sign.com',
            connectionId: 'client-1',
            correlationId: '7',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://sign.com' },
            sourceType: 'injected',
        })
        // See the flush() comment in the previous test — surface only
        // becomes 'popup' once tryOpenActionPopup genuinely resolves true.
        await flush()

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toMatchObject({
            kind: 'connection-request',
            requestId: 's7',
            origin: 'https://sign.com',
        })
    })

    it('get-current-approval returns nothing to a page other than the toolbar popup while the popup attempt is still pending', async () => {
        const { chromeLike, fireMessage, resolveOpenPopup } = makeChrome(
            undefined,
            'manual',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('gap-1', 'https://gap.com'),
        )
        // Let openViaPopupOrWindow run up to (and start) its await on
        // tryOpenActionPopup, whose promise is still unsettled in 'manual'
        // mode — this is the exact window Finding 1 was about.
        await Promise.resolve()
        await Promise.resolve()

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toBeNull()

        // Let the attempt resolve so it doesn't dangle past the test.
        resolveOpenPopup()
        await flush()
    })

    it('get-current-approval returns the approval once the popup genuinely opened', async () => {
        const { chromeLike, fireMessage, resolveOpenPopup } = makeChrome(
            undefined,
            'manual',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('gap-2', 'https://gap.com'),
        )
        await Promise.resolve()
        await Promise.resolve()

        resolveOpenPopup()
        await flush()

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toMatchObject({
            kind: 'connection-proposal',
            requestId: 'gap-2',
        })
    })

    it('get-current-approval does not return the approval when the popup attempt failed and the window fallback was used', async () => {
        const { chromeLike, fireMessage, rejectOpenPopup } = makeChrome(
            undefined,
            'manual',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('gap-3', 'https://gap.com'),
        )
        await Promise.resolve()
        await Promise.resolve()

        rejectOpenPopup(new Error('no user gesture'))
        await flush()

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toBeNull()
    })

    it('openPasskeyCreate: falls back to the window and resolve-passkey returns the credential', async () => {
        const { chromeLike, created, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyCreate({
            requestId: 'pkc1',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            userName: 'alice',
            options: { rp: { id: 'webauthn.io' } } as any,
        })
        await flush()
        expect(created[0].url).toContain('approval.html?requestId=pkc1')
        const ctx = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'pkc1',
            },
            trustedSender,
        )
        expect(ctx).toMatchObject({
            kind: 'passkey-create',
            rpId: 'webauthn.io',
            userName: 'alice',
        })
        const CREDENTIAL = { id: 'cred', rawId: 'cred', type: 'public-key' }
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-passkey',
                requestId: 'pkc1',
                credential: CREDENTIAL,
            },
            trustedSender,
        )
        expect(await decision).toEqual({ credential: CREDENTIAL })
    })

    it('openPasskeyCreate: resolves null when the window is closed without a decision', async () => {
        const { chromeLike, closeWindow } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyCreate({
            requestId: 'pkc2',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            options: {} as any,
        })
        await flush()
        closeWindow(100)
        expect(await decision).toBeNull()
    })

    it('reject-passkey settles with the given reason', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyCreate({
            requestId: 'pkc3',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            options: {} as any,
        })
        await flush()
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'reject-passkey',
                requestId: 'pkc3',
                reason: 'declined',
            },
            trustedSender,
        )
        expect(await decision).toEqual({ error: 'declined' })
    })

    it('ignores resolve-passkey messages from an untrusted sender', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyCreate({
            requestId: 'pkc4',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            options: {} as any,
        })
        const ack = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-passkey',
                requestId: 'pkc4',
                credential: { id: 'x' },
            },
            { id: 'ext-id', url: 'https://evil.com/x' },
        )
        expect(ack).toMatchObject({ ok: false })
        let settled = false
        void decision.then(() => (settled = true))
        await Promise.resolve()
        expect(settled).toBe(false)
    })

    it('openPasskeyGet: falls back to the window and resolve-passkey returns the credential', async () => {
        const { chromeLike, created, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyGet({
            requestId: 'pkg1',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            options: {} as any,
        })
        await flush()
        expect(created[0].url).toContain('approval.html?requestId=pkg1')
        const ctx = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'pkg1',
            },
            trustedSender,
        )
        expect(ctx).toMatchObject({ kind: 'passkey-get', rpId: 'webauthn.io' })
        const CREDENTIAL = { id: 'cred2', rawId: 'cred2', type: 'public-key' }
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-passkey',
                requestId: 'pkg1',
                credential: CREDENTIAL,
            },
            trustedSender,
        )
        expect(await decision).toEqual({ credential: CREDENTIAL })
    })

    it('reject-passkey with no reason defaults to "declined"', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyGet({
            requestId: 'pkg2',
            origin: 'https://webauthn.io',
            rpId: 'webauthn.io',
            options: {} as any,
        })
        await flush()
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'reject-passkey',
                requestId: 'pkg2',
            },
            trustedSender,
        )
        expect(await decision).toEqual({ error: 'declined' })
    })

    it('routes a second concurrent request to the window while a popup-surface approval is in flight, and clears once that approval settles', async () => {
        const { chromeLike, created, openPopup, fireMessage } = makeChrome(
            undefined,
            'resolve',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        // A opens via the popup path.
        const decisionA = bridge.openConnectionProposal(
            proposalCtx('race-a', 'https://a.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(0)

        // B arrives from a different origin while A is still pending — it
        // must not contend for the popup.
        const decisionB = bridge.openConnectionProposal(
            proposalCtx('race-b', 'https://b.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(1)
        expect(created[0].url).toContain('approval.html?requestId=race-b')

        // get-current-approval (the popup's own lookup) must still resolve
        // to A, not the window-bound B.
        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            trustedSender,
        )
        expect(current).toMatchObject({
            kind: 'connection-proposal',
            requestId: 'race-a',
        })

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'race-a',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decisionA).toEqual({ approvedAddresses: ['A'] })

        // A has settled, so the popup path is free again for a new request.
        const decisionC = bridge.openConnectionProposal(
            proposalCtx('race-c', 'https://c.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(2)
        expect(created.length).toBe(1)

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'race-b',
                approvedAddresses: ['B'],
            },
            trustedSender,
        )
        expect(await decisionB).toEqual({ approvedAddresses: ['B'] })

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'race-c',
                approvedAddresses: ['C'],
            },
            trustedSender,
        )
        expect(await decisionC).toEqual({ approvedAddresses: ['C'] })
    })

    it('finish() releases the popup-attempt reservation when the approval settles while the attempt is still unsettled (no permanent leak)', async () => {
        // 'manual' mode leaves tryOpenActionPopup's promise unsettled — the
        // exact gap Finding 1 is about: before the fix, the reservation was
        // only cleared on the line AFTER that await, so resolving the
        // approval out of `pending` via a completely different path (here,
        // reject-approval) while the attempt is still in flight left it
        // stuck forever, forcing every later approval to the window.
        //
        // `void`, not `const decision = ...`: the open call's own returned
        // promise doesn't settle until ITS tryOpenActionPopup await
        // resolves, which this test deliberately never does (that promise
        // has no observable effect on the reservation once finish() below
        // has already run) — awaiting it here would hang the test.
        const { chromeLike, openPopup, fireMessage } = makeChrome(
            undefined,
            'manual',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('leak-a', 'https://a.com'),
        )
        await Promise.resolve()
        await Promise.resolve()
        expect(openPopup).toHaveBeenCalledTimes(1)

        const ack = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'reject-approval',
                requestId: 'leak-a',
            },
            trustedSender,
        )
        expect(ack).toMatchObject({ ok: true })

        // A fresh request, issued WHILE A's own tryOpenActionPopup promise
        // is still unsettled, must be free to try the popup itself — if the
        // reservation leaked, this would be forced straight to the window
        // and openPopup would never be called for it.
        void bridge.openConnectionProposal(
            proposalCtx('leak-b', 'https://b.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(2)
    })

    it('releases the popup-attempt reservation once tryOpenActionPopup genuinely settles, even when it falls back to the window', async () => {
        const { chromeLike, created, openPopup } = makeChrome(
            undefined,
            'reject',
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        // A's attempt settles (openPopup rejects, falls back to the window)
        // and the `finally` around tryOpenActionPopup's await clears the
        // reservation as part of that.
        void bridge.openConnectionProposal(
            proposalCtx('rel-a', 'https://a.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(1)

        // B arrives only once A's attempt has fully settled (not
        // concurrently) — it must still be free to try the popup itself.
        void bridge.openConnectionProposal(
            proposalCtx('rel-b', 'https://b.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(2)
        expect(created.length).toBe(2)
    })

    it('routes a second request to the window while the first popup attempt is still unsettled, without a second openPopup call', async () => {
        // 'manual' mode leaves tryOpenActionPopup's promise unsettled until
        // the test explicitly resolves it — this is the exact gap Finding 1
        // (popupAttemptRequestId) exists to cover: at this point A has no
        // `surface: 'popup'` yet (that only gets set AFTER tryOpenActionPopup
        // resolves true), so the OLD `some(e => e.surface === 'popup')` check
        // alone would see the popup slot as free.
        const {
            chromeLike,
            created,
            openPopup,
            resolveOpenPopup,
            fireMessage,
        } = makeChrome(undefined, 'manual')
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        void bridge.openConnectionProposal(
            proposalCtx('mid-a', 'https://a.com'),
        )
        // Let A's openViaPopupOrWindow run up to (and start) its await on
        // tryOpenActionPopup.
        await Promise.resolve()
        await Promise.resolve()
        expect(openPopup).toHaveBeenCalledTimes(1)

        // B arrives while A's attempt is still pending — it must route
        // straight to its own window instead of calling openPopup again.
        const decisionB = bridge.openConnectionProposal(
            proposalCtx('mid-b', 'https://b.com'),
        )
        await flush()
        expect(openPopup).toHaveBeenCalledTimes(1)
        expect(created.length).toBe(1)
        expect(created[0].url).toContain('approval.html?requestId=mid-b')

        // Let A's attempt settle and resolve both requests so nothing is
        // left dangling past the test.
        resolveOpenPopup()
        await flush()
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'mid-b',
                approvedAddresses: ['B'],
            },
            trustedSender,
        )
        expect(await decisionB).toEqual({ approvedAddresses: ['B'] })
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'mid-a',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
    })

    // The rejection path is covered above; this is the promise that never
    // settles at all. chrome.action.openPopup does that on a runner with no
    // window manager, and an unbounded await left the entry registered with
    // `surface` undefined forever — skipped by get-current-approval, with no
    // window ever created and the popup slot burned for the worker's life.
    it('falls back to the window when chrome.action.openPopup never settles', async () => {
        vi.useFakeTimers()
        try {
            const { chromeLike, created, openPopup, fireMessage } = makeChrome(
                undefined,
                'manual',
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            const decision = bridge.openConnectionProposal(
                proposalCtx('hung-popup', 'https://a.com'),
            )

            await vi.advanceTimersByTimeAsync(0)
            expect(openPopup).toHaveBeenCalledTimes(1)
            // Nothing yet — the bridge is still giving the popup its chance.
            expect(created.length).toBe(0)

            await vi.advanceTimersByTimeAsync(POPUP_OPEN_TIMEOUT_MS + 10)

            expect(created.length).toBe(1)
            expect(created[0].url).toContain(
                'approval.html?requestId=hung-popup',
            )

            // And the approval is answerable through that window, rather than
            // being stranded with nothing able to settle it.
            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'resolve-approval',
                    requestId: 'hung-popup',
                    approvedAddresses: ['A'],
                },
                trustedSender,
            )
            expect(await decision).toEqual({ approvedAddresses: ['A'] })
        } finally {
            vi.useRealTimers()
        }
    })

    // A hung openPopup must not burn the single popup slot either: the next
    // approval is entitled to its own attempt.
    it('releases the popup-attempt reservation when openPopup never settles', async () => {
        vi.useFakeTimers()
        try {
            const { chromeLike, created, openPopup } = makeChrome(
                undefined,
                'manual',
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            void bridge.openConnectionProposal(
                proposalCtx('hung-a', 'https://a.com'),
            )
            await vi.advanceTimersByTimeAsync(POPUP_OPEN_TIMEOUT_MS + 10)
            expect(created.length).toBe(1)

            void bridge.openConnectionProposal(
                proposalCtx('hung-b', 'https://b.com'),
            )
            await vi.advanceTimersByTimeAsync(0)
            expect(openPopup).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
    })

    // The approval page shows its success state before closing itself, so a
    // successful decision must leave the window to it; a reject still closes.
    describe('closing the approval window on settle', () => {
        const openWindowApproval = async (
            bridge: ApprovalWindowBridge,
            requestId: string,
            kind: 'proposal' | 'request' | 'passkey',
        ): Promise<{ decision: Promise<unknown> }> => {
            const decision =
                kind === 'proposal'
                    ? bridge.openConnectionProposal(
                          proposalCtx(requestId, 'https://x.com'),
                      )
                    : kind === 'request'
                      ? bridge.openConnectionRequest({
                            requestId,
                            origin: 'https://dapp.example',
                            connectionId: 'client-1',
                            correlationId: '42',
                            chainId: 'algorand',
                            operation: { type: 'sign-transactions', group: [] },
                            authorizedAccounts: ['AAAA'],
                            peer: { name: 'dApp', url: 'https://dapp.example' },
                            sourceType: 'injected',
                        })
                      : bridge.openPasskeyGet({
                            requestId,
                            origin: 'https://webauthn.io',
                            rpId: 'webauthn.io',
                            options: { rpId: 'webauthn.io' } as any,
                        })
            await flush()
            // Wrapped: returning the bare promise would make the caller await
            // the decision itself.
            return { decision }
        }

        it.each([
            {
                kind: 'proposal' as const,
                message: { kind: 'resolve-approval', approvedAddresses: ['A'] },
            },
            {
                kind: 'request' as const,
                message: {
                    kind: 'resolve-connection-request',
                    result: { type: 'sign-transactions', signed: ['c3R4bg=='] },
                },
            },
            {
                kind: 'passkey' as const,
                message: {
                    kind: 'resolve-passkey',
                    credential: { id: 'c', rawId: 'c', type: 'public-key' },
                },
            },
        ])(
            'leaves the window open on $message.kind, and a later user close changes nothing',
            async ({ kind, message }) => {
                const { chromeLike, fireMessage, closeWindow } = makeChrome()
                const bridge = new ApprovalWindowBridge(chromeLike)
                bridge.listen()
                const { decision } = await openWindowApproval(
                    bridge,
                    'ok1',
                    kind,
                )

                await fireMessage(
                    {
                        scope: DAPP_APPROVAL_SCOPE,
                        requestId: 'ok1',
                        ...message,
                    },
                    trustedSender,
                )
                const settled = await decision
                closeWindow(100)

                expect(settled).not.toBeNull()
                expect(chromeLike.windows.remove).not.toHaveBeenCalled()
            },
        )

        it('still closes the window itself on reject-approval', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const { decision } = await openWindowApproval(
                bridge,
                'no1',
                'proposal',
            )

            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'reject-approval',
                    requestId: 'no1',
                },
                trustedSender,
            )

            expect(await decision).toBeNull()
            expect(chromeLike.windows.remove).toHaveBeenCalledWith(100)
        })
    })

    it('finish() does not call windows.remove for a popup-surface approval resolved via resolve-approval', async () => {
        const { chromeLike, fireMessage } = makeChrome(undefined, 'resolve')
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('p5', 'https://x.com'),
        )
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'p5',
                approvedAddresses: ['A'],
            },
            trustedSender,
        )
        expect(await decision).toEqual({ approvedAddresses: ['A'] })
        expect(chromeLike.windows.remove).not.toHaveBeenCalled()
    })

    it('opens a connection-proposal approval and resolves with the approved addresses', async () => {
        const { chromeLike, created, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal({
            requestId: 'req-wc-1',
            origin: 'https://dapp.example',
            proposalId: 'proposal-1',
            connectionKind: 'walletconnect-v1',
            peer: { name: 'dApp', url: 'https://dapp.example' },
            requested: {
                networks: ['mainnet'],
                chains: ['algorand'],
                methods: ['algo_signTxn'],
            },
            expiresAt: 1,
        })
        await flush()
        expect(created[0].url).toContain('approval.html?requestId=req-wc-1')

        const approval = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'get-approval',
                requestId: 'req-wc-1',
            },
            trustedSender,
        )
        expect(approval).toMatchObject({
            kind: 'connection-proposal',
            proposalId: 'proposal-1',
            connectionKind: 'walletconnect-v1',
        })

        // A proposal decision settles through the SAME generic
        // resolve-approval message every other approval kind uses — there is
        // no dedicated proposal resolver.
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'req-wc-1',
                approvedAddresses: ['AAAA'],
            },
            trustedSender,
        )

        expect(await decision).toEqual({ approvedAddresses: ['AAAA'] })
    })

    it('opens a connection-request approval and resolves with the signed result', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionRequest({
            requestId: 'req-wc-2',
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: '42',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })
        await flush()

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-connection-request',
                requestId: 'req-wc-2',
                result: { type: 'sign-transactions', signed: ['c3R4bg=='] },
            },
            trustedSender,
        )

        expect(await decision).toEqual({
            result: { type: 'sign-transactions', signed: ['c3R4bg=='] },
        })
    })

    // The dapp handler answers the page -32004 at its own TTL. Leaving the
    // approval live let the user approve afterwards: the wallet signed, the
    // signature went nowhere, and the user was shown success.
    it('withdraws a connection-request approval so a later approve cannot settle it', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionRequest({
            requestId: 'req-expired',
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: '44',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })
        await flush()

        bridge.withdrawConnectionRequest('req-expired')
        expect(await decision).toBe(APPROVAL_WITHDRAWN)

        const late = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-connection-request',
                requestId: 'req-expired',
                result: { type: 'sign-transactions', signed: ['c3R4bg=='] },
            },
            trustedSender,
        )
        expect(late).toEqual({ ok: false, error: 'unknown request' })
    })

    it('withdraws a passkey approval so a later approve cannot settle it', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()
        const decision = bridge.openPasskeyCreate(PASSKEY_CREATE)
        await flush()

        bridge.withdrawPasskey(PASSKEY_CREATE.requestId)

        expect(await decision).toBeNull()
        expect(chromeLike.windows.remove).toHaveBeenCalledWith(100)
        expect(
            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'resolve-passkey',
                    requestId: PASSKEY_CREATE.requestId,
                    credential: {},
                },
                trustedSender,
            ),
        ).toEqual({ ok: false, error: 'unknown request' })
    })

    it('closes the window of an approval withdrawn while Chrome was still opening it', async () => {
        const { chromeLike } = makeChrome()
        let opened: (win: { id: number }) => void = () => {}
        vi.mocked(chromeLike.windows.create).mockImplementation(
            () => new Promise(resolve => (opened = resolve as never)) as never,
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        const decision = bridge.openPasskeyCreate(PASSKEY_CREATE)
        await flush()

        bridge.withdrawPasskey(PASSKEY_CREATE.requestId)
        opened({ id: 100 })

        expect(await decision).toBeNull()
        expect(chromeLike.windows.remove).toHaveBeenCalledWith(100)
    })

    it('opens no window for an approval withdrawn while its position was being read', async () => {
        const { chromeLike, created } = makeChrome(undefined, undefined, {})
        let focused: (win: object) => void = () => {}
        vi.mocked(chromeLike.windows.getLastFocused).mockImplementation(
            () => new Promise(resolve => (focused = resolve)) as never,
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        const decision = bridge.openPasskeyCreate(PASSKEY_CREATE)
        await flush()

        bridge.withdrawPasskey(PASSKEY_CREATE.requestId)
        focused({})

        expect(await decision).toBeNull()
        expect(created).toHaveLength(0)
    })

    it('closes the window of a request that expired while Chrome was still opening it', async () => {
        const { chromeLike } = makeChrome()
        let opened: (win: { id: number }) => void = () => {}
        vi.mocked(chromeLike.windows.create).mockImplementation(
            () => new Promise(resolve => (opened = resolve as never)) as never,
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        const decision = bridge.openConnectionProposal(
            proposalCtx('expired-opening', 'https://x.com'),
        )
        await flush()

        bridge.withdrawConnectionRequest('expired-opening')
        opened({ id: 100 })

        expect(await decision).toBe(APPROVAL_WITHDRAWN)
        expect(chromeLike.windows.remove).toHaveBeenCalledWith(100)
    })

    it('opens no window for a request that expired while its position was being read', async () => {
        const { chromeLike, created } = makeChrome(undefined, undefined, {})
        let focused: (win: object) => void = () => {}
        vi.mocked(chromeLike.windows.getLastFocused).mockImplementation(
            () => new Promise(resolve => (focused = resolve)) as never,
        )
        const bridge = new ApprovalWindowBridge(chromeLike)
        const decision = bridge.openConnectionProposal(
            proposalCtx('expired-position', 'https://x.com'),
        )
        await flush()

        bridge.withdrawConnectionRequest('expired-position')
        focused({})

        expect(await decision).toBe(APPROVAL_WITHDRAWN)
        expect(created).toHaveLength(0)
    })

    it('rejects a connection-request approval when its window is closed by the user', async () => {
        const { chromeLike, closeWindow } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionRequest({
            requestId: 'req-wc-3',
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: '43',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })
        await flush()
        closeWindow(100)

        expect(await decision).toBeNull()
    })

    const openRequest = (
        bridge: ApprovalWindowBridge,
        requestId: string,
    ): Promise<unknown> =>
        bridge.openConnectionRequest({
            requestId,
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: requestId,
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })

    describe('submitting a connection request', () => {
        const SIGNED = [
            {
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
                id: '0xabc',
                bytes: 'AQID',
            },
        ]
        const submit = (requestId: string, signedTransactions: unknown) => ({
            scope: DAPP_APPROVAL_SCOPE,
            kind: 'submit-connection-request',
            requestId,
            signedTransactions,
        })

        it('settles a submitted connection request without closing its window, and answers with the outcome', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-send')
            await flush()

            const ack = fireMessage(submit('req-send', SIGNED), trustedSender)
            const settled = (await decision) as ConnectionRequestSubmitted

            expect(settled.submitted).toEqual(SIGNED)
            expect(chromeLike.windows.remove).not.toHaveBeenCalled()
            settled.reportOutcome({ ok: true, txId: '0xabc' })
            expect(await ack).toEqual({
                ok: true,
                outcome: { ok: true, txId: '0xabc' },
            })
        })

        it('a close after submit-connection-request settles nothing more', async () => {
            const { chromeLike, fireMessage, closeWindow } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-send')
            await flush()
            void fireMessage(submit('req-send', SIGNED), trustedSender)
            const settled = await decision

            closeWindow(100)

            expect(await decision).toBe(settled)
            expect(
                await fireMessage(
                    {
                        scope: DAPP_APPROVAL_SCOPE,
                        kind: 'reject-approval',
                        requestId: 'req-send',
                    },
                    trustedSender,
                ),
            ).toEqual({ ok: false, error: 'unknown request' })
        })

        it('refuses malformed transactions and leaves the approval pending', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-send')
            await flush()

            const ack = await fireMessage(submit('req-send', []), trustedSender)
            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'reject-approval',
                    requestId: 'req-send',
                },
                trustedSender,
            )

            expect(ack).toMatchObject({ ok: false })
            expect(await decision).toBeNull()
        })

        it('refuses submit-connection-request on a proposal', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            void bridge.openConnectionProposal({
                requestId: 'req-proposal',
                origin: 'https://dapp.example',
                proposalId: 'p-1',
                connectionKind: 'walletconnect-v1',
                peer: { name: 'dApp', url: 'https://dapp.example' },
                requested: {
                    networks: ['mainnet'],
                    chains: ['algorand'],
                    methods: ['algo_signTxn'],
                },
                expiresAt: 1,
            })
            await flush()

            const ack = await fireMessage(
                submit('req-proposal', SIGNED),
                trustedSender,
            )

            expect(ack).toMatchObject({ ok: false })
        })
    })

    describe('declining a connection-request approval', () => {
        it('settles a user reject as null', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-user')
            await flush()

            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'reject-approval',
                    requestId: 'req-user',
                },
                trustedSender,
            )

            expect(await decision).toBeNull()
        })

        it('settles a wallet-side failure with its failure kind', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-failed')
            await flush()

            const ack = await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'fail-connection-request',
                    requestId: 'req-failed',
                    failure: 'invalid-params',
                },
                trustedSender,
            )

            expect(ack).toEqual({ ok: true })
            expect(await decision).toEqual({
                failed: { failure: 'invalid-params' },
            })
        })

        it('settles a failure with no kind as a generic failure', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            const decision = openRequest(bridge, 'req-generic')
            await flush()

            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'fail-connection-request',
                    requestId: 'req-generic',
                },
                trustedSender,
            )

            expect(await decision).toEqual({ failed: {} })
        })

        it.each(['user-rejected', 'made-up', 42])(
            'drops a %s failure kind to the generic failure',
            async failure => {
                const { chromeLike, fireMessage } = makeChrome()
                const bridge = new ApprovalWindowBridge(chromeLike)
                bridge.listen()
                const decision = openRequest(bridge, 'req-forged')
                await flush()

                await fireMessage(
                    {
                        scope: DAPP_APPROVAL_SCOPE,
                        kind: 'fail-connection-request',
                        requestId: 'req-forged',
                        failure,
                    },
                    trustedSender,
                )

                expect(await decision).toEqual({
                    failed: { failure: undefined },
                })
            },
        )

        it('refuses fail-connection-request on any other approval kind', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()
            void bridge.openConnectionProposal({
                requestId: 'req-proposal',
                origin: 'https://dapp.example',
                proposalId: 'p-1',
                connectionKind: 'walletconnect-v1',
                peer: { name: 'dApp', url: 'https://dapp.example' },
                requested: {
                    networks: ['mainnet'],
                    chains: ['algorand'],
                    methods: ['algo_signTxn'],
                },
                expiresAt: 1,
            })
            await flush()

            const ack = await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'fail-connection-request',
                    requestId: 'req-proposal',
                },
                trustedSender,
            )

            expect(ack).toMatchObject({ ok: false })
        })
    })

    // Every pending approval past the first becomes a real OS window, and a
    // connection proposal needs no prior permission — so without a cap a page
    // that varies the request id could bury the desktop with a loop of a few
    // hundred.
    describe('capacity limits', () => {
        const openProposalFrom = (
            bridge: ApprovalWindowBridge,
            origin: string,
            requestId: string,
        ): Promise<unknown> =>
            bridge
                .openConnectionProposal(proposalCtx(requestId, origin))
                // Each rejection is asserted via the returned value; catching
                // here keeps an expected rejection from failing the run as an
                // unhandled one.
                .catch((error: unknown) => error)

        it('refuses more than three concurrent approvals for one origin', async () => {
            const { chromeLike, created } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            for (let i = 0; i < 3; i++) {
                void openProposalFrom(bridge, 'https://spam.example', `q${i}`)
                await flush()
            }
            expect(created).toHaveLength(3)

            const fourth = await openProposalFrom(
                bridge,
                'https://spam.example',
                'q3',
            )
            await flush()

            expect(fourth).toBeInstanceOf(Error)
            expect((fourth as Error).name).toBe('ApprovalRejectedError')
            // The point of the cap: no additional window was opened.
            expect(created).toHaveLength(3)
        })

        it('still admits a different origin once one origin is at its limit', async () => {
            const { chromeLike, created } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            for (let i = 0; i < 3; i++) {
                void openProposalFrom(bridge, 'https://spam.example', `q${i}`)
                await flush()
            }

            void openProposalFrom(bridge, 'https://other.example', 'other-1')
            await flush()

            expect(created).toHaveLength(4)
        })

        it('caps the total across origins', async () => {
            const { chromeLike, created } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            // 3 origins x 3 each would be 9; the global cap of 8 bites first.
            for (const origin of ['a', 'b', 'c']) {
                for (let i = 0; i < 3; i++) {
                    void openProposalFrom(
                        bridge,
                        `https://${origin}.example`,
                        `${origin}-${i}`,
                    )
                    await flush()
                }
            }

            expect(created).toHaveLength(8)
        })

        it('counts a connection proposal against its browser-verified origin, not the peer url', async () => {
            // `origin` on a proposal comes from `peer.url`, which the dApp
            // asserts: varying it per handshake would dodge the per-origin cap
            // and leave only the global one.
            const { chromeLike, created } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            const propose = (requestId: string, peerUrl: string) =>
                bridge
                    .openConnectionProposal({
                        requestId,
                        origin: peerUrl,
                        proposalId: requestId,
                        connectionKind: 'walletconnect-v1',
                        peer: { name: 'dApp', url: peerUrl },
                        requested: {
                            networks: ['mainnet'],
                            chains: ['algorand'],
                            methods: ['algo_signTxn'],
                        },
                        expiresAt: 1,
                        requesterOrigin: 'https://spam.example',
                    })
                    .catch((error: unknown) => error)

            for (let i = 0; i < 3; i++) {
                void propose(`p${i}`, `https://claimed-${i}.example`)
                await flush()
            }
            expect(created).toHaveLength(3)

            const fourth = await propose('p3', 'https://claimed-3.example')
            await flush()

            expect(fourth).toBeInstanceOf(Error)
            expect(created).toHaveLength(3)
        })

        it('frees capacity once an approval settles', async () => {
            const { chromeLike, created, closeWindow } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            for (let i = 0; i < 3; i++) {
                void openProposalFrom(bridge, 'https://spam.example', `q${i}`)
                await flush()
            }
            expect(created).toHaveLength(3)
            closeWindow(100) // user dismisses the first

            // Not awaited: a successfully registered approval stays pending
            // until the user decides. The new window is the evidence it was
            // admitted rather than refused.
            void openProposalFrom(bridge, 'https://spam.example', 'q-next')
            await flush()

            expect(created).toHaveLength(4)
        })

        it('keeps counting withdrawn passkey approvals for a while', async () => {
            vi.useFakeTimers()
            try {
                const { chromeLike } = makeChrome()
                vi.mocked(chromeLike.windows.create).mockImplementation(
                    () => new Promise(() => {}) as never,
                )
                const bridge = new ApprovalWindowBridge(chromeLike)
                const openAndWithdraw = async (requestId: string) => {
                    const opening = bridge.openPasskeyCreate({
                        ...PASSKEY_CREATE,
                        requestId,
                    })
                    opening.catch(() => {})
                    await vi.advanceTimersByTimeAsync(0)
                    bridge.withdrawPasskey(requestId)
                }

                for (let i = 0; i < 5; i++) await openAndWithdraw(`pk${i}`)
                expect(chromeLike.windows.create).toHaveBeenCalledTimes(3)

                await vi.advanceTimersByTimeAsync(WITHDRAWN_PASSKEY_HOLD_MS)
                await openAndWithdraw('pk-later')
                expect(chromeLike.windows.create).toHaveBeenCalledTimes(4)
            } finally {
                vi.useRealTimers()
            }
        })

        // Overwriting left the previous `settle` unreachable, so the request it
        // belonged to was answered by nobody for the life of the worker.
        it('refuses a requestId that is already pending instead of orphaning it', async () => {
            const { chromeLike, created, closeWindow } = makeChrome()
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            const first = bridge.openConnectionProposal(
                proposalCtx('dupe', 'https://x.com'),
            )
            await flush()

            const second = await openProposalFrom(
                bridge,
                'https://x.com',
                'dupe',
            )
            await flush()

            expect(second).toBeInstanceOf(Error)
            expect((second as Error).name).toBe('ApprovalRejectedError')
            expect(created).toHaveLength(1)

            // The original entry survived the collision and still settles.
            closeWindow(100)
            expect(await first).toBeNull()
        })
    })
})

// A decision message settles whatever requestId it names. Without a kind
// check, a `resolve-approval` carrying a connection-request id resolved that
// promise with `{approvedAddresses: []}`, and the host then posted a
// SUCCESSFUL response whose result was undefined.
describe('decision/approval kind matching', () => {
    it('refuses a decision that cannot settle the pending approval', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionRequest({
            requestId: 'req-mismatch',
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: '7',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })
        await flush()

        const res = await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'req-mismatch',
                approvedAddresses: [],
            },
            trustedSender,
        )

        expect(res).toEqual({
            ok: false,
            error: "'resolve-approval' cannot settle a 'connection-request' approval",
        })

        // The approval is untouched and still settles correctly on its own
        // decision message.
        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-connection-request',
                requestId: 'req-mismatch',
                result: { type: 'sign-transactions', signed: ['signed'] },
            },
            trustedSender,
        )
        expect(await decision).toEqual({
            result: { type: 'sign-transactions', signed: ['signed'] },
        })
    })

    it('still allows a decision valid for the approval kind', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionProposal(
            proposalCtx('req-proposal', 'https://dapp.example'),
        )
        await flush()

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'resolve-approval',
                requestId: 'req-proposal',
                approvedAddresses: ['ADDR'],
            },
            trustedSender,
        )

        expect(await decision).toEqual({ approvedAddresses: ['ADDR'] })
    })

    // reject-approval and the window-close path are universal by design.
    it('lets reject-approval settle any kind', async () => {
        const { chromeLike, fireMessage } = makeChrome()
        const bridge = new ApprovalWindowBridge(chromeLike)
        bridge.listen()

        const decision = bridge.openConnectionRequest({
            requestId: 'req-any',
            origin: 'https://dapp.example',
            connectionId: 'client-1',
            correlationId: '8',
            chainId: 'algorand',
            operation: { type: 'sign-transactions', group: [] },
            authorizedAccounts: ['AAAA'],
            peer: { name: 'dApp', url: 'https://dapp.example' },
            sourceType: 'injected',
        })
        await flush()

        await fireMessage(
            {
                scope: DAPP_APPROVAL_SCOPE,
                kind: 'reject-approval',
                requestId: 'req-any',
            },
            trustedSender,
        )

        expect(await decision).toBeNull()
    })
})

// Chrome settles openPopup() only after the popup's first load stops, so the
// popup's own get-current-approval can land first.
describe('the toolbar popup asking before openPopup settles', () => {
    const popupSender = {
        id: 'ext-id',
        url: 'chrome-extension://ext-id/popup.html',
    }

    const startProposal = async (requestId: string) => {
        const chrome = makeChrome(undefined, 'manual')
        const bridge = new ApprovalWindowBridge(chrome.chromeLike)
        bridge.listen()
        const decision = bridge.openConnectionProposal(
            proposalCtx(requestId, 'https://dapp.example'),
        )
        // Up to the attempt's await on openPopup, still unsettled.
        await Promise.resolve()
        await Promise.resolve()
        return { ...chrome, decision }
    }

    it('gets the approval: the popup asking is the proof it opened', async () => {
        const { fireMessage, resolveOpenPopup } = await startProposal('early-1')

        const current = await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            popupSender,
        )

        expect(current).toMatchObject({
            kind: 'connection-proposal',
            requestId: 'early-1',
        })
        resolveOpenPopup()
        await flush()
    })

    it('keeps the approval through the unclaimed sweep once openPopup settles', async () => {
        vi.useFakeTimers()
        try {
            const { decision, fireMessage, resolveOpenPopup } =
                await startProposal('early-2')
            await fireMessage(
                { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
                popupSender,
            )

            resolveOpenPopup()
            await vi.advanceTimersByTimeAsync(60_000)

            let settled = false
            void decision.then(() => (settled = true))
            await Promise.resolve()
            expect(settled).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    it('opens no approval window when openPopup then fails, and the popup closing rejects', async () => {
        const { decision, created, connectPort, fireMessage, rejectOpenPopup } =
            await startProposal('early-3')
        await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            popupSender,
        )
        const port = connectPort(
            `${APPROVAL_POPUP_PORT_PREFIX}early-3`,
            popupSender,
        )

        rejectOpenPopup(new Error('Popup closed before it finished loading'))
        await flush()
        expect(created).toHaveLength(0)

        port.disconnect()
        expect(await decision).toBeNull()
    })

    it('opens no approval window when openPopup fails after the user already decided', async () => {
        const { decision, created, connectPort, fireMessage, rejectOpenPopup } =
            await startProposal('early-4')
        await fireMessage(
            { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
            popupSender,
        )
        connectPort(
            `${APPROVAL_POPUP_PORT_PREFIX}early-4`,
            popupSender,
        ).disconnect()
        expect(await decision).toBeNull()

        rejectOpenPopup(new Error('Popup closed before it finished loading'))
        await flush()

        expect(created).toHaveLength(0)
    })
})

// The toolbar popup emits no windows.onRemoved, so nothing observes a user
// dismissing it before its get-current-approval round-trip lands. That left
// the entry pending forever AND burned the single popup slot, forcing every
// later approval in the worker's life into a separate window.
describe('unclaimed toolbar-popup approvals', () => {
    it('settles as a rejection when the popup never claims it', async () => {
        vi.useFakeTimers()
        try {
            const { chromeLike } = makeChrome(undefined, 'resolve')
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            const decision = bridge.openConnectionProposal(
                proposalCtx('unclaimed', 'https://x.com'),
            )
            await vi.advanceTimersByTimeAsync(0)
            await vi.advanceTimersByTimeAsync(6000)

            expect(await decision).toBeNull()
        } finally {
            vi.useRealTimers()
        }
    })

    it('frees the popup slot so the next approval can use it again', async () => {
        vi.useFakeTimers()
        try {
            const { chromeLike, created, openPopup } = makeChrome(
                undefined,
                'resolve',
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            void bridge.openConnectionProposal(
                proposalCtx('first', 'https://x.com'),
            )
            await vi.advanceTimersByTimeAsync(0)
            expect(openPopup).toHaveBeenCalledTimes(1)
            expect(created).toHaveLength(0) // took the popup slot

            await vi.advanceTimersByTimeAsync(6000) // dismissed, never claimed

            void bridge.openConnectionProposal(
                proposalCtx('second', 'https://x.com'),
            )
            await vi.advanceTimersByTimeAsync(0)

            // Slot released, so this one gets the popup too rather than
            // being forced into a window.
            expect(openPopup).toHaveBeenCalledTimes(2)
            expect(created).toHaveLength(0)
        } finally {
            vi.useRealTimers()
        }
    })

    it('leaves a claimed approval pending for the user to decide', async () => {
        vi.useFakeTimers()
        try {
            const { chromeLike, fireMessage } = makeChrome(undefined, 'resolve')
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            const decision = bridge.openConnectionProposal(
                proposalCtx('claimed', 'https://x.com'),
            )
            await vi.advanceTimersByTimeAsync(0)

            // The popup fetches it — this is the claim.
            await fireMessage(
                { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
                trustedSender,
            )
            await vi.advanceTimersByTimeAsync(60_000)

            let settled = false
            void decision.then(() => (settled = true))
            await Promise.resolve()
            expect(settled).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    describe('popup lifetime', () => {
        const claimPopupApproval = async (requestId: string) => {
            const chrome = makeChrome(undefined, 'resolve')
            const bridge = new ApprovalWindowBridge(chrome.chromeLike)
            bridge.listen()
            const decision = bridge.openConnectionProposal(
                proposalCtx(requestId, 'https://dapp.example'),
            )
            await flush()
            await chrome.fireMessage(
                { scope: DAPP_APPROVAL_SCOPE, kind: 'get-current-approval' },
                trustedSender,
            )
            return { ...chrome, decision }
        }

        it('rejects a claimed popup approval once its popup is gone', async () => {
            const { decision, connectPort } = await claimPopupApproval('p1')
            const port = connectPort(
                `${APPROVAL_POPUP_PORT_PREFIX}p1`,
                trustedSender,
            )

            port.disconnect()

            expect(await decision).toBeNull()
        })

        it('keeps a decision the popup delivered before it closed', async () => {
            const { decision, connectPort, fireMessage } =
                await claimPopupApproval('p2')
            const port = connectPort(
                `${APPROVAL_POPUP_PORT_PREFIX}p2`,
                trustedSender,
            )
            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'resolve-approval',
                    requestId: 'p2',
                    approvedAddresses: ['A'],
                },
                trustedSender,
            )

            port.disconnect()

            expect(await decision).toEqual({ approvedAddresses: ['A'] })
        })

        it('ignores a port opened by a page outside the extension', async () => {
            const { decision, connectPort, fireMessage } =
                await claimPopupApproval('p3')
            const port = connectPort(`${APPROVAL_POPUP_PORT_PREFIX}p3`, {
                id: 'ext-id',
                url: 'https://evil.example/x',
            })

            port.disconnect()
            await fireMessage(
                {
                    scope: DAPP_APPROVAL_SCOPE,
                    kind: 'resolve-approval',
                    requestId: 'p3',
                    approvedAddresses: ['A'],
                },
                trustedSender,
            )

            expect(await decision).toEqual({ approvedAddresses: ['A'] })
        })
    })

    describe('approval window that cannot be created', () => {
        const FOCUSED = { left: 5000, top: 50, width: 1400, height: 900 }

        it('retries without a position when Chrome refuses the bounds', async () => {
            const { chromeLike, created } = makeChrome(
                undefined,
                undefined,
                FOCUSED,
            )
            vi.mocked(chromeLike.windows.create).mockRejectedValueOnce(
                new Error(
                    'Invalid value for bounds. Bounds must be at least 50% within visible screen space.',
                ),
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            void bridge.openConnectionProposal(
                proposalCtx('w1', 'https://dapp.example'),
            )
            await flush()

            expect(chromeLike.windows.create).toHaveBeenCalledTimes(2)
            expect(created.at(-1)).not.toHaveProperty('left')
            expect(created.at(-1)).not.toHaveProperty('top')
        })

        it('releases the request when no window can be opened', async () => {
            const { chromeLike, fireMessage } = makeChrome()
            vi.mocked(chromeLike.windows.create).mockRejectedValue(
                new Error('No window'),
            )
            const bridge = new ApprovalWindowBridge(chromeLike)
            bridge.listen()

            await expect(
                bridge.openConnectionProposal(
                    proposalCtx('w2', 'https://dapp.example'),
                ),
            ).rejects.toThrow('No window')

            expect(
                await fireMessage(
                    {
                        scope: DAPP_APPROVAL_SCOPE,
                        kind: 'get-approval',
                        requestId: 'w2',
                    },
                    trustedSender,
                ),
            ).toMatchObject({ ok: false, error: 'unknown request' })
        })
    })
})
