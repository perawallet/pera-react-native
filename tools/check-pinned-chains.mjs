/*
 Copyright 2022-2025 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

/**
 * Verifies that every pinned API host serves a TLS chain containing at least
 * one certificate whose SPKI SHA-256 hash is in the app's pin set
 * (apps/mobile/plugins/tls-pins.js).
 *
 * Run before every release (and in CI): the pins ship in the native build with
 * no runtime off switch, so a failure here means a release would block real
 * users - most likely because Cloudflare moved to a CA outside the pinned set -
 * and the pin set must be updated and shipped first.
 *
 *   node tools/check-pinned-chains.mjs [host ...]
 */

import { createRequire } from 'node:module'
import { createHash, X509Certificate } from 'node:crypto'
import { connect } from 'node:tls'

const DEFAULT_HOSTS = [
    // Pera backend and EVM RPC proxy (api.perawallet.app)
    'mainnet.api.perawallet.app',
    'testnet.api.perawallet.app',
    'mainnet.staging.api.perawallet.app',
    'testnet.staging.api.perawallet.app',
    // Algorand node/indexer (chain.perawallet.app) — the Nodely-backed
    // hosts that CI-built apps are configured with (MAINNET/TESTNET_ALGOD_URL,
    // MAINNET/TESTNET_INDEXER_URL env vars).
    'node-mainnet.chain.perawallet.app',
    'node-testnet.chain.perawallet.app',
    'indexer-mainnet.chain.perawallet.app',
    'indexer-testnet.chain.perawallet.app',
]

const PINS_FILE = '../apps/mobile/plugins/tls-pins.js'

const loadPinnedHashes = () => {
    const { PINNED_ROOT_SPKI_HASHES } = createRequire(import.meta.url)(PINS_FILE)
    if (!PINNED_ROOT_SPKI_HASHES?.length) {
        throw new Error(`Could not load pin hashes from ${PINS_FILE}`)
    }
    return new Set(PINNED_ROOT_SPKI_HASHES)
}

/**
 * Base64 SHA-256 of the certificate's full SubjectPublicKeyInfo DER — the
 * exact input OkHttp/TrustKit hash for `sha256/...` pins. (`cert.pubkey` from
 * getPeerCertificate is only the raw key material and hashes differently.)
 */
const spkiSha256 = rawCertDer =>
    createHash('sha256')
        .update(
            new X509Certificate(rawCertDer).publicKey.export({
                type: 'spki',
                format: 'der',
            }),
        )
        .digest('base64')

/** Collects `{ subject, spki }` for each certificate in the served chain. */
const fetchChain = host =>
    new Promise((resolve, reject) => {
        const socket = connect(
            { host, port: 443, servername: host, timeout: 15_000 },
            () => {
                const chain = []
                let cert = socket.getPeerCertificate(true)
                const seen = new Set()
                while (cert && cert.fingerprint256 && !seen.has(cert.fingerprint256)) {
                    seen.add(cert.fingerprint256)
                    chain.push({
                        subject: cert.subject?.CN ?? '(unknown)',
                        spki: spkiSha256(cert.raw),
                    })
                    cert = cert.issuerCertificate
                }
                socket.end()
                resolve(chain)
            },
        )
        socket.on('error', reject)
        socket.on('timeout', () => {
            socket.destroy()
            reject(new Error('TLS connection timed out'))
        })
    })

const main = async () => {
    const hosts = process.argv.slice(2).length
        ? process.argv.slice(2)
        : DEFAULT_HOSTS
    const pins = loadPinnedHashes()
    console.log(`Loaded ${pins.size} pinned SPKI hashes from tls-pins.js\n`)

    let failed = false
    for (const host of hosts) {
        try {
            const chain = await fetchChain(host)
            const matched = chain.find(cert => pins.has(cert.spki))
            if (matched) {
                console.log(
                    `PASS ${host} — pinned key found: ${matched.subject} (${matched.spki})`,
                )
            } else {
                failed = true
                console.error(`FAIL ${host} — no pinned key in served chain:`)
                for (const cert of chain) {
                    console.error(`       ${cert.subject}: ${cert.spki}`)
                }
            }
        } catch (error) {
            failed = true
            console.error(`FAIL ${host} — ${error.message}`)
        }
    }

    if (failed) {
        console.error(
            '\nPin set and served chains have diverged. Update tls-pins.js and',
        )
        console.error(
            'ship a build with it before the next release goes out.',
        )
        process.exit(1)
    }
}

main().catch(error => {
    console.error(error)
    process.exit(1)
})
