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

import type { ChainId, NetworkId } from '@perawallet/wallet-core-chain-contract'
import type { SerializedCredential } from '@perawallet/wallet-core-passkeys/webauthn'
import type { SourceType } from '@perawallet/wallet-core-connections'
import { pendingCapacityBreach } from '@perawallet/wallet-core-connections/capacity'
import {
    DAPP_REQUEST_FAILURES,
    type DappRequestFailure,
} from '@perawallet/wallet-core-connections/dappRequest'
import type {
    ConnectionKind,
    ConnectionPeer,
} from '@perawallet/wallet-extension-connections'
import {
    isWireSignedTransactions,
    isWireWalletOperationResult,
    type ConnectionErrorReason,
    type WireSignedSendOutcome,
    type WireSignedTransaction,
    type WireWalletOperation,
    type WireWalletOperationResult,
} from '../connections/protocol'
import { isTrustedExtensionPageSender } from '@perawallet/wallet-extension-platform-chrome/messaging'
import {
    AppError,
    ErrorCategory,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type {
    PasskeyDecision,
    PasskeyCreateApprovalContext,
    PasskeyGetApprovalContext,
    PasskeyApprovalOpener,
} from './passkey-opener'

export const DAPP_APPROVAL_SCOPE = 'pera-dapp-approval' as const

export type PendingApproval =
    | {
          kind: 'connection-proposal'
          requestId: string
          // dApp-asserted, derived from `peer.url`; display only.
          origin: string
          faviconUrl?: string
          proposalId: string
          connectionKind: ConnectionKind
          peer: ConnectionPeer
          /** Chain-reported network ids (`ChainScope['networkId']`), not a four-value Algorand type. */
          requested: {
              networks: string[]
              chains: ChainId[]
              methods: string[]
          }
          expiresAt: number
          // Browser-verified origin of the requesting tab; absent for a
          // user-initiated pairing. Never conflate with `origin` above.
          requesterOrigin?: string
      }
    | {
          kind: 'connection-request'
          requestId: string
          origin: string
          faviconUrl?: string
          connectionId: string
          correlationId: string
          /** The chain this request answers for; the approval window rebuilds `InboundMessage` from it. */
          chainId: ChainId
          operation: WireWalletOperation
          authorizedAccounts: string[]
          peer: ConnectionPeer
          /**
           * Which handler raised this. The approval window drives its failure
           * copy off it, so a guess here shows the wrong surface — or none.
           */
          sourceType: SourceType
          // Browser-verified origin of the requesting tab. Never conflate with
          // `origin` above, which is derived from the dApp-asserted `peer.url`.
          verifiedOrigin?: string
      }
    | {
          // Notification-only: the host already refused the peer. The surface's
          // single button settles this entry so the window closes.
          kind: 'connection-error'
          requestId: string
          origin: string
          faviconUrl?: string
          reason: ConnectionErrorReason
          peer?: ConnectionPeer
          activeNetwork?: NetworkId
      }
    | ({
          kind: 'passkey-create'
          // Optional on every kind so generic readers of `PendingApproval | null`
          // type-check without narrowing on `kind` first.
          faviconUrl?: string
      } & PasskeyCreateApprovalContext)
    | ({
          kind: 'passkey-get'
          faviconUrl?: string
      } & PasskeyGetApprovalContext)

/**
 * `origin` is dApp-asserted on the connection kinds (it comes from `peer.url`),
 * so a page varying `peerMeta.url` per handshake would dodge the per-origin cap
 * entirely. The browser-verified origin is used wherever the kind carries one.
 */
const capacityKeyFor = (approval: PendingApproval): string =>
    ('requesterOrigin' in approval ? approval.requesterOrigin : undefined) ??
    approval.origin

// Each open* method stores its typed `resolve` widened to this so one pending
// map serves every approval kind; the cast back happens in that method's executor.
type Settle = (decision: unknown) => void

// The manifest's action.default_popup.
const TOOLBAR_POPUP_PAGE = 'popup.html'

// How long a toolbar-popup approval may go unclaimed before it counts as dismissed:
// longer than first paint plus one round-trip, far shorter than a user deliberating.
const POPUP_CLAIM_TIMEOUT_MS = 5000

// `chrome.action.openPopup()` can neither resolve nor reject (no window manager:
// headless CI, a minimised browser). Awaited unbounded, the approval is stranded
// with no surface and the popup slot reserved for the worker's life. Sized above
// a cold popup boot so a slow-but-working popup is not pre-empted; a late resolve is ignored.
export const POPUP_OPEN_TIMEOUT_MS = 4000

// Chrome stops an idle extension worker after 30 s, and every pending
// approval's state lives here in memory: a user who reads a request (or
// confirms on a Ledger) for longer would approve into a worker that no longer
// knows it. Any extension API call resets the idle timer, so one runs on this
// cadence while an approval is pending.
export const APPROVAL_KEEPALIVE_INTERVAL_MS = 25_000
// Backstop for an approval that is never settled: past this since the last
// one opened, the worker is left to idle out as it would without the keepalive.
export const APPROVAL_KEEPALIVE_MAX_MS = 15 * 60_000

/**
 * A page can withdraw its own passkey approval, so one that opens and aborts in
 * a loop would never reach the pending cap; a withdrawn one keeps counting for
 * this long.
 */
export const WITHDRAWN_PASSKEY_HOLD_MS = 30_000

/**
 * Name prefix, followed by the request id, of the port a toolbar popup holds
 * open while it shows a claimed approval. The popup's `pagehide` reject is
 * often lost as it closes, and the popup emits no windows.onRemoved, so the
 * port dropping is the one dependable signal that it is gone.
 */
export const APPROVAL_POPUP_PORT_PREFIX = 'pera-approval-popup:'

export const APPROVAL_WINDOW_WIDTH = 360
export const APPROVAL_WINDOW_HEIGHT = 600

// Which approval kinds each decision message may settle. `get-approval` and the
// universal rejects are omitted: valid for every kind.
const DECISION_KINDS: Record<string, readonly PendingApproval['kind'][]> = {
    'resolve-approval': ['connection-proposal'],
    'resolve-connection-request': ['connection-request'],
    'fail-connection-request': ['connection-request'],
    'submit-connection-request': ['connection-request'],
    'resolve-passkey': ['passkey-create', 'passkey-get'],
    'reject-passkey': ['passkey-create', 'passkey-get'],
}

const isDecisionKindAllowed = (
    // Undefined reaches here from a malformed message; the switch below
    // answers those with 'unknown kind', so let them through unconstrained.
    messageKind: Optional<string>,
    approvalKind: PendingApproval['kind'],
): boolean => {
    const allowed = messageKind ? DECISION_KINDS[messageKind] : undefined
    // Not a decision message (get-approval, reject-approval) — unconstrained.
    if (!allowed) return true
    return allowed.includes(approvalKind)
}

/** Settles an approval that nothing may answer any more; see `withdrawConnectionRequest`. */
export const APPROVAL_WITHDRAWN: unique symbol = Symbol('approval-withdrawn')

/**
 * The wallet refused the request without the user declining it (a failed
 * build, a revoked grant). `failure` is what the dApp's namespace maps to its
 * own wire code; absent, the dApp gets a generic internal error.
 */
export type ConnectionRequestFailed = {
    failed: { failure?: Exclude<DappRequestFailure, 'user-rejected'> }
}

/**
 * The surface signed a send for the host to broadcast and answer. The window
 * stays open; `reportOutcome` hands it the broadcast's result to show.
 */
export type ConnectionRequestSubmitted = {
    submitted: WireSignedTransaction[]
    reportOutcome: (outcome: WireSignedSendOutcome) => void
}

/** `null` is the user declining, or closing the surface. */
export type ConnectionRequestDecision =
    | { result: WireWalletOperationResult }
    | ConnectionRequestFailed
    | ConnectionRequestSubmitted
    | typeof APPROVAL_WITHDRAWN
    | null

// A user rejection travels only as `reject-approval`, so a failure claiming
// one is dropped to the generic failure rather than trusted.
export const toWalletFailure = (
    value: unknown,
): ConnectionRequestFailed['failed']['failure'] =>
    DAPP_REQUEST_FAILURES.find(
        (known): known is Exclude<DappRequestFailure, 'user-rejected'> =>
            known === value && known !== 'user-rejected',
    )

/** Callers surface this to the dApp as a declined request rather than opening a surface. */
export class ApprovalRejectedError extends AppError {
    constructor(message: string) {
        super(message, { category: ErrorCategory.CONNECTIONS })
        this.name = 'ApprovalRejectedError'
    }
}

type ConnectionProposalDecision = {
    approvedAddresses: string[]
    shownSiteWarning?: string
}

export class ApprovalWindowBridge implements PasskeyApprovalOpener {
    private readonly pending = new Map<
        string,
        {
            approval: PendingApproval
            settle: Settle
            windowId?: number
            surface?: 'popup' | 'window'
            // Set once the toolbar popup has fetched this approval via
            // get-current-approval — see the unclaimed sweep below.
            claimed?: boolean
            unclaimedTimer?: ReturnType<typeof setTimeout>
        }
    >()
    private readonly withdrawnPasskeys = new Set<PendingApproval>()
    private readonly windowToRequest = new Map<number, string>()
    // Ids we are about to close ourselves via finish() -> windows.remove().
    // The resulting onRemoved must be ignored, not mistaken for a user close.
    private readonly selfClosedWindowIds = new Set<number>()
    // The requestId awaiting tryOpenActionPopup(), so a second request racing in
    // routes to the window. Deliberately separate from `surface: 'popup'`, which
    // must only ever mean the popup genuinely opened: get-current-approval trusts it.
    private popupAttemptRequestId: Nullable<string> = null
    private keepAliveTimer: Nullable<ReturnType<typeof setInterval>> = null
    private keepAliveSince = 0
    // A submitted send is settled but still owes its window an outcome; an
    // idled worker would drop that reply while the host broadcasts.
    private submissionsAwaitingOutcome = 0

    constructor(private readonly chromeLike: typeof chrome = chrome) {}

    listen(): void {
        this.chromeLike.runtime.onMessage.addListener(this.handleMessage)
        this.chromeLike.runtime.onConnect.addListener(this.handlePopupPort)
        this.chromeLike.windows.onRemoved.addListener(this.handleWindowRemoved)
    }

    async openConnectionProposal(ctx: {
        requestId: string
        origin: string
        faviconUrl?: string
        proposalId: string
        connectionKind: ConnectionKind
        peer: ConnectionPeer
        requested: { networks: string[]; chains: ChainId[]; methods: string[] }
        expiresAt: number
        requesterOrigin?: string
    }): Promise<Nullable<ConnectionProposalDecision>> {
        const decision = this.awaitApproval<ConnectionProposalDecision>({
            ...ctx,
            kind: 'connection-proposal',
        })
        await this.openViaPopupOrWindow(ctx.requestId)
        return decision
    }

    async openConnectionRequest(ctx: {
        requestId: string
        origin: string
        faviconUrl?: string
        connectionId: string
        correlationId: string
        chainId: ChainId
        operation: WireWalletOperation
        authorizedAccounts: string[]
        peer: ConnectionPeer
        sourceType: SourceType
        verifiedOrigin?: string
    }): Promise<ConnectionRequestDecision> {
        const decision = this.awaitApproval<
            | { result: WireWalletOperationResult }
            | ConnectionRequestFailed
            | ConnectionRequestSubmitted
            | typeof APPROVAL_WITHDRAWN
        >({
            ...ctx,
            kind: 'connection-request',
        })
        await this.openViaPopupOrWindow(ctx.requestId)
        return decision
    }

    /**
     * The peer has already been answered — its own request expired — so the
     * surface settles with no decision and the caller posts nothing back. A
     * window closes; a toolbar popup stays up but can no longer settle, so a
     * late Approve surfaces as an undelivered decision instead of silently
     * signing something the dApp was told had timed out.
     */
    withdrawConnectionRequest(requestId: string): void {
        if (!this.pending.has(requestId)) return
        this.finish(requestId, APPROVAL_WITHDRAWN)
    }

    /**
     * Resolves when the user dismisses the notice (or closes the window), so
     * the host can hold at most one error surface open at a time.
     */
    async openConnectionError(ctx: {
        requestId: string
        origin: string
        faviconUrl?: string
        reason: ConnectionErrorReason
        peer?: ConnectionPeer
        activeNetwork?: NetworkId
    }): Promise<void> {
        const settled = this.awaitApproval<unknown>({
            ...ctx,
            kind: 'connection-error',
        })
        await this.openViaPopupOrWindow(ctx.requestId)
        await settled
    }

    async openPasskeyCreate(
        ctx: PasskeyCreateApprovalContext,
    ): Promise<PasskeyDecision> {
        const decision = this.awaitApproval<PasskeyDecision>({
            ...ctx,
            kind: 'passkey-create',
        })
        await this.openViaPopupOrWindow(ctx.requestId)
        return decision
    }

    async openPasskeyGet(
        ctx: PasskeyGetApprovalContext,
    ): Promise<PasskeyDecision> {
        const decision = this.awaitApproval<PasskeyDecision>({
            ...ctx,
            kind: 'passkey-get',
        })
        await this.openViaPopupOrWindow(ctx.requestId)
        return decision
    }

    // A toolbar popup stays up, so the approval page also checks that the
    // request is still pending before it mints or signs.
    withdrawPasskey(requestId: string): void {
        const approval = this.pending.get(requestId)?.approval
        if (!approval) return
        this.withdrawnPasskeys.add(approval)
        setTimeout(
            () => this.withdrawnPasskeys.delete(approval),
            WITHDRAWN_PASSKEY_HOLD_MS,
        )
        this.finish(requestId, null)
    }

    // `finish()` is only ever called for a requestId from the handleMessage case
    // (or window-close path) matching its kind, with the exact `T | null` the
    // caller declares, so the cast back is safe.
    private awaitApproval<T>(approval: PendingApproval): Promise<Nullable<T>> {
        // Overwriting a colliding requestId would strand the previous `settle`
        // forever; a peer retrying a correlation id reaches this.
        const existing = this.pending.get(approval.requestId)
        if (existing) {
            throw new ApprovalRejectedError(
                `An approval for '${approval.requestId}' is already pending`,
            )
        }
        this.assertCapacity(capacityKeyFor(approval))
        return new Promise<Nullable<T>>(resolve => {
            this.pending.set(approval.requestId, {
                approval,
                settle: resolve as Settle,
            })
            this.startKeepAlive()
        })
    }

    private startKeepAlive(): void {
        this.keepAliveSince = Date.now()
        if (this.keepAliveTimer !== null) return
        this.keepAliveTimer = setInterval(() => {
            if (
                this.isIdle() ||
                Date.now() - this.keepAliveSince > APPROVAL_KEEPALIVE_MAX_MS
            ) {
                this.stopKeepAlive()
                return
            }
            void this.chromeLike.runtime.getPlatformInfo().catch(() => {})
        }, APPROVAL_KEEPALIVE_INTERVAL_MS)
    }

    private isIdle(): boolean {
        return this.pending.size === 0 && this.submissionsAwaitingOutcome === 0
    }

    private stopKeepAlive(): void {
        if (this.keepAliveTimer === null) return
        clearInterval(this.keepAliveTimer)
        this.keepAliveTimer = null
    }

    // Every pending approval past the first becomes a real OS window and a
    // connection proposal needs no prior permission, so a page varying the
    // request id could otherwise bury the desktop in windows recoverable only
    // by force-quitting the browser.
    private assertCapacity(key: string): void {
        const breach = pendingCapacityBreach(
            [
                ...[...this.pending.values()].map(entry => entry.approval),
                ...this.withdrawnPasskeys,
            ].map(capacityKeyFor),
            key,
        )
        if (breach === 'total') {
            throw new ApprovalRejectedError(
                'Too many approval requests are already open',
            )
        }
        if (breach === 'peer') {
            throw new ApprovalRejectedError(
                `Too many approval requests are already open for ${key}`,
            )
        }
    }

    // Every kind prefers the toolbar popup. It gets no ?requestId and discovers the
    // approval via get-current-approval; the window fallback carries the id on its URL.
    private async openViaPopupOrWindow(requestId: string): Promise<void> {
        // get-current-approval has no requestId to disambiguate by, so at most one
        // popup-surface approval may be in flight; a second routes to the window.
        // Must also cover an attempt still awaiting tryOpenActionPopup (popupAttemptRequestId).
        const popupSlotTaken =
            [...this.pending.values()].some(e => e.surface === 'popup') ||
            this.popupAttemptRequestId !== null
        if (popupSlotTaken) {
            await this.openApprovalWindow(requestId)
            return
        }
        // Reserve the slot without marking `surface: 'popup'` yet: openPopup()
        // resolves only after the popup's first load and rejects if dismissed
        // before, so until then only the popup itself may take the approval.
        this.popupAttemptRequestId = requestId
        let usedPopup = false
        try {
            usedPopup = await this.tryOpenActionPopup()
        } finally {
            // Released on every exit path; finish() also releases it for an
            // approval that settles while this attempt is still unsettled.
            this.popupAttemptRequestId = null
        }
        if (usedPopup) {
            const entry = this.pending.get(requestId)
            if (entry) {
                entry.surface = 'popup'
                // The toolbar popup emits no windows.onRemoved, so a dismissal
                // before the popup claims the approval would orphan the request and
                // burn the popup slot for the worker's life. Unclaimed settles as a rejection.
                if (!entry.claimed) {
                    entry.unclaimedTimer = setTimeout(() => {
                        if (this.pending.get(requestId) !== entry) return
                        if (entry.claimed) return
                        this.finish(requestId, null)
                    }, POPUP_CLAIM_TIMEOUT_MS)
                }
            }
            return
        }
        // A popup that took the approval while openPopup was settling is showing
        // it; its port closing settles it, so a window would be a second surface.
        if (this.pending.get(requestId)?.surface === 'popup') return
        // openPopup needs no user gesture (it resolved when called from the SW
        // with none); a rejection means dismissed before first load, or an older
        // Chrome without it.
        await this.openApprovalWindow(requestId)
    }

    // The windowId is registered synchronously after windows.create resolves,
    // before any onRemoved can fire, so a real user close always matches
    // windowToRequest. A pre-registration stash would be unsafe: Chrome reuses ids.
    private async openApprovalWindow(requestId: string): Promise<void> {
        const before = this.pending.get(requestId)
        // Settled while the popup attempt was still running.
        if (!before) return
        before.surface = 'window'
        const options: chrome.windows.CreateData = {
            url: this.chromeLike.runtime.getURL(
                `approval.html?requestId=${encodeURIComponent(requestId)}`,
            ),
            type: 'popup',
            width: APPROVAL_WINDOW_WIDTH,
            height: APPROVAL_WINDOW_HEIGHT,
            focused: true,
        }
        let win: Optional<chrome.windows.Window>
        try {
            const position = await this.approvalWindowPosition()
            if (this.pending.get(requestId) !== before) return
            win = await this.chromeLike.windows
                .create({ ...options, ...position })
                // Chrome refuses a position mostly off-screen, which a moved or
                // resized anchor window produces; its own cascade always fits.
                .catch(() => this.chromeLike.windows.create(options))
        } catch (error) {
            // With no surface nothing can settle it, and a held entry counts
            // against assertCapacity until the worker dies.
            this.finish(requestId, null)
            throw error
        }
        if (typeof win?.id !== 'number') return
        const entry = this.pending.get(requestId)
        if (!entry) {
            // Settled while Chrome was opening the window.
            void this.chromeLike.windows.remove?.(win.id).catch(() => {})
            return
        }
        entry.windowId = win.id
        this.windowToRequest.set(win.id, requestId)
    }

    // Top-right of the focused browser window, next to the toolbar icon the
    // popup path anchors to (MetaMask places its window the same way). Empty
    // falls back to Chrome's default cascade.
    private async approvalWindowPosition(): Promise<{
        left?: number
        top?: number
    }> {
        try {
            const anchor = await this.chromeLike.windows.getLastFocused()
            const { left, top, width } = anchor
            if (
                anchor.state === 'minimized' ||
                left === undefined ||
                top === undefined ||
                width === undefined
            ) {
                return {}
            }
            return {
                left: left + Math.max(0, width - APPROVAL_WINDOW_WIDTH),
                top,
            }
        } catch {
            return {}
        }
    }

    // Absent on older Chrome and rejects if the popup is dismissed before first
    // load; both are expected and callers fall back to the window. The timeout
    // covers the third outcome, never settling (see POPUP_OPEN_TIMEOUT_MS).
    private async tryOpenActionPopup(): Promise<boolean> {
        // Cast away the (options?, callback) overloads: chrome.action.openPopup
        // is a plain namespace function (no `this` binding), so TS's .call()
        // overload resolution otherwise picks the wrong arity.
        const openPopup = this.chromeLike.action?.openPopup as Optional<
            () => Promise<void>
        >
        if (!openPopup) return false
        let timer: Optional<ReturnType<typeof setTimeout>>
        try {
            return await Promise.race([
                openPopup.call(this.chromeLike.action).then(() => true),
                new Promise<boolean>(resolve => {
                    timer = setTimeout(
                        () => resolve(false),
                        POPUP_OPEN_TIMEOUT_MS,
                    )
                }),
            ])
        } catch {
            return false
        } finally {
            // The loser of the race is abandoned, not cancelled: clear the timer
            // and let a late openPopup resolve into a promise nobody awaits.
            if (timer !== undefined) clearTimeout(timer)
        }
    }

    private handleMessage = (
        message: unknown,
        sender: Optional<chrome.runtime.MessageSender>,
        sendResponse: (r: unknown) => void,
    ): boolean => {
        const msg = message as {
            scope?: string
            kind?: string
            requestId?: string
            approvedAddresses?: string[]
            shownSiteWarning?: unknown
            credential?: SerializedCredential
            reason?: string
            result?: unknown
            failure?: unknown
            signedTransactions?: unknown
        }
        if (msg?.scope !== DAPP_APPROVAL_SCOPE) return false
        if (!isTrustedExtensionPageSender(sender, this.chromeLike)) {
            sendResponse({ ok: false, error: 'untrusted sender' })
            return true
        }
        if (msg.kind === 'get-current-approval') {
            this.adoptPopupAttempt(sender)
            // No requestId: the popup takes whichever popup-surface approval is
            // pending (at most one exists); entries routed to the window must be skipped.
            let current: Nullable<PendingApproval> = null
            for (const e of this.pending.values()) {
                if (e.surface !== 'popup') continue
                current = e.approval
                // The popup is alive and has taken ownership — stand down the
                // unclaimed sweep armed in openViaPopupOrWindow.
                e.claimed = true
                if (e.unclaimedTimer !== undefined) {
                    clearTimeout(e.unclaimedTimer)
                    e.unclaimedTimer = undefined
                }
            }
            sendResponse(current)
            return true
        }
        const entry = msg.requestId
            ? this.pending.get(msg.requestId)
            : undefined
        if (!entry) {
            sendResponse({ ok: false, error: 'unknown request' })
            return true
        }
        // A `resolve-approval` against a `connection-request` would settle it with
        // `{approvedAddresses: []}` and the host would post a SUCCESSFUL response
        // with no signature; `Settle`'s widening hides this from the compiler.
        if (!isDecisionKindAllowed(msg.kind, entry.approval.kind)) {
            sendResponse({
                ok: false,
                error: `'${msg.kind}' cannot settle a '${entry.approval.kind}' approval`,
            })
            return true
        }
        switch (msg.kind) {
            case 'get-approval': {
                sendResponse(entry.approval)
                return true
            }
            // Each successful decision keeps its surface: the page shows its
            // success state briefly, then closes itself.
            case 'resolve-approval': {
                const decision: ConnectionProposalDecision = {
                    approvedAddresses: msg.approvedAddresses ?? [],
                }
                if (typeof msg.shownSiteWarning === 'string') {
                    decision.shownSiteWarning = msg.shownSiteWarning
                }
                this.finish(msg.requestId!, decision, { keepSurface: true })
                sendResponse({ ok: true })
                return true
            }
            case 'resolve-connection-request': {
                if (!isWireWalletOperationResult(msg.result)) {
                    sendResponse({ ok: false, error: 'missing result' })
                    return true
                }
                this.finish(
                    msg.requestId!,
                    { result: msg.result },
                    { keepSurface: true },
                )
                sendResponse({ ok: true })
                return true
            }
            case 'fail-connection-request': {
                this.finish(msg.requestId!, {
                    failed: { failure: toWalletFailure(msg.failure) },
                } satisfies ConnectionRequestFailed)
                sendResponse({ ok: true })
                return true
            }
            case 'submit-connection-request': {
                if (!isWireSignedTransactions(msg.signedTransactions)) {
                    sendResponse({
                        ok: false,
                        error: 'malformed signed transactions',
                    })
                    return true
                }
                // Settled now, so nothing the surface does from here (a close,
                // a pagehide reject) can answer the dApp; the host owns the send.
                this.submissionsAwaitingOutcome++
                this.finish(
                    msg.requestId!,
                    {
                        submitted: msg.signedTransactions,
                        reportOutcome: outcome => {
                            this.submissionsAwaitingOutcome--
                            if (this.isIdle()) this.stopKeepAlive()
                            sendResponse({ ok: true, outcome })
                        },
                    } satisfies ConnectionRequestSubmitted,
                    { keepSurface: true },
                )
                return true
            }
            case 'reject-approval': {
                this.finish(msg.requestId!, null)
                sendResponse({ ok: true })
                return true
            }
            case 'resolve-passkey': {
                if (!msg.credential) {
                    sendResponse({ ok: false, error: 'missing credential' })
                    return true
                }
                this.finish(
                    msg.requestId!,
                    { credential: msg.credential },
                    { keepSurface: true },
                )
                sendResponse({ ok: true })
                return true
            }
            case 'reject-passkey': {
                this.finish(msg.requestId!, {
                    error: msg.reason ?? 'declined',
                })
                sendResponse({ ok: true })
                return true
            }
            default: {
                sendResponse({ ok: false, error: 'unknown kind' })
                return true
            }
        }
    }

    // Chrome settles openPopup() only once the popup's first load stops, and the
    // popup asks for its approval as soon as it mounts, which can be earlier. Told
    // there is none, it shows the wallet and the unclaimed sweep rejects the dApp.
    private adoptPopupAttempt(
        sender: Optional<chrome.runtime.MessageSender>,
    ): void {
        const requestId = this.popupAttemptRequestId
        if (requestId === null || !this.isToolbarPopupSender(sender)) return
        const entry = this.pending.get(requestId)
        if (entry && entry.surface === undefined) entry.surface = 'popup'
    }

    private isToolbarPopupSender(
        sender: Optional<chrome.runtime.MessageSender>,
    ): boolean {
        const page = sender?.url?.split(/[?#]/)[0]
        return page === this.chromeLike.runtime.getURL(TOOLBAR_POPUP_PAGE)
    }

    private handlePopupPort = (port: chrome.runtime.Port): void => {
        if (!port.name.startsWith(APPROVAL_POPUP_PORT_PREFIX)) return
        if (!isTrustedExtensionPageSender(port.sender, this.chromeLike)) return
        const requestId = port.name.slice(APPROVAL_POPUP_PORT_PREFIX.length)
        port.onDisconnect.addListener(() => {
            // A decision delivered before the popup closed has already
            // settled, and finish() is a no-op for it.
            if (this.pending.get(requestId)?.surface === 'popup') {
                this.finish(requestId, null)
            }
        })
    }

    private handleWindowRemoved = (windowId: number): void => {
        if (this.selfClosedWindowIds.delete(windowId)) {
            // We closed this window ourselves in finish(); not a user close.
            return
        }
        const requestId = this.windowToRequest.get(windowId)
        if (requestId) {
            this.finish(requestId, null) // closed = reject
        }
        // An unmatched id is a window we don't track (the popup's own, or one
        // Chrome reassigned); a genuine approval-window close always matches
        // because openApprovalWindow registers the id before any onRemoved can fire.
    }

    private finish(
        requestId: string,
        decision: unknown,
        { keepSurface = false }: { keepSurface?: boolean } = {},
    ): void {
        const entry = this.pending.get(requestId)
        if (!entry) return
        this.pending.delete(requestId)
        if (this.isIdle()) this.stopKeepAlive()
        // Settled by any route; the unclaimed timer has nothing left to guard.
        if (entry.unclaimedTimer !== undefined) {
            clearTimeout(entry.unclaimedTimer)
        }
        // An approval can settle while its own popup attempt is still unsettled;
        // release here too so the reservation can't outlive it.
        if (this.popupAttemptRequestId === requestId) {
            this.popupAttemptRequestId = null
        }
        if (entry.surface === 'window' && typeof entry.windowId === 'number') {
            this.windowToRequest.delete(entry.windowId)
            if (!keepSurface) {
                this.selfClosedWindowIds.add(entry.windowId)
                // Best-effort close on a reject or withdraw; ignore if already gone.
                void this.chromeLike.windows
                    .remove?.(entry.windowId)
                    .catch(() => {})
            }
        }
        entry.settle(decision)
    }
}
