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

import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import {
    InvalidScopeKeyError,
    parseScopeKey,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    createConcurrencyLimit,
    logger,
    runAccountCleanups,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    deleteAssets,
    deleteAssetPrices,
    isNativeAssetId,
} from '@perawallet/wallet-core-assets'
import {
    getHeldAssetIdsByAccount,
    deleteAllAssetHoldingsForAccount,
    deleteAllAddedTokensForAccount,
    deleteAccountChainState,
    getAllHeldAssetIdsForNetwork,
} from '../db'
import { useAccountChainStateStore } from '../store/accountChainState'
import { useAccountsStore } from '../store/store'
import { chainIdsOfAddress } from '../utils'

export type CleanupRemovedAccountDataParams = {
    db?: Database
    accountAddress: string
}

export type CleanupRemovedAccountDataResult = {
    /** Networks the removed account held assets on. */
    networksAffected: string[]
    /** Asset IDs pruned (no longer referenced by any account), keyed by network. */
    prunedAssetIdsByNetwork: Record<string, string[]>
}

// One at a time, whoever asks: a read that ends after its account was removed
// cleans up beside the removal's own pass, and both would disconnect the same
// sessions. Created on first use: specs mock the shared package without it.
let cleanupLimit: Optional<ReturnType<typeof createConcurrencyLimit>>

/**
 * Removes an account's holdings and chain-state rows, prunes any assets and prices
 * no remaining account holds, then runs any account-cleanup
 * handlers other packages registered (e.g. transaction-row pruning).
 * What belongs to a chain an account still holds the address on stays.
 * Idempotent — safe for an address with no data.
 */
export async function cleanupRemovedAccountData({
    db = getDatabase(),
    accountAddress,
}: CleanupRemovedAccountDataParams): Promise<CleanupRemovedAccountDataResult> {
    cleanupLimit ??= createConcurrencyLimit(1)
    return cleanupLimit(async () => {
        const heldChainIds = useAccountsStore
            .getState()
            .accounts.flatMap(account =>
                chainIdsOfAddress(account, accountAddress),
            )
        try {
            return await deleteAccountRows(db, accountAddress, heldChainIds)
        } finally {
            // In a `finally`: a handler may revoke the account's dApp sessions,
            // which a failed row delete must not skip.
            await runAccountCleanups({ db, accountAddress, heldChainIds })
        }
    })
}

async function deleteAccountRows(
    db: Database,
    accountAddress: string,
    heldChainIds: readonly ChainId[],
): Promise<CleanupRemovedAccountDataResult> {
    // Read holdings before deleting so we know which assets might be orphaned.
    const held = await getHeldAssetIdsByAccount({ db, accountAddress })

    const hadByNetwork = new Map<string, Set<string>>()
    for (const { assetId, network } of held) {
        const set = hadByNetwork.get(network) ?? new Set<string>()
        set.add(assetId)
        hadByNetwork.set(network, set)
    }

    await deleteAllAssetHoldingsForAccount({
        db,
        accountAddress,
        heldChainIds,
    })
    await deleteAllAddedTokensForAccount({
        db,
        accountAddress,
        heldChainIds,
    })
    await deleteAccountChainState({ db, accountAddress, heldChainIds })
    useAccountChainStateStore
        .getState()
        .removeAccountChainStates(accountAddress, heldChainIds)
    useAccountsStore.getState().forgetAuthorities(accountAddress, heldChainIds)

    const prunedAssetIdsByNetwork: Record<string, string[]> = {}

    for (const [network, hadIds] of hadByNetwork) {
        let scope
        try {
            scope = parseScopeKey(network)
        } catch (error) {
            // The account's rows are already gone, so an unreadable network
            // must not stop the other networks' pruning or the registered cleanups.
            if (!(error instanceof InvalidScopeKeyError)) throw error
            logger.warn('Skipping orphan pruning for an unknown network', {
                network,
            })
            continue
        }
        const remaining = new Set(
            await getAllHeldAssetIdsForNetwork({ db, scope }),
        )
        // The native asset is a holding row like any other, so it looks
        // orphaned once the last account holding it is gone — but its metadata
        // is a local constant seeded per network at bootstrap and nothing
        // re-seeds it mid-session (the asset syncer skips it). Pruning it
        // leaves every later native-asset read without decimals, which
        // skeletons the asset row and strands Send on a spinner until the next
        // cold start.
        const orphans = [...hadIds].filter(
            id => !remaining.has(id) && !isNativeAssetId(scope.chainId, id),
        )
        if (orphans.length === 0) continue

        await deleteAssets({ db, assetIds: orphans, scope })
        await deleteAssetPrices({ db, assetIds: orphans, scope })
        prunedAssetIdsByNetwork[network] = orphans
    }

    const networksAffected = [...hadByNetwork.keys()]

    return { networksAffected, prunedAssetIdsByNetwork }
}
