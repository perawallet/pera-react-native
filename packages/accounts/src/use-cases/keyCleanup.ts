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

import { logger } from '@perawallet/wallet-core-shared'
import { isKeyReferenced } from '../credentials'
import { isKeyClaimed } from '../key-claims'
import type { WalletAccount } from '../models'
import type { AccountUseCaseDeps } from './types'

/** Removes a KMS entry no account references; a failure is logged so the caller's own error is the one thrown. */
export const removeUnreferencedKey = async (
    deps: Pick<AccountUseCaseDeps, 'keys'>,
    accounts: readonly WalletAccount[],
    keyPairId: string,
): Promise<void> => {
    if (isKeyReferenced(accounts, keyPairId)) return
    try {
        await deps.keys.removeKey(keyPairId)
    } catch (error) {
        logger.warn('Could not remove an unreferenced imported key', { error })
    }
}

export const removeUnreferencedKeys = async (
    deps: Pick<AccountUseCaseDeps, 'keys'>,
    accounts: readonly WalletAccount[],
    keyPairIds: readonly string[],
): Promise<void> => {
    for (const keyPairId of new Set(keyPairIds)) {
        await removeUnreferencedKey(deps, accounts, keyPairId)
    }
}

/**
 * Removes each key no stored account references and no running flow claims:
 * every flow deriving a key for an account claims it, as it stores the account
 * only after deriving.
 */
export const removeUnclaimedKeys = (
    deps: Pick<AccountUseCaseDeps, 'store' | 'keys'>,
    keyPairIds: readonly string[],
): Promise<void> =>
    removeUnreferencedKeys(
        deps,
        deps.store().accounts,
        keyPairIds.filter(id => !isKeyClaimed(id)),
    )
