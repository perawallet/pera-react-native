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

import { useCallback, useRef } from 'react'
import {
    chainIdOfAddress,
    hasRecoverySeed,
    signingKeyOn,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    useKMS,
    BACKUP_ACCESS_DOMAIN,
    type ExecuteWithMnemonicHandler,
} from '@perawallet/wallet-core-kms'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'

export type UseMnemonicForAddressResult = {
    /**
     * Runs `handler` with the mnemonic for `address` as a zeroable
     * `Uint16Array` of wordlist indices. The index buffer (and the raw bytes it
     * was built from) are zeroed inside the KMS session before this returns, so
     * the phrase never lives in React state — callers opt in to holding any
     * derived values (e.g. sliced word pairs) by storing them explicitly.
     */
    executeWithMnemonic: <T>(
        handler: ExecuteWithMnemonicHandler<T>,
    ) => Promise<T>
    /**
     * Re-saves the wallet's passphrase on this device from `mnemonicIndices`,
     * once kms has checked it belongs to this wallet. The indices stay the
     * caller's to zero.
     */
    restoreEntropy: (mnemonicIndices: Uint16Array) => Promise<void>
}

const DOMAIN = BACKUP_ACCESS_DOMAIN

export const useMnemonicForAddress = (
    address: Optional<string>,
    account: Nullable<WalletAccount>,
): UseMnemonicForAddressResult => {
    const kms = useKMS()
    const kmsRef = useRef(kms)
    kmsRef.current = kms
    const accountRef = useRef(account)
    accountRef.current = account
    const addressRef = useRef(address)
    addressRef.current = address

    const resolveKeyPairId = useCallback((): string => {
        const currentAddress = addressRef.current
        const currentAccount = accountRef.current

        if (!currentAddress) {
            throw new Error('Account not found')
        }
        const chainId = currentAccount
            ? chainIdOfAddress(currentAccount, currentAddress)
            : undefined
        if (!currentAccount || !chainId) {
            throw new Error('Account not found')
        }

        const keyPairId = signingKeyOn(currentAccount, chainId)
        if (!hasRecoverySeed(currentAccount) || !keyPairId) {
            throw new Error('Account type does not support backup')
        }
        return keyPairId
    }, [])

    const executeWithMnemonic = useCallback(
        async <T>(handler: ExecuteWithMnemonicHandler<T>): Promise<T> =>
            kmsRef.current.executeWithMnemonic(
                resolveKeyPairId(),
                DOMAIN,
                handler,
            ),
        [resolveKeyPairId],
    )

    const restoreEntropy = useCallback(
        async (mnemonicIndices: Uint16Array): Promise<void> =>
            kmsRef.current.restoreHDEntropy(
                resolveKeyPairId(),
                DOMAIN,
                mnemonicIndices,
            ),
        [resolveKeyPairId],
    )

    return { executeWithMnemonic, restoreEntropy }
}
