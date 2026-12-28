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

import type { ChainFamily } from '@perawallet/wallet-core-chain-contract'
import { serializeError } from './serialize-error'

export interface LogContext {
    [key: string]: unknown
}

const SENSITIVE_KEY_FRAGMENTS = [
    'mnemonic',
    'passphrase',
    'seed',
    'privatekey',
    'private_key',
    'encryptionkey',
    'encryption_key',
    'secret',
    'password',
    'pin',
    'signature',
    'token',
    'authorization',
    'bearer',
    // PKCE code_verifier and friends.
    'verifier',
    'cvv',
    'cvc',
    'entropy',
    // Cloud backup's user-facing "Encryption Key" travels under this name.
    'salt',
] as const

// Whole-key (exact) matches only, for keys carrying raw transaction or signing
// payloads. Exact rather than substring is deliberate: a substring would also
// wipe the diagnostic siblings engineers rely on (`txnGroup`, `txns`,
// `txnBytes`). `walletTxn` is deliberately absent — it's a wrapper whose inner
// `txn` the recursive walk already redacts, preserving its signer siblings.
// Entries must be lowercase.
const SENSITIVE_EXACT_KEYS = [
    'txn',
    'stxn',
    'stxns',
    'signedtxn',
    'signedtxns',
    'rawtxn',
    'rawtxns',
    'unsignedtxn',
    'authenticatordata',
    // WC v1 pairing URIs carry the symmetric handshake key as `key=`;
    // exact so `keyregType`/`keyPairId` style params survive.
    'key',
    // Exact, not fragments: `pan` as a substring would wipe `panLast4`,
    // `isExpanded` and `participants`, and any `*shotP*` word contains `otp`.
    'pan',
    'otp',
    'otpcode',
    'otp_code',
] as const

export const REDACTED = '[REDACTED]'

export const isSensitiveKey = (key: string): boolean => {
    const lower = key.toLowerCase()
    return (
        SENSITIVE_KEY_FRAGMENTS.some(fragment => lower.includes(fragment)) ||
        SENSITIVE_EXACT_KEYS.some(exact => lower === exact)
    )
}

// Exact keys participate here too: each key is already anchored between a
// `^`/`?&#` boundary and `=`, so this is a whole-parameter match that never
// over-matches `txnGroup`/`txns`.
const SENSITIVE_QUERY_REGEX = new RegExp(
    `((?:^|[?&#])(?:${[
        ...SENSITIVE_KEY_FRAGMENTS,
        ...SENSITIVE_EXACT_KEYS,
    ].join('|')})=)([^&#]*)`,
    'gi',
)

// Some payloads reach the logger as raw JSON, which the URL-style query regex
// above wouldn't touch. Fragment keys match as a substring of the JSON key;
// exact keys match the whole key only, so `"txnGroup"`/`"txns"` survive.
const SENSITIVE_JSON_REGEX = new RegExp(
    `("(?:[^"]*(?:${SENSITIVE_KEY_FRAGMENTS.join(
        '|',
    )})[^"]*|${SENSITIVE_EXACT_KEYS.join('|')})"\\s*:\\s*)"[^"]*"`,
    'gi',
)

