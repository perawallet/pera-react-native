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

import { Decimal } from 'decimal.js'
import {
    PeraAssetVerificationTier,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type {
    EvmBalanceAsset,
    EvmBalanceMove,
} from '@perawallet/wallet-core-chain-ethereum'
import type { Optional } from '@perawallet/wallet-core-shared'

/** A move whose asset the records have placed. */
export type ResolvedBalanceMove = EvmBalanceMove & {
    asset: Exclude<EvmBalanceAsset, { kind: 'token-or-nft' }>
}

export type AssetRecords = {
    records: ReadonlyMap<string, PeraAsset>
    /** The read has settled, so an id missing from `records` has none. */
    isSettled: boolean
}

export type ResolvedBatchMoves = {
    moves: ResolvedBalanceMove[]
    /**
     * A moved token or NFT has no record or isn't verified (an NFT by its
     * collection), or a `transferFrom` matched neither record.
     */
    hasUntrustedAsset: boolean
    /** Still waiting on a record. */
    isLoading: boolean
}

/** Read first: a `transferFrom` contract is only checked as an NFT once it has no fungible record. */
export const fungibleIdsOf = (moves: readonly EvmBalanceMove[]): string[] =>
    moves.flatMap(({ asset }) => {
        if (asset.kind === 'token') return [asset.assetId]
        if (asset.kind === 'token-or-nft') return [asset.contract]
        return []
    })

export const nftIdsOf = (
    moves: readonly EvmBalanceMove[],
    fungible: AssetRecords,
): string[] =>
    moves.flatMap(({ asset }) => {
        if (asset.kind === 'nft') return [asset.assetId]
        if (
            asset.kind === 'token-or-nft' &&
            fungible.isSettled &&
            !fungible.records.has(asset.contract)
        ) {
            return [asset.nftAssetId]
        }
        return []
    })

// A transfer runs the contract's own code, which can spend allowances the user
// already granted; airdropped spam is exactly what the backend has records for.
const isVerified = (record: Optional<PeraAsset>): boolean =>
    record?.peraMetadata?.verificationTier ===
    PeraAssetVerificationTier.verified

/**
 * Places each move with the asset records, as `useEthereumStandardCall` does
 * for one call: a contract with a fungible record moves an amount, one without
 * moves the NFT the value names.
 */
export const resolveBatchMoves = (
    moves: readonly EvmBalanceMove[],
    fungible: AssetRecords,
    nfts: AssetRecords,
): ResolvedBatchMoves => {
    const resolved: ResolvedBalanceMove[] = []
    let hasUntrustedAsset = false
    let isLoading = false
    for (const move of moves) {
        const { asset } = move
        switch (asset.kind) {
            case 'native': {
                resolved.push({ asset, amount: move.amount })
                break
            }
            case 'token': {
                const record = fungible.records.get(asset.assetId)
                if (!fungible.isSettled) isLoading = true
                else if (!isVerified(record)) hasUntrustedAsset = true
                resolved.push({ asset, amount: move.amount })
                break
            }
            case 'nft': {
                if (!nfts.isSettled) isLoading = true
                else if (!isVerified(nfts.records.get(asset.assetId))) {
                    hasUntrustedAsset = true
                }
                resolved.push({ asset, amount: move.amount })
                break
            }
            case 'token-or-nft': {
                const token = fungible.records.get(asset.contract)
                if (token) {
                    if (!isVerified(token)) hasUntrustedAsset = true
                    resolved.push({
                        asset: { kind: 'token', assetId: asset.contract },
                        amount: move.amount,
                    })
                } else if (!fungible.isSettled || !nfts.isSettled) {
                    isLoading = true
                } else {
                    const nft = nfts.records.get(asset.nftAssetId)
                    if (!isVerified(nft)) hasUntrustedAsset = true
                    if (nft) {
                        resolved.push({
                            asset: { kind: 'nft', assetId: asset.nftAssetId },
                            amount: new Decimal(
                                move.amount.isNegative() ? -1 : 1,
                            ),
                        })
                    }
                }
                break
            }
        }
    }
    return { moves: resolved, hasUntrustedAsset, isLoading }
}
