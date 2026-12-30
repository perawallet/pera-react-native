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

import nacl from 'tweetnacl'
import type {
    DeriveOptions,
    Key,
    KeyData,
    KeyId,
    KeyStoreAPI,
} from '@algorandfoundation/keystore-core'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    InvalidKeyError,
    KeyManagementError,
    KeyNotFoundError,
    MissingEntropyError,
} from '../errors'
import { SeedScheme, SLIP10_ED25519_DERIVED_KEY_TYPE } from '../constants'
import { zeroBytes } from '../crypto/secure-memory'
import {
    SECP256K1_DERIVED_KEY_TYPE,
    SECP256K1_IMPORTED_KEY_TYPE,
    SECP256K1_KEY_ALGORITHM,
    decodeSecp256k1Signature,
    encodeSecp256k1Signature,
    isSecp256k1Key,
    isValidSecp256k1PrivateKey,
    type Secp256k1Signature,
} from '../models/keys'
import { entropyChildIdOf, seedSchemeOf } from '../utils'
import { checkAccess as defaultCheckAccess } from './access'
import { createKeyLookup } from './keyLookup'
import { parentIdOf } from './resolveSeed'
import type {
    KmsDerivationRequest,
    KmsDerivedKey,
    KmsImportRequest,
    KmsSigningScheme,
    Secp256k1ChildRef,
    Secp256k1DerivationRequest,
    Secp256k1ImportRequest,
} from './types'