const WEB_URL_REGEX = /((?:https?|wss?):\/\/[^\s?#"<>]*)(\?[^\s"<>]*)?/gi
const STACK_POSITION_REGEX = /:\d+:\d+\)?$/

// A web URL's query holds user ids and typed search text under names no key
// list can keep up with, so the whole query goes. A trailing `:line:col` stays:
// a dev bundle's stack frames carry a query too. The query is optional in the
// regex because requiring it backtracks quadratically on a long run of `ws://`.
const dropWebUrlQueries = (input: string): string =>
    input.replace(
        WEB_URL_REGEX,
        (_url, base: string, query: string = '') =>
            base + (STACK_POSITION_REGEX.exec(query)?.[0] ?? ''),
    )

const ADDRESS_FORMATS: Readonly<
    Record<ChainFamily | 'solana' | 'bitcoin', RegExp>
> = {
    // Unanchored, so a longer base32 run holding an address is masked too.
    algorand: /[A-Z2-7]{58}/,
    // The end lookahead keeps 64-hex transaction hashes readable. Log topics
    // and ABI arguments pad an address with 24 zeros; 8 more make it a number.
    evm: /0x(?:0{24}(?!0{8}))?[0-9a-f]{40}(?![0-9a-f])/i,
    solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
    bitcoin:
        /^(?:[13mn2][1-9A-HJ-NP-Za-km-z]{25,34}|(?:bc|tb|bcrt)1[02-9ac-hj-np-z]{11,87}|(?:BC|TB|BCRT)1[02-9AC-HJ-NP-Z]{11,87})$/,
}

// A percent escape or a JSON `\n` is its own token, or it would hide the address
// after it. `%253A` counts only when it ends in a delimiter or line break, so
// `%25` before an address doesn't take the address's first characters.
const ESCAPED_TOKEN =
    /%(?:25)*(?:0[9ad]|2[0-9a-f]|3[a-f]|40|5[b-f]|7[b-e])|%[0-9a-f]{2}|\\[nrt]|[a-z0-9]+/gi

// The second reading, for a stray `%25` or backslash that only looks like the
// start of an escape.
const PLAIN_TOKEN = /%[0-9a-f]{2}|[a-z0-9]+/gi

// The Solana and Bitcoin formats are only letters and digits, which long
// camelCase names in our stacks fit too.
const CODE_NAME = /^[A-Z]?[a-z]+(?:[A-Z][a-z]+)*$/

// A hex digest, like the md5 in a web chunk's name, passes for base58 when it
// has no 0. The letter keeps the all-ones Solana address masked.
const HEX_DIGEST = /^(?=\d*[a-f])[0-9a-f]{26,44}$/i

// EVM call data holds addresses without their `0x`, at offsets we can't rely
// on, so a run longer than a 32-byte hash keeps only its function selector.
const EVM_CALL_DATA = /(0x[0-9a-f]{8})[0-9a-f]{57,}/i

const maskToken = (token: string): string =>
    Object.values(ADDRESS_FORMATS).some(format => format.test(token)) &&
    !CODE_NAME.test(token) &&
    !HEX_DIGEST.test(token)
        ? '<address>'
        : token.replace(EVM_CALL_DATA, '$1<data>')

/**
 * Replaces anything written like an address of a known format with `<address>`,
 * and cuts long `0x` data to its first 4 bytes.
 */
const maskAddresses = (text: string): string =>
    text.replace(ESCAPED_TOKEN, maskToken).replace(PLAIN_TOKEN, maskToken)

// Two addresses mask to the same key, which would drop one of the entries.
const maskedKey = (key: string, target: Record<string, unknown>): string => {
    const masked = maskAddresses(key)
    if (masked === key) return key
    let candidate = masked
    for (let n = 2; candidate in target; n++) candidate = `${masked} (${n})`
    return candidate
}

/**
 * Takes any text, not only a URL: drops web URL queries, redacts secrets and
 * masks addresses. Running it twice gives the same result.
 */
export const redactSensitiveUrl = (input: string): string => {
    let out = input
    if (out.includes('?')) {
        out = dropWebUrlQueries(out)
    }
    if (out.includes('=')) {
        out = out.replace(SENSITIVE_QUERY_REGEX, `$1${REDACTED}`)
    }
    if (out.includes('"')) {
        out = out.replace(SENSITIVE_JSON_REGEX, `$1"${REDACTED}"`)
    }
    // Last: WEB_URL_REGEX stops at `<`, so masking first would keep the query
    // that follows a masked path segment.
    return maskAddresses(out)
}

// `message` and `stack` are typed as strings but a native module can set either
// to anything; redactSensitiveUrl would throw on a non-string and cost the whole
// report.
export const redactMaybeString = <T>(value: T): T =>
    typeof value === 'string' ? (redactSensitiveUrl(value) as T) : value

// Defense against pathological inputs (circular references, deeply-nested
// objects). Logger contexts are normally small; anything beyond this depth is
// almost certainly a mistake (e.g. a React fiber leaked into context).
const MAX_REDACT_DEPTH = 8
const TRUNCATED = '[…]'

/**
 * Every string value also goes through `redactSensitiveUrl`, so a stray URL or
 * address under a non-sensitive key is still scrubbed, and object keys get
 * their addresses masked. An `Error` found while walking becomes its
 * `ownProperties` serialization, each field walked in turn; a top-level context
 * Error never reaches here (see `redactSensitiveContext`). Typed arrays become
 * a `[Ctor(length)]` placeholder rather than being enumerated byte by byte, and
 * cycles or depth past MAX_REDACT_DEPTH short-circuit.
 */
const redactSensitiveValue = (
    value: unknown,
    depth: number,
    seen: WeakSet<object>,
): unknown => {
    if (value === null || value === undefined) return value
    if (typeof value === 'string') return redactSensitiveUrl(value)
    if (typeof value !== 'object') return value
    // A typed array (Uint8Array, Buffer, ...) has one own enumerable key per
    // byte, so the generic object walk below would happily redact-and-emit
    // every byte of a key. Byte length is diagnostic; the bytes are secret.
    // `ArrayBuffer.isView`, not `instanceof Uint8Array`: a typed array from
    // another realm (e.g. jsdom in tests) fails `instanceof` the local
    // constructor and would silently fall through to the byte-enumerating path.
    if (ArrayBuffer.isView(value)) {
        const ctorName = value.constructor?.name ?? 'TypedArray'
        const size =
            'length' in value
                ? (value as unknown as { length: number }).length
                : (value as DataView).byteLength
        return `[${ctorName}(${size})]`
    }
    if (depth >= MAX_REDACT_DEPTH) return TRUNCATED
    if (seen.has(value)) return TRUNCATED
    seen.add(value)
    if (Array.isArray(value)) {
        return value.map(item => redactSensitiveValue(item, depth + 1, seen))
    }
    if (value instanceof Error) {
        return serializeError(value, {
            fields: 'ownProperties',
            redactField: (key, field) =>
                isSensitiveKey(key)
                    ? REDACTED
                    : redactSensitiveValue(field, depth + 1, seen),
        })
    }
    // ARC-0001 `algo_signData` / ARC-60 payloads carry the signed message in a
    // `data` field next to `authenticatorData`. `data` is far too common a key
    // to redact globally, so scrub it only inside an object that also carries
    // `authenticatorData` — the marker of a signing payload.
    const lowerKeys = new Set(Object.keys(value).map(key => key.toLowerCase()))
    const isSignDataPayload =
        lowerKeys.has('authenticatordata') && lowerKeys.has('data')
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
        const isScopedSignData = isSignDataPayload && k.toLowerCase() === 'data'
        out[maskedKey(k, out)] =
            isSensitiveKey(k) || isScopedSignData
                ? REDACTED
                : redactSensitiveValue(v, depth + 1, seen)
    }
    return out
}

