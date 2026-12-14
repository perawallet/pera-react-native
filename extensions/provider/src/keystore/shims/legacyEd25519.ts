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

import type { SubtleShim } from '@algorandfoundation/keystore-core'
import { canonicalMaterial } from '../migrations/canary13'
import { bytesOf, extendHost } from './hostSubtle'

// The engine's default sign branch falls back to `{ name: key.algorithm }`, and
// `EdDSA` is a JWK `alg` value, not a WebCrypto name, so the host throws
// `NotSupportedError`. A record whose repair couldn't open its material still
// carries it.
export const LEGACY_ED25519_ALGORITHM = 'EdDSA'

const ED25519 = { name: 'Ed25519' }

const algorithmNameOf = (algorithm: AlgorithmIdentifier): string =>
    typeof algorithm === 'string' ? algorithm : algorithm.name

/**
 * Serves the `EdDSA` name a canary.13 `ed25519` record makes the engine pass
 * to the host as `Ed25519`. Signing material is re-encoded to PKCS#8 for the
 * call only; every other algorithm name reaches the host untouched.
 */
export const withSubtleLegacyEd25519 = (host: SubtleCrypto): SubtleCrypto => {
    // Called as a method: a native Subtle throws when detached from its host.
    const hostImport = (...args: unknown[]): Promise<CryptoKey> =>
        (
            host as unknown as {
                importKey: (...a: unknown[]) => Promise<CryptoKey>
            }
        ).importKey(...args)

    const importKey = (async (
        ...args: Parameters<SubtleCrypto['importKey']>
    ) => {
        const [format, keyData, algorithm, extractable, keyUsages] = args
        if (algorithmNameOf(algorithm) !== LEGACY_ED25519_ALGORITHM) {
            return hostImport(...args)
        }
        if (
            (format !== 'raw' && format !== 'pkcs8') ||
            ![...keyUsages].includes('sign')
        ) {
            return hostImport(format, keyData, ED25519, extractable, keyUsages)
        }
        const pkcs8 = canonicalMaterial('ed25519', bytesOf(keyData))
        try {
            return await hostImport(
                'pkcs8',
                pkcs8,
                ED25519,
                extractable,
                keyUsages,
            )
        } finally {
            pkcs8.fill(0)
        }
    }) as SubtleCrypto['importKey']

    const sign: SubtleCrypto['sign'] = (algorithm, key, data) =>
        host.sign(
            algorithmNameOf(algorithm) === LEGACY_ED25519_ALGORITHM
                ? ED25519
                : algorithm,
            key,
            data,
        )

    return extendHost(host, { importKey, sign })
}

export const legacyEd25519Shim: SubtleShim = host =>
    withSubtleLegacyEd25519(host)
