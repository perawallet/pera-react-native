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
    InvalidScopeKeyError,
    parseScopeKey,
    toScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { logger, type Optional } from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { insertRecordedChainStates, type RecordedChainState } from '../db'
import type { RecordedAuthorities } from '../models'
import {
    useAccountChainStateStore,
    type AccountChainStateSlice,
} from './accountChainState'

/** `undefined` for a key that can't be read, or a chain with no adapter here. */
export const recordableScopeOf = (key: ChainScopeKey): Optional<ChainScope> => {
    try {
        const scope = parseScopeKey(key)
        return accountsChainAdapters.has(scope.chainId) ? scope : undefined
    } catch (error) {
        if (!(error instanceof InvalidScopeKeyError)) throw error
        return undefined
    }
}

export const recordedStatesOf = (
    authorities: RecordedAuthorities,
): RecordedChainState[] =>
    (Object.keys(authorities) as ChainScopeKey[]).flatMap(key => {
        const scope = recordableScopeOf(key)
        if (!scope) return []
        const adapter = accountsChainAdapters.get(scope.chainId)
        return Object.entries(authorities[key] ?? {}).map(
            ([accountAddress, authorityAddress]) => ({
                accountAddress,
                scope,
                chainData: adapter.toChainState({ authorityAddress }),
            }),
        )
    })

/** Fill-only, so a sync's fuller observation wins. */
export const fillRecordedStates = (
    states: readonly RecordedChainState[],
): void => {
    const slice: Record<string, AccountChainStateSlice[ChainScopeKey]> = {}
    for (const { accountAddress, scope, chainData } of states) {
        const key = toScopeKey(scope)
        slice[key] = { ...slice[key], [accountAddress]: chainData }
    }
    useAccountChainStateStore
        .getState()
        .fillAccountChainStates(slice as AccountChainStateSlice)
}

/**
 * Records authorities observed outside a sync (discovery, Ledger verify, the
 * legacy migration). The slice holds them as soon as this is called. Await it
 * before adding the accounts, so the rows are on disk first. Never rejects: a
 * failed write leaves them for this session only.
 */
export const recordAuthorities = async (
    authorities: RecordedAuthorities,
): Promise<void> => {
    try {
        const states = recordedStatesOf(authorities)
        fillRecordedStates(states)
        await insertRecordedChainStates({
            states,
            shouldReplaceRecorded: true,
        })
    } catch (error) {
        logger.warn('Recording an authority failed', { error })
    }
}

export const recordAuthority = (
    scope: ChainScope,
    address: string,
    authorityAddress: string,
): Promise<void> =>
    recordAuthorities({
        [toScopeKey(scope)]: { [address]: authorityAddress },
    })