/**
 * The `diagnostic` serialization of a top-level context Error. Each field
 * starts a fresh walk, so a deep cause or native stack gets the full depth
 * budget rather than inheriting the context's.
 */
export const redactContextError = (error: Error): Record<string, unknown> =>
    serializeError(error, {
        fields: 'diagnostic',
        redactField: (key, field) =>
            isSensitiveKey(key)
                ? REDACTED
                : redactSensitiveValue(field, 0, new WeakSet()),
    })

const redactedValueAt = (
    key: string,
    value: unknown,
    seen: WeakSet<object>,
): unknown => {
    if (isSensitiveKey(key)) return REDACTED
    // A top-level Error stays `instanceof Error` and untouched: the logger
    // serializes it with `redactContextError`, whose allowlist keeps the
    // stack and code a nested Error's serialization drops.
    if (value instanceof Error) return value
    return redactSensitiveValue(value, 0, seen)
}

/**
 * Applied automatically to every logger context, so callers needn't
 * pre-sanitize, though a hot path with very large objects may still want to.
 */
export const redactSensitiveContext = (context: LogContext): LogContext => {
    const seen = new WeakSet<object>()
    const out: LogContext = {}
    for (const [k, v] of Object.entries(context)) {
        out[maskedKey(k, out)] = redactedValueAt(k, v, seen)
    }
    return out
}
