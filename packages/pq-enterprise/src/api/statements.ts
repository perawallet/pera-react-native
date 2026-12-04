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

import { sha256 } from '@noble/hashes/sha2.js'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'

const ACTION_TAG = 'fractal/action/v1'
const APPROVAL_TAG = 'fractal/approval/v1'

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

/** RFC 8785 for a flat object of strings: sorted keys, `JSON.stringify` escaping, no whitespace. */
export const jcs = (fields: Readonly<Record<string, string>>): string =>
    `{${Object.keys(fields)
        .sort()
        .map(key => `${JSON.stringify(key)}:${JSON.stringify(fields[key])}`)
        .join(',')}}`

export const bodySha256 = (body: string): Uint8Array => sha256(utf8(body))

/** The WebAuthn challenge that signs one request: SHA-256 of the tag followed by the JCS statement. */
export const actionChallenge = (input: {
    challenge: string
    method: string
    path: string
    body: string
    origin: string
}): Uint8Array =>
    sha256(
        utf8(
            ACTION_TAG +
                jcs({
                    challenge: input.challenge,
                    method: input.method,
                    path: input.path,
                    bodySha256: encodeToBase64(bodySha256(input.body)),
                    origin: input.origin,
                }),
        ),
    )

export const approvalChallenge = (statement: {
    approvalId: string
    subjectDigest: string
    value: string
    decidedAt: string
}): Uint8Array => sha256(utf8(APPROVAL_TAG + jcs(statement)))

/**
 * The custodian re-renders `decidedAt` with Go's RFC3339Nano, which drops
 * trailing zeros from the fraction; `toISOString` keeps them, and the signed
 * statement would then differ from the one the server rebuilds.
 */
export const decisionTimestamp = (date: Date): string =>
    date
        .toISOString()
        .replace(/(\.\d*?)0+Z$/, '$1Z')
        .replace(/\.Z$/, 'Z')
