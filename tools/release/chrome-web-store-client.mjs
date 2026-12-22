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

// The Chrome Web Store API v2 calls that upload-chrome-web-store.mjs and
// submit-chrome-web-store.mjs share, for the one item CI ships.
//
// Env:
//   CWS_SERVICE_ACCOUNT_BASE64  service-account JSON key, base64; its email must
//                               be added under Account in the Developer Dashboard
//   CWS_PUBLISHER_ID, CWS_ITEM_ID
//   CWS_API_BASE, CWS_TOKEN_URL, CWS_POLL_INTERVAL_MS, CWS_POLL_ATTEMPTS  test
//                               overrides only; the two URLs must be loopback

import { createSign } from 'node:crypto'
import { basename } from 'node:path'

const SCOPE = 'https://www.googleapis.com/auth/chromewebstore'

// Test overrides: anything but a loopback address is refused, so a stray CI
// variable cannot send the bearer token or the signed JWT elsewhere.
const loopbackOverride = name => {
    const value = process.env[name]
    if (!value) return undefined
    const refusal = `${name} may only point at a loopback address`
    let hostname
    try {
        hostname = new URL(value).hostname
    } catch {
        throw new Error(refusal)
    }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
        throw new Error(refusal)
    }
    return value
}

const readCredentials = () => {
    const {
        CWS_SERVICE_ACCOUNT_BASE64,
        CWS_PUBLISHER_ID: publisherId,
        CWS_ITEM_ID: itemId,
    } = process.env
    for (const [name, value] of Object.entries({
        CWS_SERVICE_ACCOUNT_BASE64,
        CWS_PUBLISHER_ID: publisherId,
        CWS_ITEM_ID: itemId,
    })) {
        if (!value) throw new Error(`${name} is not set`)
    }
    let key
    try {
        key = JSON.parse(
            Buffer.from(CWS_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8'),
        )
    } catch {
        throw new Error(
            'CWS_SERVICE_ACCOUNT_BASE64 is not a base64-encoded JSON key',
        )
    }
    if (!key.client_email || !key.private_key) {
        throw new Error(
            'the service-account key has no client_email or private_key',
        )
    }
    return { key, publisherId, itemId }
}

const base64Url = value =>
    Buffer.from(
        typeof value === 'string' ? value : JSON.stringify(value),
    ).toString('base64url')

const errorMessage = text => {
    try {
        return JSON.parse(text).error?.message ?? 'no detail'
    } catch {
        return 'no detail'
    }
}

// fetchStatus can answer before the async upload is on record, with NOT_FOUND
// or no state at all; both mean wait, as IN_PROGRESS does.
const isUploadPending = (state, polled) =>
    state === 'IN_PROGRESS' ||
    state === 'UPLOAD_IN_PROGRESS' ||
    (polled && (state === undefined || state === 'NOT_FOUND'))

/** Reads and checks the environment; makes no request until a method is called. */
export const openStoreItem = () => {
    const apiBase =
        loopbackOverride('CWS_API_BASE') ??
        'https://chromewebstore.googleapis.com'
    const tokenUrlOverride = loopbackOverride('CWS_TOKEN_URL')
    const pollIntervalMs = Number(process.env.CWS_POLL_INTERVAL_MS ?? 5000)
    const pollAttempts = Number(process.env.CWS_POLL_ATTEMPTS ?? 60)
    const { key, publisherId, itemId } = readCredentials()
    const itemPath = `publishers/${publisherId}/items/${itemId}`

    // Store and token errors can name the item or the account; neither reaches the log.
    const scrub = text =>
        [publisherId, itemId, key.client_email].reduce(
            (out, secret) => out.replaceAll(secret, '<redacted>'),
            String(text).replace(
                /publishers\/[^/\s"]+\/items\/[^/\s"]+/g,
                '<item>',
            ),
        )

    const fetchAccessToken = async () => {
        const tokenUrl =
            tokenUrlOverride ??
            key.token_uri ??
            'https://oauth2.googleapis.com/token'
        const now = Math.floor(Date.now() / 1000)
        const unsigned = `${base64Url({ alg: 'RS256', typ: 'JWT' })}.${base64Url(
            {
                iss: key.client_email,
                scope: SCOPE,
                aud: tokenUrl,
                iat: now,
                exp: now + 600,
            },
        )}`
        const signature = createSign('RSA-SHA256')
            .update(unsigned)
            .sign(key.private_key, 'base64url')
        const response = await fetch(tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                assertion: `${unsigned}.${signature}`,
            }),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || !body.access_token) {
            throw new Error(
                `token exchange failed (${response.status}): ${scrub(body.error_description ?? body.error ?? 'no detail')}`,
            )
        }
        return body.access_token
    }

    let token

    // Messages name the step and Google's error text, never the URL: it carries
    // the publisher and item ids, which are CI secrets.
    const call = async (step, method, url, body, headers = {}) => {
        token ??= await fetchAccessToken()
        const response = await fetch(url, {
            method,
            headers: { Authorization: `Bearer ${token}`, ...headers },
            body,
        })
        const text = await response.text()
        if (!response.ok) {
            throw new Error(
                `${step} failed (${response.status}): ${scrub(errorMessage(text))}`,
            )
        }
        try {
            return JSON.parse(text || '{}')
        } catch {
            throw new Error(`${step} did not return JSON`)
        }
    }

    // What the store says beside the state, without the item's resource name, id
    // and public key.
    const detail = body =>
        scrub(
            JSON.stringify(
                Object.fromEntries(
                    Object.entries(body ?? {}).filter(
                        ([field]) =>
                            !['name', 'itemId', 'publicKey'].includes(field),
                    ),
                ),
            ),
        )

    const fetchStatus = () =>
        call('status check', 'GET', `${apiBase}/v2/${itemPath}:fetchStatus`)

    /** Calls `check` with a fresh status until it returns a value, or gives up with undefined. */
    const pollStatus = async check => {
        for (let attempt = 0; attempt < pollAttempts; attempt++) {
            await new Promise(resolve => setTimeout(resolve, pollIntervalMs))
            const result = check(await fetchStatus())
            if (result !== undefined) return result
        }
        return undefined
    }

    /** Resolves once the store holds the package as its draft; crxVersion is unset after an async upload. */
    const uploadPackage = async (path, bytes) => {
        const upload = await call(
            'upload',
            'POST',
            `${apiBase}/upload/v2/${itemPath}:upload`,
            bytes,
            // Google documents these two headers for a CRX upload only.
            path.endsWith('.crx')
                ? {
                      'X-Goog-Upload-Protocol': 'raw',
                      'X-Goog-Upload-File-Name': basename(path),
                  }
                : {},
        )
        const settled = isUploadPending(upload.uploadState, false)
            ? await pollStatus(status =>
                  isUploadPending(status.lastAsyncUploadState, true)
                      ? undefined
                      : { state: status.lastAsyncUploadState, body: status },
              )
            : { state: upload.uploadState, body: upload }
        if (!settled) {
            throw new Error(
                `upload still processing after ${pollAttempts} checks; the store may yet finish it, so check the Developer Dashboard before uploading by hand`,
            )
        }
        if (settled.state !== 'SUCCEEDED') {
            throw new Error(
                `upload ended in state ${settled.state ?? 'unknown'}: ${detail(settled.body)}`,
            )
        }
        return { crxVersion: upload.crxVersion }
    }

    return {
        cancelSubmission: () =>
            call(
                'cancelling the submission',
                'POST',
                `${apiBase}/v2/${itemPath}:cancelSubmission`,
            ),
        fetchStatus,
        pollStatus,
        publish: request =>
            call(
                'publish',
                'POST',
                `${apiBase}/v2/${itemPath}:publish`,
                JSON.stringify(request),
                { 'Content-Type': 'application/json' },
            ),
        scrub,
        uploadPackage,
    }
}
