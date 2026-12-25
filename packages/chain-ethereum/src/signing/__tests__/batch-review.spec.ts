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

import { describe, expect, it } from 'vitest'
import { Decimal } from 'decimal.js'
import { getAddress, type Address } from 'viem'
import { toEvmNftAssetId } from '../../blockchain/utils/caip19'
import {
    ethereumBatchBalanceChangeOf,
    ethereumBatchMaxFeeOf,
} from '../batch-review'
import type { EthereumTransactionView } from '../transaction-view'

const SIGNER = getAddress('0x1111111111111111111111111111111111111111')
const OTHER = getAddress('0x2222222222222222222222222222222222222222')
const TOKEN = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2')
const NFT = getAddress('0x3333333333333333333333333333333333333333')
const ROUTER = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45')

const DECODING = { isDecoding: true }

const priced = (maxFee: number) => ({
    nonce: 0,
    gas: 21_000n,
    fee: {
        maxFeePerGas: new Decimal(1),
        maxPriorityFeePerGas: new Decimal(1),
        maxFee: new Decimal(maxFee),
    },
})

const callTo = (
    to: Address,
    fields: Partial<EthereumTransactionView> = {},
): EthereumTransactionView =>
    ({
        kind: 'contract-call',
        from: SIGNER,
        to,
        value: new Decimal(0),
        data: '0xdeadbeef',
        isPreview: true,
        ...fields,
    }) as EthereumTransactionView

const transfer = callTo(TOKEN, {
    call: {
        kind: 'transfer',
        contract: TOKEN,
        from: SIGNER,
        to: OTHER,
        value: new Decimal(500),
    },
})

const approval = callTo(TOKEN, {
    call: {
        kind: 'approve',
        contract: TOKEN,
        spender: ROUTER,
        value: new Decimal(1000),
    },
})

