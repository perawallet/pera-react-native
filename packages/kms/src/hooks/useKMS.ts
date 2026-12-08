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

import { useCallback, useMemo } from 'react'
import type { Key } from '@algorandfoundation/keystore-core'
import type { PQSchemeId } from '../crypto/pq/types'
import {
    generateOrderedUniqueId,
    logger,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    InvalidKeyError,
    KeyManagementError,
    KeyNotFoundError,
    MissingEntropyError,
    PassphraseMismatchError,
} from '../errors'
import { equalBytes, handOffSecret, zeroBytes } from '../crypto/secure-memory'
import { prepareHDMasterKey } from '../crypto/prepare-hd-master-key'
import {
    entropyChildIdOf,
    entropyChildMetadata,
    expiresAtOf,
    isSeedKey,
    seedSchemeOf,
} from '../utils'
import { SeedScheme } from '../constants'
import { FALCON_CHILD_KEY_TYPE } from '../models/keys'
import { useAlgo25 } from './useAlgo25'
export type { Algo25KeyResult } from './useAlgo25'
import { useQuantum } from './useQuantum'
export type { QuantumKeyResult } from './useQuantum'
import { useHDWallet } from './useHDWallet'
export type { HDWalletKeyResult } from './useHDWallet'
import { isPasskeyMainKey, usePasskeyMainKey } from './usePasskeyMainKey'
import {
    getKeystoreStore,
    hasKeyMaterial,
    isPasskeyCredentialType,
} from '@perawallet/wallet-extension-provider'
import { useKMSService } from './useKMSServices'
import { useKeystoreKeys } from './useKeystoreState'
import { entropyToIndices, isValidBip39Indices } from '../crypto/hdwallet-utils'
import { algo25SeedToIndices } from '../crypto/algo25-utils'
import { commitSecret, withSecret } from '../storage/secrets'
import { resolvePQSigningInfo } from '../crypto/pq/resolvePQSigningInfo'
import { createKmsCore } from '../core/createKmsCore'

export type ExecuteWithMnemonicHandler<T> = (
    indices: Uint16Array,
) => T | Promise<T>

type UseKMSOptions = {
    getPasskeyAnchorSeedIds: (keys: readonly Key[]) => ReadonlySet<string>
}

