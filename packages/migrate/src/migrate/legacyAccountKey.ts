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

import {
    chainAccountOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    entropyChildIdOf,
    getSecretMetadata,
    hasSecret,
} from '@perawallet/wallet-core-kms'
import type { Optional } from '@perawallet/wallet-core-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'

/**
 * Whether the keystore holds everything the legacy store has for this account,
 * so the legacy copy can go. For an HD account that is the key, its seed and
 * the seed's entropy record: the recovery phrase and the keys of chains that
 * derive from the phrase come from the entropy alone, and the seed's root key
 * can't rebuild it.
 */
export const holdsLegacyAccountKey = (
    keyPairId: Optional<string>,
    isHdAccount: boolean,
): boolean => {
    if (!keyPairId || !hasSecret(keyPairId)) return false
    const parentKeyId = getSecretMetadata(keyPairId)?.parentKeyId
    if (typeof parentKeyId !== 'string') return !isHdAccount
    if (!hasSecret(parentKeyId)) return false
    return (
        !isHdAccount ||
        entropyChildIdOf(parentKeyId, getKeystoreStore().state.keys) !==
            undefined
    )
}

/** Whether the keystore holds the key of a migrated account, as `holdsLegacyAccountKey` checks it. */
export const walletAccountHoldsLegacyKey = (
    account: WalletAccount,
    chainId: ChainId,
): boolean =>
    account.custody.kind === 'local' &&
    holdsLegacyAccountKey(
        chainAccountOf(account, chainId)?.keyPairId,
        account.custody.seed === 'bip39',
    )
