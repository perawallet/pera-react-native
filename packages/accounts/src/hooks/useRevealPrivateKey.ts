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

import { BACKUP_ACCESS_DOMAIN, useKMS } from '@perawallet/wallet-core-kms'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { signingKeyOn, standaloneSecretOf } from '../credentials/accessors'
import { PrivateKeyRevealUnsupportedError } from '../errors'
import { useAccountsStore } from '../store'

export type UseRevealPrivateKeyResult = {
    /**
     * Resolves `null` when `authenticate` resolves false. The caller zeroes the
     * returned bytes. Throws before `authenticate` runs for an account that
     * holds no revealable private key.
     */
    revealPrivateKey: (
        accountId: string,
        authenticate: () => Promise<boolean>,
    ) => Promise<Nullable<Uint8Array>>
}

export const useRevealPrivateKey = (): UseRevealPrivateKeyResult => {
    const keystore = useKMS()

    const revealPrivateKey = async (
        accountId: string,
        authenticate: () => Promise<boolean>,
    ) => {
        const account = useAccountsStore
            .getState()
            .accounts.find(a => a.id === accountId)
        const held = account
            ? (Object.keys(account.chains) as ChainId[]).flatMap(chainId => {
                  const keyPairId = signingKeyOn(account, chainId)
                  return keyPairId ? [{ chainId, keyPairId }] : []
              })
            : []
        // Every EVM chain of the account shares its one key. With more than
        // one, which key the user would be shown is ambiguous.
        const [keyPairId, ...otherKeys] = new Set(held.map(h => h.keyPairId))
        const adapter = held
            .filter(({ chainId }) => accountsChainAdapters.has(chainId))
            .map(({ chainId }) => accountsChainAdapters.get(chainId))
            .find(({ revealPrivateKey }) => revealPrivateKey)
        if (
            !account ||
            standaloneSecretOf(account) !== 'privateKey' ||
            !keyPairId ||
            otherKeys.length > 0 ||
            !adapter?.revealPrivateKey
        ) {
            throw new PrivateKeyRevealUnsupportedError(accountId)
        }
        if (!(await authenticate())) return null
        return adapter.revealPrivateKey(
            keystore,
            keyPairId,
            BACKUP_ACCESS_DOMAIN,
        )
    }

    return { revealPrivateKey }
}
