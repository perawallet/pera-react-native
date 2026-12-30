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
import type { Optional } from '@perawallet/wallet-core-shared'
import { kmsCore } from '../core/kmsCore'
import type { GetPasskeyAnchorSeedIds } from '../core/removeKeyTree'
import { isSeedKey } from '../utils'
import { useKeystoreKeys } from './useKeystoreState'

type UseKMSOptions = {
    getPasskeyAnchorSeedIds: GetPasskeyAnchorSeedIds
}

// Without a resolver no surviving seed may inherit the passkey main key.
const NO_ANCHOR_SEEDS: GetPasskeyAnchorSeedIds = () => new Set<string>()

const useKMSImpl = (options?: UseKMSOptions) => {
    const getPasskeyAnchorSeedIds =
        options?.getPasskeyAnchorSeedIds ?? NO_ANCHOR_SEEDS
    const keystoreKeys = useKeystoreKeys()

    const lookups = useMemo(() => {
        // All seed keys mapped by id. No private data is exposed here.
        const seeds = new Map<string, Key>()
        for (const k of keystoreKeys) {
            if (isSeedKey(k)) seeds.set(k.id, k)
        }
        return {
            keys: seeds,
            // Arrows so that consumers memoizing on them recompute when keys change.
            getKey: (keyId: string) => kmsCore.getKey(keyId),
            getKeyOrThrow: (keyId: string) => kmsCore.getKeyOrThrow(keyId),
            seedIdOf: (childKeyId: Optional<string>) =>
                kmsCore.seedIdOf(childKeyId),
        }
    }, [keystoreKeys])

    const removeKeyAndChildren = useCallback(
        (rootKeyId: string): Promise<void> =>
            kmsCore.removeKeyAndChildren(rootKeyId, getPasskeyAnchorSeedIds),
        [getPasskeyAnchorSeedIds],
    )

    return {
        ...lookups,
        removeKeyAndChildren,
        createAlgo25Key: kmsCore.createAlgo25Key,
        createHDWalletKey: kmsCore.createHDWalletKey,
        createQuantumKey: kmsCore.createQuantumKey,
        deleteKey: kmsCore.deleteKey,
        deriveSecp256k1Child: kmsCore.deriveSecp256k1Child,
        executeWithMnemonic: kmsCore.executeWithMnemonic,
        exportSecp256k1Key: kmsCore.exportSecp256k1Key,
        getPQSigningInfo: kmsCore.getPQSigningInfo,
        getQuantumPublicKey: kmsCore.getQuantumPublicKey,
        hasSeedWithEntropy: kmsCore.hasSeedWithEntropy,
        importSecp256k1Key: kmsCore.importSecp256k1Key,
        mintPasskeyMainKey: kmsCore.mintPasskeyMainKey,
        persistHDMasterKey: kmsCore.persistHDMasterKey,
        restoreHDEntropy: kmsCore.restoreHDEntropy,
        signDataWithKey: kmsCore.signDataWithKey,
        signSecp256k1Digest: kmsCore.signSecp256k1Digest,
        signTransactionsWithKey: kmsCore.signTransactionsWithKey,
        withExportedKey: kmsCore.withExportedKey,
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
