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
import { describe, expect, it } from 'vitest'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import type { EvmBalanceMove } from '@perawallet/wallet-core-chain-ethereum'
import {
    fungibleIdsOf,
    nftIdsOf,
    resolveBatchMoves,
    type AssetRecords,
} from '../resolveBatchMoves'

const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const COLLECTION = '0x3333333333333333333333333333333333333333'
const NFT_1234 = `${COLLECTION}/1234`

const recordOf = (assetId: string, verificationTier = 'verified'): PeraAsset =>
    ({
        assetId,
        decimals: 0,
        peraMetadata: { verificationTier },
    }) as PeraAsset

const settled = (...records: PeraAsset[]): AssetRecords => ({
    records: new Map(records.map(record => [record.assetId, record])),
    isSettled: true,
})

const PENDING: AssetRecords = { records: new Map(), isSettled: false }

const transferFrom = (contract: string, value: number): EvmBalanceMove => ({
    asset: {
        kind: 'token-or-nft',
        contract,
        nftAssetId: `${contract}/${value}`,
    },
    amount: new Decimal(-value),
})

describe('resolveBatchMoves', () => {
    it('Given a transferFrom on a verified fungible token, when resolved, then it is that amount of the token', () => {
        const result = resolveBatchMoves(
            [transferFrom(TOKEN, 1234)],
            settled(recordOf(TOKEN)),
            settled(),
        )

        expect(result).toEqual({
            moves: [
                {
                    asset: { kind: 'token', assetId: TOKEN },
                    amount: new Decimal(-1234),
                },
            ],
            hasUntrustedAsset: false,
            isLoading: false,
        })
    })

    it('Given a transferFrom on an ERC-721 collection, when resolved, then it is one NFT leaving, not 1234 of a token', () => {
        const moves = [transferFrom(COLLECTION, 1234)]
        const fungible = settled()

        expect(nftIdsOf(moves, fungible)).toEqual([NFT_1234])
        expect(
            resolveBatchMoves(moves, fungible, settled(recordOf(NFT_1234))),
        ).toEqual({
            moves: [
                {
                    asset: { kind: 'nft', assetId: NFT_1234 },
                    amount: new Decimal(-1),
                },
            ],
            hasUntrustedAsset: false,
            isLoading: false,
        })
    })

    it('Given a transferFrom on an unverified ERC-721 collection, when resolved, then the NFT row stays but the change is untrusted', () => {
        const result = resolveBatchMoves(
            [transferFrom(COLLECTION, 1234)],
            settled(),
            settled(recordOf(NFT_1234, 'unverified')),
        )

        expect(result.moves).toEqual([
            {
                asset: { kind: 'nft', assetId: NFT_1234 },
                amount: new Decimal(-1),
            },
        ])
        expect(result.hasUntrustedAsset).toBe(true)
    })

    it.each([
        ['an unverified collection', settled(recordOf(NFT_1234, 'unverified'))],
        ['a suspicious collection', settled(recordOf(NFT_1234, 'suspicious'))],
        ['no record', settled()],
    ])(
        'Given a safeTransferFrom of an NFT from %s, when resolved, then the row stays but the change is untrusted',
        (_, nfts) => {
            const move: EvmBalanceMove = {
                asset: { kind: 'nft', assetId: NFT_1234 },
                amount: new Decimal(-1),
            }

            const result = resolveBatchMoves([move], settled(), nfts)

            expect(result.moves).toEqual([move])
            expect(result.hasUntrustedAsset).toBe(true)
        },
    )

    it('Given a safeTransferFrom of an NFT from a verified collection, when resolved, then the change is trusted', () => {
        const move: EvmBalanceMove = {
            asset: { kind: 'nft', assetId: NFT_1234 },
            amount: new Decimal(-1),
        }

        expect(
            resolveBatchMoves([move], settled(), settled(recordOf(NFT_1234)))
                .hasUntrustedAsset,
        ).toBe(false)
    })

    it('Given a transferFrom that matches neither record, when resolved, then it is dropped and the change is untrusted', () => {
        const result = resolveBatchMoves(
            [transferFrom(COLLECTION, 1234)],
            settled(),
            settled(),
        )

        expect(result).toEqual({
            moves: [],
            hasUntrustedAsset: true,
            isLoading: false,
        })
    })

    it('Given the fungible read has not settled, when a transferFrom is resolved, then it waits and asks for no NFT yet', () => {
        const moves = [transferFrom(COLLECTION, 1234)]

        expect(nftIdsOf(moves, PENDING)).toEqual([])
        expect(resolveBatchMoves(moves, PENDING, PENDING).isLoading).toBe(true)
    })

    it.each([
        ['no record', settled()],
        ['an unverified record', settled(recordOf(TOKEN, 'unverified'))],
    ])(
        'Given a token transfer whose token has %s, when resolved, then the row stays but the change is untrusted',
        (_, fungible) => {
            const move: EvmBalanceMove = {
                asset: { kind: 'token', assetId: TOKEN },
                amount: new Decimal(-1),
            }

            const result = resolveBatchMoves([move], fungible, settled())

            expect(result.moves).toEqual([move])
            expect(result.hasUntrustedAsset).toBe(true)
        },
    )

    it('Given token and transferFrom moves, when ids are listed, then the fungible read asks for every contract', () => {
        expect(
            fungibleIdsOf([
                {
                    asset: { kind: 'token', assetId: TOKEN },
                    amount: new Decimal(1),
                },
                transferFrom(COLLECTION, 1),
                { asset: { kind: 'native' }, amount: new Decimal(1) },
            ]),
        ).toEqual([TOKEN, COLLECTION])
    })
})