const useKMSImpl = (options?: UseKMSOptions) => {
    const getPasskeyAnchorSeedIds = options?.getPasskeyAnchorSeedIds
    const keystoreKeys = useKeystoreKeys()
    const { createAlgo25Key } = useAlgo25()
    const { createQuantumKey } = useQuantum()
    const { createHDWalletKey, persistHDMasterKey, mintPasskeyMainKey } =
        useHDWallet()
    const { deleteKey, keyStore, withExportedKey, checkAccess } =
        useKMSService()
    const { ensurePasskeyMainKey } = usePasskeyMainKey()

    // All seed keys mapped by id for quick lookup. No private data is exposed here
    const seeds = useMemo(() => {
        const out = new Map<string, Key>()
        for (const k of keystoreKeys) {
            if (isSeedKey(k)) out.set(k.id, k)
        }
        return out
    }, [keystoreKeys])

    // A map of child key id to parent seed id, derived from the reactive keystore. No private data is exposed here.
    const childToParent = useMemo(() => {
        const m = new Map<string, string>()
        for (const k of keystoreKeys) {
            const parentKeyId = (k.metadata as Record<string, unknown>)
                ?.parentKeyId
            if (typeof parentKeyId === 'string') m.set(k.id, parentKeyId)
        }
        return m
    }, [keystoreKeys])

    /**
     * Resolves a child keystore id to its parent seed id
     */
    const seedIdOf = useCallback(
        (childId: Optional<string>): Optional<string> => {
            if (!childId) return undefined
            const cached = childToParent.get(childId)
            if (cached !== undefined) return cached
            const live = getKeystoreStore().state.keys.find(
                k => k.id === childId,
            )
            const parentKeyId = (
                live?.metadata as Optional<Record<string, unknown>>
            )?.parentKeyId
            return typeof parentKeyId === 'string' ? parentKeyId : undefined
        },
        [childToParent],
    )

    /**
     * Removes a top-level key (typically a seed) and every keystore entry
     * reachable from it through `metadata.parentKeyId`. Transitive, because the
     * passkey main key parents on the BIP39 entropy child and a surviving main
     * key gets adopted by the next wallet, whose passkeys would then derive
     * from a discarded mnemonic.
     *
     * The device has exactly one main key, so this can strip it from every
     * other wallet. Nothing else would re-mint it (`ensurePasskeyMainKey`'s only
     * other caller is wallet creation, and `repairs/0003` is ledgered one-shot),
     * so this does, below.
     *
     * Passkey credentials that carry their own sealed material are spared:
     * every credential the native provider stores, in `k/`+`m/` on Android
     * and at a bare id on iOS (where it never reaches `liveKeys` at all), keeps
     * signing after its wallet is gone. The extension's `hd-derived-p256`
     * records hold no private key of their own and re-derive from the main
     * key, so they go with it.
     */
    const removeKeyAndChildren = useCallback(
        async (rootKeyId: string): Promise<void> => {
            const liveKeys = getKeystoreStore().state.keys
            const doomed = new Set<string>([rootKeyId])
            // Re-sweep until nothing new is found: the store is in no
            // particular order, so a grandchild may precede its parent.
            let grew = true
            while (grew) {
                grew = false
                for (const k of liveKeys) {
                    if (doomed.has(k.id)) continue
                    if (isPasskeyCredentialType(k.type) && hasKeyMaterial(k.id))
                        continue
                    const parentKeyId = (k.metadata as Record<string, unknown>)
                        ?.parentKeyId
                    if (
                        typeof parentKeyId === 'string' &&
                        doomed.has(parentKeyId)
                    ) {
                        doomed.add(k.id)
                        grew = true
                    }
                }
            }

            for (const id of doomed) {
                if (id === rootKeyId) continue
                await keyStore.remove(id)
            }
            await keyStore.remove(rootKeyId)

            const survivors = liveKeys.filter(k => !doomed.has(k.id))
            const lostMainKey =
                liveKeys.some(k => doomed.has(k.id) && isPasskeyMainKey(k)) &&
                !survivors.some(isPasskeyMainKey)
            if (!lostMainKey) return

            // A surviving seed may belong to an old abandoned import.
            const anchors = getPasskeyAnchorSeedIds?.(survivors)
            const heir = survivors
                .filter(k => isSeedKey(k) && anchors?.has(k.id))
                .map(k => k.id)
                .sort()
                .find(id => entropyChildIdOf(id, survivors))
            if (!heir) return

            try {
                await ensurePasskeyMainKey(heir)
            } catch (error) {
                // The deletion itself succeeded; surfacing a re-mint failure as
                // a failed wallet removal would be the bigger lie. Passkeys
                // then fall back to the deprecated XHD-root derivation.
                logger.error('passkey main key re-mint failed', { error })
            }
        },
        [keyStore, ensurePasskeyMainKey, getPasskeyAnchorSeedIds],
    )

    const getKey = useCallback(
        (keyId: string): Nullable<Key> => {
            const key = keystoreKeys.find(k => k.id === keyId) ?? null
            if (!key) return null
            // Expiry is stamped on the seed (the wallet-domain root). If
            // the caller is asking about a child, walk up before checking.
            const seedKey = isSeedKey(key)
                ? key
                : (keystoreKeys.find(k => k.id === seedIdOf(keyId)) ?? null)
            if (seedKey) {
                const expiresAt = expiresAtOf(seedKey)
                if (expiresAt && Date.now() > expiresAt.getTime()) {
                    void keyStore.remove(seedKey.id)
                    return null
                }
            }
            return key
        },
        [keystoreKeys, keyStore, seedIdOf],
    )

    const getKeyOrThrow = useCallback(
        (keyId: string): Key => {
            const key = getKey(keyId)
            if (!key) {
                throw new KeyNotFoundError(keyId)
            }
            return key
        },
        [getKey],
    )

    /**
     * Returns the Falcon public-key bytes committed on the quantum signing
     * child at `keyPairId` (the id `createQuantumKey` returns as
     * `signKeyId`, and what `account.keyPairId` is set to for quantum
     * accounts). Reads from the live reactive store rather than
     * `keyStore.export`: the child is minted `extractable: false`, so only the
     * public half the keystore records on the entry is readable at all.
     */
    const getQuantumPublicKey = (keyPairId: string): Uint8Array => {
        const child = getKeystoreStore().state.keys.find(
            k => k.id === keyPairId,
        )
        if (!child?.publicKey) {
            throw new KeyManagementError(
                `No quantum public key for keyPairId ${keyPairId}`,
            )
        }
        // Guard the algorithm at the point of use: a non-quantum keyPairId
        // (e.g. an Ed25519 child) also carries a `publicKey`, so without this
        // check we would silently hand back the wrong bytes for a caller that
        // resolved account.keyPairId to a non-Falcon child.
        if (child.type !== FALCON_CHILD_KEY_TYPE) {
            throw new KeyManagementError(
                `keyPairId ${keyPairId} is not a quantum key (type: ${child.type})`,
            )
        }
        return new Uint8Array(child.publicKey)
    }

    /**
     * The reactive-store binding for {@link resolvePQSigningInfo}, which
     * holds the scheme-decision rules and the reasoning behind them.
     */
    const getPQSigningInfo = (
        keyPairId: string,
    ): Nullable<{ schemeId: PQSchemeId; publicKey: Uint8Array }> => {
        // Resolved through the hook's own `resolveSeedKey` first, purely for
        // the side effects the pure resolver has no business owning: the
        // expiry sweep in `getKey`, and `KeyNotFoundError` for an id that
        // isn't in the reactive snapshot at all.
        resolveSeedKey(keyPairId)
        // One snapshot for both halves of the decision. The pre-extraction
        // code read the seed off the reactive list and the child off the live
        // store, so a key removed between the two reads could resolve against
        // a seed that no longer existed.
        return resolvePQSigningInfo(getKeystoreStore().state.keys, keyPairId)
    }

    const hasSeedWithEntropy = useCallback((seedKeyId: string): boolean => {
        const keys = getKeystoreStore().state.keys
        const seed = keys.find(k => k.id === seedKeyId)
        if (!seed || !isSeedKey(seed)) return false
        return entropyChildIdOf(seedKeyId, keys) !== undefined
    }, [])

    /**
     * Signs each item with the child key at `childKeyId`.
     *
     * Scheme-agnostic on purpose: Ed25519 and Falcon-1024 children are both
     * keystore-native, so the private material stays sealed and never
     * reaches JS on the signing path.
     */
    const signTransactionsWithKey = async (
        childKeyId: string,
        domain: string,
        encodedTxs: Uint8Array[],
    ): Promise<Uint8Array[]> => core.signEach(childKeyId, encodedTxs, domain)

    const signDataWithKey = async (
        childKeyId: string,
        domain: string,
        data: Uint8Array[],
    ): Promise<Uint8Array[]> => core.signEach(childKeyId, data, domain)

    const resolveSeedKey = useCallback(
        (childKeyId: string): Key => {
            const parentId = seedIdOf(childKeyId)
            if (!parentId) {
                // Caller might have passed a seed id directly — accept it
                // as a convenience for callers that haven't migrated yet.
                const direct = getKeyOrThrow(childKeyId)
                if (isSeedKey(direct)) return direct
                throw new InvalidKeyError(childKeyId)
            }
            return getKeyOrThrow(parentId)
        },
        [seedIdOf, getKeyOrThrow],
    )

    // The hook's own resolver keeps the reactive lookup and `getKey`'s expiry sweep.
    const core = createKmsCore({
        keyStore: () => keyStore,
        keys: () => getKeystoreStore().state.keys,
        checkAccess,
        resolveSeedKey,
    })

    /**
     * Runs `handler` with the mnemonic for the seed that minted `childKeyId`,
     * passed as a zeroable `Uint16Array` of BIP39 wordlist indices. The phrase
     * is rebuilt from keystore material (the BIP39 entropy secret-key, or the
     * algo25 seed) only for the duration of this call; the intermediate byte
     * buffers and the index buffer are all zeroed in `finally`.
     *
     * Indices (not `string[]`) are the currency here so the secret retained
     * across the handler's work — which may be async and PIN-gated — is a
     * buffer we can actually scrub, and holds opaque numbers rather than the
     * dictionary words a memory scanner could grep for. Handlers materialize
     * individual words via `mnemonicIndexToWord` only at the point of use.
     */
    const executeWithMnemonic = async <T>(
        childKeyId: string,
        domain: string,
        handler: ExecuteWithMnemonicHandler<T>,
    ): Promise<T> => {
        const seedKey = resolveSeedKey(childKeyId)
        checkAccess(seedKey, domain)
        const scheme = seedSchemeOf(seedKey)
        if (!scheme) throw new InvalidKeyError(seedKey.id)

        const runWithIndices = async (indices: Uint16Array): Promise<T> => {
            try {
                return await handler(indices)
            } finally {
                zeroBytes(indices)
            }
        }

        if (scheme === SeedScheme.Bip39) {
            // The HD entropy lives in its own `secret-key` child (located by
            // metadata, not a derived id), so the seed's XHD root is never
            // exported just to recover the phrase. entropy → indices directly:
            // the phrase is never a string on the heap.
            const entropyId = entropyChildIdOf(seedKey.id, keystoreKeys)
            let indices: Nullable<Uint16Array> = null
            try {
                indices = entropyId
                    ? await withSecret(entropyId, entropy =>
                          handOffSecret(entropyToIndices(entropy)),
                      )
                    : null
            } catch (error) {
                throw new MissingEntropyError(
                    seedKey.id,
                    error instanceof Error ? error : undefined,
                )
            }
            if (!indices) throw new MissingEntropyError(seedKey.id)
            return runWithIndices(indices)
        }

        // algo25 / quantum: the phrase derives from the seed's own
        // private-key bytes — both schemes share the 25-word format
        // (24 data words + 1 checksum over 32 bytes of entropy).
        return withExportedKey(seedKey.id, domain, async seedData => {
            if (!seedData.privateKey) {
                throw new KeyManagementError('Seed has no private key bytes')
            }
            const seedBytes = new Uint8Array(seedData.privateKey)
            let indices: Uint16Array
            try {
                indices = algo25SeedToIndices(seedBytes)
            } finally {
                zeroBytes(seedBytes)
            }
            return runWithIndices(handOffSecret(indices))
        })
    }

    /**
     * Re-saves a Universal Wallet's entropy from the phrase the user typed, for
     * a wallet whose record is missing or unreadable ({@link MissingEntropyError}).
     * The phrase is accepted only if it reproduces the stored XHD root byte for
     * byte. `mnemonicIndices` stay the caller's to zero.
     */
    const restoreHDEntropy = async (
        childKeyId: string,
        domain: string,
        mnemonicIndices: Uint16Array,
    ): Promise<void> => {
        const seedKey = resolveSeedKey(childKeyId)
        checkAccess(seedKey, domain)
        if (seedSchemeOf(seedKey) !== SeedScheme.Bip39) {
            throw new InvalidKeyError(seedKey.id)
        }
        // A mistyped phrase fails its checksum; to the user that is the same
        // as a phrase from another wallet.
        if (!isValidBip39Indices(mnemonicIndices)) {
            throw new PassphraseMismatchError(seedKey.id)
        }

        const { rootKey, entropy } = await prepareHDMasterKey({
            mnemonicIndices,
        })
        try {
            const isSameWallet = await withExportedKey(
                seedKey.id,
                domain,
                seedData => {
                    if (!seedData.privateKey) return false
                    const stored = new Uint8Array(seedData.privateKey)
                    try {
                        return equalBytes(stored, rootKey)
                    } finally {
                        zeroBytes(stored)
                    }
                },
            )
            if (!isSameWallet) throw new PassphraseMismatchError(seedKey.id)

            // Rewriting an unreadable record in place keeps the passkey main
            // key, which is parented on that id, attached to the wallet.
            const entropyId =
                entropyChildIdOf(seedKey.id, getKeystoreStore().state.keys) ??
                generateOrderedUniqueId()
            await commitSecret({
                id: entropyId,
                bytes: entropy,
                metadata: entropyChildMetadata(seedKey.id),
            })
            const isReadBack = await withSecret(entropyId, stored =>
                equalBytes(stored, entropy),
            )
            if (!isReadBack) {
                throw new MissingEntropyError(seedKey.id)
            }
        } finally {
            zeroBytes(rootKey, entropy)
        }

        await mintPasskeyMainKey(seedKey.id)
    }

    return {
        keys: seeds,
        seedIdOf,
        removeKeyAndChildren,
        deleteKey,
        getKey,
        getKeyOrThrow,
        hasSeedWithEntropy,
        createAlgo25Key,
        createQuantumKey,
        createHDWalletKey,
        persistHDMasterKey,
        mintPasskeyMainKey,
        getQuantumPublicKey,
        getPQSigningInfo,
        withExportedKey,
        signTransactionsWithKey,
        signDataWithKey,
        executeWithMnemonic,
        restoreHDEntropy,
        deriveSecp256k1Child: core.deriveSecp256k1Child,
        importSecp256k1Key: core.importSecp256k1Key,
        exportSecp256k1Key: core.exportSecp256k1Key,
        signSecp256k1Digest: core.signSecp256k1Digest,
    }
}

type KMS = ReturnType<typeof useKMSImpl>

// Removing a seed can strip the device's passkey main key, and only the anchor
// resolver can pick a safe heir to re-mint it on, so the destructive path is
// unreachable without one.
export const useKMS = useKMSImpl as {
    (options: UseKMSOptions): KMS
    (): Omit<KMS, 'removeKeyAndChildren'>
}
