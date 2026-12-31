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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { buildAccount, canImportRawKey, isKeyReferenced } from '../credentials'
import { DuplicateAccountError, RawKeyImportUnsupportedError } from '../errors'
import type { PrivateKeyImportOptions, WalletAccount } from '../models'
import { blockingHolder } from '../store/accountListRules'
import { removeUnreferencedKey, removeUnreferencedKeys } from './keyCleanup'
import { withDiscoveredChains } from './probeChainEntries'
import { assertExpectedAddress } from './resolveChainEntry'
import type { AccountUseCaseDeps } from './types'

export const importAccountFromPrivateKey = async (
    deps: Pick<
        AccountUseCaseDeps,
        'store' | 'keys' | 'scopeOn' | 'activityCheckOf'
    >,
    chainId: ChainId,
    privateKey: Uint8Array,
    name?: string,
    expectedAddress?: string,
    options: PrivateKeyImportOptions = {},
): Promise<WalletAccount> => {
    const { enabledBy, shouldDiscover = true, replacesWatch } = options
    try {
        const scheme = canImportRawKey(chainId)
            ? getChainDescriptor(chainId).signing.rawKeySchemes[0]
            : undefined
        if (!scheme) throw new RawKeyImportUnsupportedError(chainId)
        const { networkId } = deps.scopeOn(chainId)
        const { keyPairId, address } = await deps.keys.importRawKey(
            chainId,
            privateKey,
            { scheme, networkId },
        )
        try {
            assertExpectedAddress(chainId, address, expectedAddress)
            const { accounts } = deps.store()
            const holder = blockingHolder(
                accounts,
                { chainId, networkId },
                address,
                replacesWatch,
            )
            if (holder) throw new DuplicateAccountError(address, holder)
            const keyHolder = accounts.find(
                account =>
                    account.custody.kind === 'local' &&
                    account.custody.seed === null &&
                    isKeyReferenced([account], keyPairId),
            )
            if (keyHolder) {
                return await deps
                    .store()
                    .enableChain(keyHolder.id, chainId, enabledBy ?? 'user', {
                        replacesWatch,
                    })
            }
            const draft = buildAccount({
                name,
                custody: { kind: 'local', seed: null },
                chainId,
                chains: { [chainId]: { address, keyPairId } },
                enabledBy: enabledBy ?? 'created',
            })
            const { account, unusedKeys } = shouldDiscover
                ? await withDiscoveredChains(deps, draft, accounts, chainId)
                : { account: draft, unusedKeys: [] }
            const stored = replacesWatch
                ? deps.store().writeAccountOverWatch(account)
                : deps.store().addAccount(account)
            await removeUnreferencedKeys(
                deps,
                deps.store().accounts,
                unusedKeys,
            )
            return stored
        } catch (error) {
            await removeUnreferencedKey(deps, deps.store().accounts, keyPairId)
            throw error
        }
    } finally {
        zeroBytes(privateKey)
    }
}