const ED25519_SEED_LENGTH = 32
const SECP256K1_DIGEST_LENGTH = 32
const HARDENED_PATH = /^m(\/\d+')+$/

/** A kind of key derived from an HD wallet's BIP39 entropy. */
type EntropyChild = {
    type: string
    options: Pick<DeriveOptions, 'algorithm' | 'curve' | 'mode'>
}

const SECP256K1_CHILD: EntropyChild = {
    type: SECP256K1_DERIVED_KEY_TYPE,
    options: { algorithm: SECP256K1_KEY_ALGORITHM, curve: 'secp256k1' },
}

const SLIP10_ED25519_CHILD: EntropyChild = {
    type: SLIP10_ED25519_DERIVED_KEY_TYPE,
    options: { algorithm: 'EdDSA', curve: 'ed25519', mode: 'slip10' },
}

export type KmsCoreDeps = {
    /** Read per call: the provider is registered at boot, after module evaluation. */
    keyStore: () => KeyStoreAPI
    keys: () => readonly Key[]
    checkAccess?: (key: Key, domain: string) => void
}

export type KmsCore = ReturnType<typeof createKmsCore>

const unsupportedScheme = ({
    curve,
    algorithm,
    derivation,
}: KmsSigningScheme): KeyManagementError =>
    new KeyManagementError(
        `Unsupported key scheme: ${curve ?? 'none'}/${algorithm}/${derivation ?? 'none'}`,
    )

const isKeyOf = (
    scheme: KmsSigningScheme,
    curve: string,
    algorithm: string,
): boolean => scheme.curve === curve && scheme.algorithm === algorithm

const assertHardenedPath = (path: string): void => {
    if (!HARDENED_PATH.test(path)) {
        throw new KeyManagementError(
            `A SLIP-10 ed25519 path has hardened segments only: ${path}`,
        )
    }
}

const assertId = (id: Optional<string>): void => {
    if (typeof id !== 'string' || id.length === 0) {
        throw new KeyManagementError('A key id is required')
    }
}

export const createKmsCore = (deps: KmsCoreDeps) => {
    const checkAccess = deps.checkAccess ?? defaultCheckAccess

    const lookup = createKeyLookup(deps)
    const { resolveSeedKey } = lookup

    /**
     * The only way to read a seed's BIP39 entropy, which is its recovery phrase
     * in raw form. Checks `domain` against the seed's ACL, throwing
     * `KeyAccessError` when it isn't granted, and zeroes the bytes once
     * `handler` settles, so `handler` must return a copy. `null` when the seed
     * or its entropy record is missing.
     */
    const withSeedEntropy = async <T>(
        seedKeyId: KeyId,
        domain: string,
        handler: (entropy: Uint8Array) => T | Promise<T>,
    ): Promise<Nullable<T>> => {
        const keys = deps.keys()
        const seed = keys.find(k => k.id === seedKeyId)
        if (!seed) return null
        checkAccess(seed, domain)
        const entropyId = entropyChildIdOf(seed.id, keys)
        if (!entropyId) return null
        const { secrets } = deps.keyStore()
        if (!secrets) {
            throw new KeyManagementError(
                'Keystore backend does not implement secrets',
            )
        }
        const entropy = await secrets.get(entropyId)
        if (!entropy) return null
        try {
            return await handler(entropy)
        } finally {
            zeroBytes(entropy)
        }
    }

    const deleteKey = async (keyId: KeyId): Promise<void> => {
        await deps.keyStore().remove(keyId)
    }

    /**
     * The raw private-key read. The access check lives here rather than at the
     * call sites, so no caller can skip it. The exported bytes are zeroed once
     * `handler` settles, so it must return a copy.
     */
    const withExportedKey = async <T>(
        keyId: KeyId,
        domain: string,
        handler: (keyData: KeyData) => T | Promise<T>,
    ): Promise<T> => {
        const key = deps.keys().find(k => k.id === keyId)
        if (!key) throw new KeyNotFoundError(keyId)
        checkAccess(key, domain)

        const keyData = await deps.keyStore().export(keyId)
        try {
            return await handler(keyData)
        } finally {
            // `keyData` is a detached copy the engine will not clean up.
            zeroBytes(keyData.privateKey)
            delete keyData.privateKey
        }
    }

    /**
     * Derives and persists a BIP32-Ed25519 child, returning only its keystore
     * id.
     */
    const deriveChild = async (
        seedKeyId: KeyId,
        request: KmsDerivationRequest,
        domain: string,
    ): Promise<KeyId> => {
        const { scheme } = request
        if (
            scheme.derivation !== 'bip32-ed25519' ||
            !isKeyOf(scheme, 'ed25519', 'eddsa')
        ) {
            throw unsupportedScheme(scheme)
        }
        assertId(request.id)
        const keyStore = deps.keyStore()
        if (!keyStore.deriveFromSeed) {
            throw new KeyManagementError(
                'Keystore backend does not implement deriveFromSeed',
            )
        }
        checkAccess(resolveSeedKey(seedKeyId), domain)
        return keyStore.deriveFromSeed(seedKeyId, request.path, {
            ...(request.params as Partial<DeriveOptions>),
            algorithm: 'EdDSA',
            id: request.id,
        })
    }

    const deriveFromSeed = async (
        seedKeyId: KeyId,
        request: KmsDerivationRequest,
        domain: string,
    ): Promise<KmsDerivedKey> => {
        const { scheme } = request
        if (scheme.derivation === 'bip32') {
            if (!isKeyOf(scheme, 'secp256k1', 'ecdsa')) {
                throw unsupportedScheme(scheme)
            }
            return deriveSecp256k1Child(seedKeyId, request, domain)
        }
        if (scheme.derivation === 'slip10') {
            if (!isKeyOf(scheme, 'ed25519', 'eddsa')) {
                throw unsupportedScheme(scheme)
            }
            assertHardenedPath(request.path)
            return deriveEntropyChild(
                seedKeyId,
                request,
                domain,
                SLIP10_ED25519_CHILD,
            )
        }
        // Refuses every derivation but BIP32-Ed25519.
        const keyPairId = await deriveChild(seedKeyId, request, domain)
        // Derived children are `extractable: false`, so `export` would throw;
        // the store snapshot keeps the public half.
        const derived = deps.keys().find(k => k.id === keyPairId)
        if (!derived?.publicKey) {
            throw new KeyManagementError(
                'Derived key does not have a public key',
            )
        }
        return { keyPairId, publicKey: new Uint8Array(derived.publicKey) }
    }

    /**
     * Imports a raw private key: the 32-byte seed for Ed25519, the scalar for
     * secp256k1. `bytes` is zeroed before this returns or throws, whatever the
     * outcome.
     */
    const importRawKey = async (
        bytes: Uint8Array,
        request: KmsImportRequest,
        domain: string,
    ): Promise<KmsDerivedKey> => {
        // The bytes are already the key, so the derivation plays no part.
        const { scheme } = request
        if (isKeyOf(scheme, 'secp256k1', 'ecdsa')) {
            return importSecp256k1Key(bytes, request, domain)
        }
        let pair: Optional<nacl.SignKeyPair>
        try {
            if (!isKeyOf(scheme, 'ed25519', 'eddsa')) {
                throw unsupportedScheme(scheme)
            }
            assertId(request.id)
            if (bytes.length !== ED25519_SEED_LENGTH) {
                throw new InvalidKeyError(request.id)
            }
            const { id, parentKeyId } = request
            // A parentless import is checked as the record it would become,
            // so `aclOf`'s fail-closed default applies.
            const governingKey: Key = parentKeyId
                ? resolveSeedKey(parentKeyId)
                : {
                      id,
                      type: 'ed25519',
                      algorithm: 'EdDSA',
                      extractable: false,
                      metadata: {},
                  }
            checkAccess(governingKey, domain)

            // Supplying `publicKey` makes the engine verify the pair.
            pair = nacl.sign.keyPair.fromSeed(bytes)
            const publicKey = new Uint8Array(pair.publicKey)
            const keyPairId = await deps.keyStore().import(
                {
                    id,
                    type: 'ed25519',
                    algorithm: 'EdDSA',
                    extractable: false,
                    keyUsages: ['sign', 'verify'],
                    privateKey: bytes,
                    publicKey,
                    metadata: parentKeyId ? { parentKeyId } : {},
                },
                'raw',
            )
            return { keyPairId, publicKey }
        } finally {
            zeroBytes(bytes, pair?.secretKey)
        }
    }

    /** Signs each payload as given: no prefix, no hashing. */
    const signEach = async (
        keyPairId: KeyId,
        payloads: Uint8Array[],
        domain: string,
    ): Promise<Uint8Array[]> => {
        checkAccess(resolveSeedKey(keyPairId), domain)
        const keyStore = deps.keyStore()
        return Promise.all(payloads.map(p => keyStore.sign(keyPairId, p)))
    }

    // Scheme-agnostic on purpose: Ed25519 and Falcon-1024 children are both
    // keystore-native, so the private material never reaches JS.
    const signTransactionsWithKey = async (
        childKeyId: string,
        domain: string,
        encodedTxs: Uint8Array[],
    ): Promise<Uint8Array[]> => signEach(childKeyId, encodedTxs, domain)

    const signDataWithKey = async (
        childKeyId: string,
        domain: string,
        data: Uint8Array[],
    ): Promise<Uint8Array[]> => signEach(childKeyId, data, domain)

    /**
     * For a secp256k1 key `payload` must be the 32-byte digest, and the result
     * is `r‖s‖recovery` (see `encodeSecp256k1Signature`).
     */
    const sign = async (
        keyPairId: KeyId,
        payload: Uint8Array,
        domain: string,
    ): Promise<Uint8Array> => {
        if (isSecp256k1Key(deps.keys().find(k => k.id === keyPairId))) {
            return encodeSecp256k1Signature(
                await signSecp256k1Digest(keyPairId, payload, domain),
            )
        }
        const [signature] = await signEach(keyPairId, [payload], domain)
        return signature
    }

    const publicKeyOf = (keyPairId: KeyId): Uint8Array => {
        const key = deps.keys().find(k => k.id === keyPairId)
        if (!key?.publicKey) {
            throw new KeyManagementError('Keystore entry has no public key')
        }
        return new Uint8Array(key.publicKey)
    }

    const findSecp256k1Key = (keyPairId: KeyId): Key => {
        const key = deps.keys().find(k => k.id === keyPairId)
        if (!key) throw new KeyNotFoundError(keyPairId)
        if (!isSecp256k1Key(key)) throw new InvalidKeyError(keyPairId)
        return key
    }

    // A parentless imported key has no seed: its own entry carries the ACL,
    // and `aclOf` applies the fail-closed default to it.
    const governingKeyOf = (key: Key): Key =>
        parentIdOf(key) ? resolveSeedKey(key.id) : key

    /**
     * Derives the child at `request.path` from an HD wallet's BIP39 entropy.
     * The keystore opens the entropy, seals the child and returns only its
     * public key; re-deriving the same id and path never reopens it.
     */
    const deriveEntropyChild = async (
        seedKeyId: KeyId,
        request: Pick<KmsDerivationRequest, 'path' | 'id'>,
        domain: string,
        child: EntropyChild,
    ): Promise<KmsDerivedKey> => {
        assertId(request.id)
        const seed = resolveSeedKey(seedKeyId)
        checkAccess(seed, domain)
        if (seedSchemeOf(seed) !== SeedScheme.Bip39) {
            throw new KeyManagementError(
                `${child.type} keys derive from an HD wallet only`,
            )
        }
        const existing = deps.keys().find(k => k.id === request.id)
        if (existing) {
            const sameChild =
                existing.type === child.type &&
                parentIdOf(existing) === seed.id &&
                existing.metadata?.path === request.path
            if (!sameChild) {
                throw new KeyManagementError(
                    `Key id ${request.id} already holds another entry`,
                )
            }
            return { keyPairId: request.id, publicKey: publicKeyOf(request.id) }
        }
        const entropyId = entropyChildIdOf(seed.id, deps.keys())
        if (!entropyId) throw new MissingEntropyError(seed.id)
        const keyStore = deps.keyStore()
        if (!keyStore.deriveFromSeed) {
            throw new KeyManagementError(
                'Keystore backend does not implement deriveFromSeed',
            )
        }
        // Read it first so an unreadable record fails as missing entropy, which
        // the app can repair, rather than as a generic engine error.
        if (keyStore.secrets) {
            try {
                await withSeedEntropy(seed.id, domain, () => undefined)
            } catch (error) {
                throw new MissingEntropyError(
                    seed.id,
                    error instanceof Error ? error : undefined,
                )
            }
        }
        const keyPairId = await keyStore.deriveFromSeed(
            entropyId,
            request.path,
            {
                ...child.options,
                id: request.id,
                // The engine would record the entropy secret as the parent; the
                // seed is what access, expiry and removal resolve through.
                metadata: { parentKeyId: seed.id },
            },
        )
        return { keyPairId, publicKey: publicKeyOf(keyPairId) }
    }

    /** The BIP-32 secp256k1 child of an HD wallet. */
    const deriveSecp256k1Child = async (
        seedKeyId: KeyId,
        request: Secp256k1DerivationRequest,
        domain: string,
    ): Promise<Secp256k1ChildRef> =>
        deriveEntropyChild(seedKeyId, request, domain, SECP256K1_CHILD)

    /**
     * Seals a raw 32-byte secp256k1 private key in the keystore. `privateKey`
     * is zeroed before this returns or throws, whatever the outcome.
     */
    const importSecp256k1Key = async (
        privateKey: Uint8Array,
        request: Secp256k1ImportRequest,
        domain: string,
    ): Promise<Secp256k1ChildRef> => {
        try {
            if (!isValidSecp256k1PrivateKey(privateKey)) {
                throw new InvalidKeyError(request.id)
            }
            assertId(request.id)
            const { id, parentKeyId } = request
            // A parentless import is checked as the record it would become.
            const governingKey: Key = parentKeyId
                ? resolveSeedKey(parentKeyId)
                : {
                      id,
                      type: SECP256K1_IMPORTED_KEY_TYPE,
                      algorithm: SECP256K1_KEY_ALGORITHM,
                      extractable: true,
                      metadata: {},
                  }
            checkAccess(governingKey, domain)
            const existing = deps.keys().find(k => k.id === id)
            if (existing) {
                // The id derives from the key bytes, so the same id under the
                // same parent is the same key: resolve to it so a re-import
                // reaches the caller's holder check instead of throwing.
                const sameKey =
                    existing.type === SECP256K1_IMPORTED_KEY_TYPE &&
                    parentIdOf(existing) === parentKeyId
                if (!sameKey) {
                    throw new KeyManagementError(
                        `Key id ${id} already holds another entry`,
                    )
                }
                return { keyPairId: id, publicKey: publicKeyOf(id) }
            }
            const keyPairId = await deps.keyStore().import(
                {
                    id,
                    type: SECP256K1_IMPORTED_KEY_TYPE,
                    algorithm: SECP256K1_KEY_ALGORITHM,
                    // Released only through `exportSecp256k1Key`.
                    extractable: true,
                    keyUsages: ['sign', 'verify'],
                    privateKey,
                    metadata: parentKeyId ? { parentKeyId } : {},
                },
                'raw',
            )
            return { keyPairId, publicKey: publicKeyOf(keyPairId) }
        } finally {
            zeroBytes(privateKey)
        }
    }

    /**
     * The raw private key of an imported secp256k1 entry; a derived child is
     * never exported. The caller zeroes the returned copy.
     */
    const exportSecp256k1Key = async (
        keyPairId: KeyId,
        domain: string,
    ): Promise<Uint8Array> => {
        const key = findSecp256k1Key(keyPairId)
        if (key.type !== SECP256K1_IMPORTED_KEY_TYPE) {
            throw new InvalidKeyError(keyPairId)
        }
        checkAccess(governingKeyOf(key), domain)
        const keyData = await deps.keyStore().export(keyPairId)
        try {
            if (!keyData.privateKey) {
                throw new KeyManagementError(
                    'Keystore entry has no private key',
                )
            }
            return new Uint8Array(keyData.privateKey)
        } finally {
            zeroBytes(keyData.privateKey)
        }
    }

    /** Signs a 32-byte digest as given: no prefix, no hashing. */
    const signSecp256k1Digest = async (
        keyPairId: KeyId,
        digest: Uint8Array,
        domain: string,
    ): Promise<Secp256k1Signature> => {
        if (digest.length !== SECP256K1_DIGEST_LENGTH) {
            throw new KeyManagementError(
                'A secp256k1 digest must be exactly 32 bytes',
            )
        }
        checkAccess(governingKeyOf(findSecp256k1Key(keyPairId)), domain)
        return decodeSecp256k1Signature(
            await deps.keyStore().sign(keyPairId, digest),
        )
    }

    return {
        ...lookup,
        deleteKey,
        withExportedKey,
        signTransactionsWithKey,
        signDataWithKey,
        withSeedEntropy,
        deriveChild,
        deriveFromSeed,
        importRawKey,
        signEach,
        sign,
        deriveSecp256k1Child,
        importSecp256k1Key,
        exportSecp256k1Key,
        signSecp256k1Digest,
    }
}