describe('ethereumBatchBalanceChangeOf', () => {
    it('Given a token transfer and an approval, when read, then only the transfer leaves the account and the change is complete', () => {
        expect(
            ethereumBatchBalanceChangeOf([transfer, approval], DECODING),
        ).toEqual({
            moves: [
                {
                    asset: { kind: 'token', assetId: TOKEN },
                    amount: new Decimal(-500),
                },
            ],
            isComplete: true,
        })
    })

    it('Given two sends of the same token and a native value, when read, then each asset is netted once', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                transfer,
                transfer,
                {
                    kind: 'transfer',
                    from: SIGNER,
                    to: OTHER,
                    value: new Decimal(7),
                    data: '0x',
                    ...priced(1),
                },
            ],
            DECODING,
        )

        expect(change.moves).toEqual([
            {
                asset: { kind: 'token', assetId: TOKEN },
                amount: new Decimal(-1000),
            },
            { asset: { kind: 'native' }, amount: new Decimal(-7) },
        ])
        expect(change.isComplete).toBe(true)
    })

    it('Given a transferFrom that pays the signer, when read, then it arrives', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(TOKEN, {
                    call: {
                        kind: 'transfer-from',
                        contract: TOKEN,
                        from: OTHER,
                        to: SIGNER,
                        value: new Decimal(3),
                    },
                }),
            ],
            DECODING,
        )

        expect(change.moves).toEqual([
            {
                asset: {
                    kind: 'token-or-nft',
                    contract: TOKEN,
                    nftAssetId: toEvmNftAssetId(TOKEN, '3'),
                },
                amount: new Decimal(3),
            },
        ])
    })

    it('Given a transferFrom on an ERC-721 collection, when read, then its value stays a token-or-NFT move for the token record to place, not a fungible amount', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(NFT, {
                    call: {
                        kind: 'transfer-from',
                        contract: NFT,
                        from: SIGNER,
                        to: OTHER,
                        value: new Decimal(1234),
                    },
                }),
            ],
            DECODING,
        )

        expect(change.moves).toEqual([
            {
                asset: {
                    kind: 'token-or-nft',
                    contract: NFT,
                    nftAssetId: toEvmNftAssetId(NFT, '1234'),
                },
                amount: new Decimal(-1234),
            },
        ])
        expect(change.moves[0].asset.kind).not.toBe('token')
    })

    it('Given decoding is switched off, when a decoded transfer and an approval are read, then only the native value counts and the change is incomplete', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                transfer,
                approval,
                callTo(ROUTER, { value: new Decimal(2), data: '0x' }),
            ],
            { isDecoding: false },
        )

        expect(change).toEqual({
            moves: [{ asset: { kind: 'native' }, amount: new Decimal(-2) }],
            isComplete: false,
        })
    })

    it('Given an NFT sent away, when read, then the NFT leaves under its app asset id', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(NFT, {
                    call: {
                        kind: 'erc721-safe-transfer',
                        contract: NFT,
                        from: SIGNER,
                        to: OTHER,
                        tokenId: '42',
                    },
                }),
            ],
            DECODING,
        )

        expect(change.moves).toEqual([
            {
                asset: { kind: 'nft', assetId: toEvmNftAssetId(NFT, '42') },
                amount: new Decimal(-1),
            },
        ])
    })

    it('Given a call no decoder reads, when read, then its native value still counts but the change is incomplete', () => {
        const change = ethereumBatchBalanceChangeOf(
            [callTo(ROUTER, { value: new Decimal(10) })],
            DECODING,
        )

        expect(change).toEqual({
            moves: [{ asset: { kind: 'native' }, amount: new Decimal(-10) }],
            isComplete: false,
        })
    })

    it('Given an exact-in swap whose output is only a minimum, when read, then the input leaves and the change is incomplete', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(ROUTER, {
                    action: {
                        kind: 'swap',
                        input: {
                            asset: { kind: 'token', contract: TOKEN },
                            amount: new Decimal(100),
                            bound: 'exact',
                        },
                        output: {
                            asset: { kind: 'native' },
                            amount: new Decimal(1),
                            bound: 'at-least',
                        },
                        fees: [],
                    },
                }),
            ],
            DECODING,
        )

        expect(change).toEqual({
            moves: [
                {
                    asset: { kind: 'token', assetId: TOKEN },
                    amount: new Decimal(-100),
                },
            ],
            isComplete: false,
        })
    })

    it('Given an exact-out swap whose input is only a maximum, when read, then the output arrives and the change is incomplete', () => {
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(ROUTER, {
                    action: {
                        kind: 'swap',
                        input: {
                            asset: { kind: 'token', contract: TOKEN },
                            amount: new Decimal(100),
                            bound: 'at-most',
                        },
                        output: {
                            asset: { kind: 'token', contract: WETH },
                            amount: new Decimal(7),
                            bound: 'exact',
                        },
                        fees: [],
                    },
                }),
            ],
            DECODING,
        )

        expect(change).toEqual({
            moves: [
                {
                    asset: { kind: 'token', assetId: WETH },
                    amount: new Decimal(7),
                },
            ],
            isComplete: false,
        })
    })

    it('Given a wrap then a full unwrap, when read, then they cancel out', () => {
        const amount = new Decimal(5)
        const change = ethereumBatchBalanceChangeOf(
            [
                callTo(WETH, {
                    value: amount,
                    action: { kind: 'wrap', amount },
                }),
                callTo(WETH, { action: { kind: 'unwrap', amount } }),
            ],
            DECODING,
        )

        expect(change).toEqual({ moves: [], isComplete: true })
    })
})

describe('ethereumBatchMaxFeeOf', () => {
    it('Given a priced first call and a capped preview, when summed, then it is their total', () => {
        expect(
            ethereumBatchMaxFeeOf([
                callTo(TOKEN, { isPreview: false, ...priced(100) }),
                callTo(ROUTER, { maxFee: new Decimal(250) }),
            ]),
        ).toEqual(new Decimal(350))
    })

    it('Given a preview with no cap, when summed, then there is no bound', () => {
        expect(
            ethereumBatchMaxFeeOf([
                callTo(TOKEN, { isPreview: false, ...priced(100) }),
                callTo(ROUTER),
            ]),
        ).toBeNull()
    })
})
