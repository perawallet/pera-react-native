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
import { logger } from '@perawallet/wallet-core-shared'
import {
    chainAccountOf,
    eligibleChainsInFamily,
    withEnablement,
} from '../credentials'
import type { AccountChains } from '../models'
import {
    findAccountById,
    holdsAddressOn,
    withChainEntry,
} from '../store/accountListRules'
import { removeUnreferencedKeys } from './keyCleanup'
import { probeChainEntries } from './probeChainEntries'
import type { AccountUseCaseDeps } from './types'

export const discoverChains = async (
    deps: Pick<
        AccountUseCaseDeps,
        'store' | 'keys' | 'scopeOn' | 'activityCheckOf'
    >,
    accountId: string,
): Promise<ChainId[]> => {
    try {
        const account = findAccountById(deps.store().accounts, accountId)
        if (account.custody.kind === 'hardware') return []
        const candidates = eligibleChainsInFamily(account).filter(
            chainId => !chainAccountOf(account, chainId),
        )
        if (candidates.length === 0) return []
        const { active, unusedKeys } = await probeChainEntries(
            deps,
            account,
            candidates,
        )
        const { accounts } = deps.store()
        const current = accounts.find(a => a.id === accountId)
        const enabledAt = Date.now()
        const additions: AccountChains = {}
        for (const [chainId, entry] of active) {
            if (
                current &&
                !chainAccountOf(current, chainId) &&
                !holdsAddressOn(accounts, entry.address, chainId)
            ) {
                additions[chainId] = withEnablement(
                    entry,
                    'discovery',
                    enabledAt,
                )
            } else if (entry.keyPairId !== undefined) {
                unusedKeys.push(entry.keyPairId)
            }
        }
        const enabled = Object.keys(additions) as ChainId[]
        if (enabled.length > 0) {
            deps.store().setAccounts(
                withChainEntry(accounts, accountId, additions),
            )
        }
        await removeUnreferencedKeys(deps, deps.store().accounts, unusedKeys)
        return enabled
    } catch (error) {
        logger.warn('Chain discovery failed', { accountId, error })
        return []
    }
}
