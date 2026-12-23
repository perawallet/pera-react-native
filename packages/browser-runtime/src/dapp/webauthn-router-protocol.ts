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

// Wire types for the WebAuthn-interception relay (content script ⇄ service
// worker): a scoped `{ scope, request }` envelope answered via `sendResponse`.
// Pure (no chrome.*), so it's safe to import from webauthn-relay.ts (ISOLATED
// content script) via the narrow content-wire.ts alias, and from
// webauthn-main.ts's test suite without any chrome fake.
import type {
    SerializedCreateOptions,
    SerializedCredential,
    SerializedGetOptions,
} from '@perawallet/wallet-core-passkeys/webauthn'
import type { Optional } from '@perawallet/wallet-core-shared'

export const WEBAUTHN_RELAY_SCOPE = 'pera-webauthn-relay' as const

/**
 * Name prefix, followed by the ceremony id, of the port the relay holds open
 * while a ceremony is unanswered. Its drop is the one dependable signal that
 * the page was reloaded, left or closed.
 */
export const WEBAUTHN_CEREMONY_PORT_PREFIX = 'pera-webauthn-ceremony:'

/**
 * The wallet withdraws an unanswered approval after this long. Must stay below
 * webauthn-main.ts's RELAY_TIMEOUT_MS: once the page has moved on to the
 * browser's own prompt, nothing may still be approvable here.
 */
export const WEBAUTHN_APPROVAL_TTL_MS = 110_000

export type WebauthnCeremonyRequest =
    | { kind: 'create'; origin: string; options: SerializedCreateOptions }
    | { kind: 'get'; origin: string; options: SerializedGetOptions }

// `origin` above is carried for context/observability only — it is
// PAGE-DERIVED at the point webauthn-main.ts stamps it (location.origin) and
// is NEVER treated as authoritative downstream. The service worker (see
// passkey-router.ts) authenticates every ceremony off
// `chrome.runtime.MessageSender.origin` instead, and ignores this field for
// that purpose.
export type WebauthnRelayRequest =
    | WebauthnCeremonyRequest
    // The page stopped waiting for the ceremony with the same `ceremonyId`.
    | { kind: 'cancel' }

export type WebauthnRelayMessage = {
    scope: typeof WEBAUTHN_RELAY_SCOPE
    /** Unique within one page load only. */
    ceremonyId: string
    request: WebauthnRelayRequest
}

export const isWebauthnRelayMessage = (
    value: unknown,
): value is WebauthnRelayMessage => {
    if (typeof value !== 'object' || value === null) return false
    const v = value as Record<string, unknown>
    if (v.scope !== WEBAUTHN_RELAY_SCOPE) return false
    if (typeof v.ceremonyId !== 'string') return false
    const request = v.request as Optional<Record<string, unknown>>
    if (typeof request !== 'object' || request === null) return false
    return (
        request.kind === 'create' ||
        request.kind === 'get' ||
        request.kind === 'cancel'
    )
}

// The three terminal shapes webauthn-main.ts ever sees: a minted credential, a
// decline (a user decision, an unauthenticated sender, a bad RP ID, or a closed
// window — all fall through to native), or an authenticator-level `Error.name`.
//
// The `{ error }` case matters BECAUSE it must NOT fall through: an
// `InvalidStateError` means `excludeCredentials` already matched a real
// Pera-minted credential, so falling through would let the OS authenticator
// mint the duplicate the RP explicitly excluded.
export type WebauthnCeremonyResponse =
    | { credential: SerializedCredential }
    | { decline: true }
    | { error: string }
