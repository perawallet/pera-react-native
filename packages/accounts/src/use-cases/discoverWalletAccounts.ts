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
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { logger } from '@perawallet/wallet-core-shared'
import {
    chainAccountOf,
    hdDiscoveryChains,
    hdHolderAt,
    hdIndexOf,
    seedOf,
} from '../credentials'
import { createWalletDiscoveryTracker } from '../discovery-progress'
import { DuplicateAccountError } from '../errors'
import { hdPathKey, type ProbedHdIndex } from '../hd-walk'
import { isKeyClaimedByOthers, trackWalk } from '../key-claims'
import type {
    AccountsState,
    ChainAccount,
    HdIndexLimit,
    WalletDiscoveryResult,
} from '../models'
import { withChainEntry } from '../store/accountListRules'
import { removeUnclaimedKeys, removeUnreferencedKey } from './keyCleanup'
import type { AccountUseCaseDeps } from './types'

export const discoverWalletAccounts = (
    deps: Pick<AccountUseCaseDeps, 'store' | 'keys' | 'walkWallet'>,
    walletId: string,
    options: NonNullable<
        Parameters<AccountsState['discoverWalletAccounts']>[1]
    > = {},
): Promise<WalletDiscoveryResult> =>
    trackWalk(async () => {
        let probed: ProbedHdIndex[] = []
        const eligible = hdDiscoveryChains()
        // A retry names chains from an earlier walk; one
        // switched off since is no longer walked.
        const chainIds = options.chainIds
            ? eligible.filter(chainId => options.chainIds?.includes(chainId))
            : eligible
        const tracker = createWalletDiscoveryTracker({
            chainIds,
            onProgress: options.onProgress,
            isHeld: ({ index, derived }) =>
                hdHolderAt(deps.store().accounts, walletId, index, derived) !==
                undefined,
        })
        let isWalkIncomplete = false
        let reachedLimits: HdIndexLimit[] = []
        // Only the probes read the root key; the adds derive
        // through the keystore, so it is zeroed before them.
        try {
            probed = await deps.walkWallet({
                walletId,
                chainIds,
                onUnusedKeys: keyPairIds =>
                    removeUnclaimedKeys(deps, keyPairIds),
                onProbeSettled: tracker.onProbeSettled,
                onBatchProbed: tracker.onBatchProbed,
                onFound: tracker.onFound,
                signal: options.signal,
                rootKey: options.rootKey,
                extendLimits: options.extendLimits,
                onLimitReached: limits => {
                    reachedLimits = limits
                },
                heldIndexes: deps
                    .store()
                    .accounts.flatMap(account =>
                        seedOf(account) === walletId
                            ? (hdIndexOf(account) ?? [])
                            : [],
                    ),
            })
        } catch (error) {
            isWalkIncomplete = true
            logger.warn('Wallet discovery failed', { error })
        } finally {
            zeroBytes(options.rootKey)
        }
        // Only a cancel that cut the walk short stops the
        // scan; one landing during the adds below finished it.
        const isCancelled = options.signal?.aborted === true
        const declined = new Set((options.declinedIndexes ?? []).map(hdPathKey))
        const changedIds = new Set<string>()
        const createdIds = new Set<string>()
        const walkClaims = {}
        for (const { index, derived, active } of probed) {
            const additions = declined.has(hdPathKey(index))
                ? []
                : (Object.entries(active) as [ChainId, ChainAccount][])
            for (const [chainId, entry] of additions) {
                const holder = hdHolderAt(
                    deps.store().accounts,
                    walletId,
                    index,
                    derived,
                )
                const own = holder && chainAccountOf(holder, chainId)
                if (holder && own) {
                    // Marks the activity, so a later choice of
                    // chains keeps this one.
                    if (own.enabledBy !== 'discovery') {
                        deps.store().setAccounts(
                            withChainEntry(deps.store().accounts, holder.id, {
                                [chainId]: {
                                    ...own,
                                    enabledBy: 'discovery',
                                },
                            }),
                        )
                    }
                    continue
                }
                try {
                    const account = holder
                        ? await deps
                              .store()
                              .enableChain(holder.id, chainId, 'discovery', {
                                  expectedAddress: entry.address,
                                  claimOwner: walkClaims,
                              })
                        : await deps
                              .store()
                              .addChainAccount(
                                  walletId,
                                  chainId,
                                  index,
                                  undefined,
                                  entry.address,
                                  'discovery',
                                  walkClaims,
                              )
                    changedIds.add(account.id)
                    if (!holder) createdIds.add(account.id)
                } catch (error) {
                    if (!(error instanceof DuplicateAccountError)) {
                        isWalkIncomplete = true
                        logger.warn('Could not add a discovered chain entry', {
                            chainId,
                            error,
                        })
                    }
                    // The failed add's own claim would keep the
                    // key forever; another flow's claim must not.
                    // An entry derived in memory has no id, but
                    // the add saved its key all the same.
                    const keyPairId = deps.keys.hdKeyPairId(
                        chainId,
                        walletId,
                        index,
                    )
                    if (!isKeyClaimedByOthers(keyPairId, walkClaims)) {
                        await removeUnreferencedKey(
                            deps,
                            deps.store().accounts,
                            keyPairId,
                        )
                    }
                }
            }
            await removeUnclaimedKeys(
                deps,
                Object.values(derived).flatMap(entry =>
                    entry?.keyPairId ? [entry.keyPairId] : [],
                ),
            )
        }
        const failedChainIds = tracker.failedChainIds(isCancelled)
        return {
            accounts: deps
                .store()
                .accounts.filter(account => changedIds.has(account.id)),
            coverage: tracker.coverage(failedChainIds, isWalkIncomplete),
            createdAccountIds: [...createdIds],
            failedChainIds,
            isCancelled,
            reachedLimits,
        }
    })
