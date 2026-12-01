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
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import { toEvmNftAssetId } from '../blockchain/utils/caip19'
import type { EvmActionAsset } from './contract-action-types'
import type { EthereumTransactionView } from './transaction-view'

/** `assetId` is a token's contract address, or an NFT's app asset id. */
export type EvmBalanceAsset =
    | { kind: 'native' }
    | { kind: 'token'; assetId: string }
    | { kind: 'nft'; assetId: string }
    /**
     * A `transferFrom` value the calldata can't place: ERC-20 and ERC-721
     * share the selector, so it is an amount of `contract` or, when the
     * contract has no fungible record, the token id of `nftAssetId`.
     */
    | { kind: 'token-or-nft'; contract: string; nftAssetId: string }

export type EvmBalanceMove = {
    asset: EvmBalanceAsset
    /** Base units of `asset`; negative when it leaves the account. */
    amount: Decimal
}

export type EvmBatchBalanceChange = {
    /** Net of every call, one per asset; an asset whose moves cancel out is left out. */
    moves: EvmBalanceMove[]
    /**
     * False when a call can move assets its calldata doesn't fix: a call no
     * decoder reads (it may spend an allowance), any call with data while
     * decoding is off, or an action whose amounts are only limits. True still
     * trusts each moved token's contract to do what its calldata says.
     */
    isComplete: boolean
}

export type EvmBatchBalanceChangeOptions = {
    /** The chain's `contractDecoding` capability; off, no calldata is trusted. */
    isDecoding: boolean
}

type CallChange = { moves: EvmBalanceMove[]; isComplete: boolean }

const NATIVE: EvmBalanceAsset = { kind: 'native' }

const tokenOf = (contract: string): EvmBalanceAsset => ({
    kind: 'token',
    assetId: contract,
})

const actionAssetOf = (asset: EvmActionAsset): EvmBalanceAsset =>
    asset.kind === 'native' ? NATIVE : tokenOf(asset.contract)

// The call's `value` already counts what native coin it spends, so an
// action's native spend leg is never counted again.
const actionChangeOf = (
    view: EthereumTransactionView,
    action: NonNullable<EthereumTransactionView['action']>,
): CallChange => {
    switch (action.kind) {
        case 'swap': {
            const { input, output, fees } = action
            const moves: EvmBalanceMove[] = []
            if (input.asset.kind === 'token' && input.bound === 'exact') {
                moves.push({
                    asset: actionAssetOf(input.asset),
                    amount: input.amount.negated(),
                })
            }
            if (output.bound === 'exact') {
                moves.push({
                    asset: actionAssetOf(output.asset),
                    amount: output.amount,
                })
            }
            return {
                moves,
                // A native input bounded `at-most` is refunded in part.
                isComplete:
                    input.bound === 'exact' &&
                    output.bound === 'exact' &&
                    fees.length === 0,
            }
        }
        // Wrapped-native contracts are 1:1 with the native coin, and `view.to` is the contract.
        case 'wrap': {
            return {
                moves: view.to
                    ? [{ asset: tokenOf(view.to), amount: action.amount }]
                    : [],
                isComplete: !!view.to,
            }
        }
        case 'unwrap': {
            return {
                moves: view.to
                    ? [
                          {
                              asset: tokenOf(view.to),
                              amount: action.amount.negated(),
                          },
                          { asset: NATIVE, amount: action.amount },
                      ]
                    : [],
                isComplete: !!view.to,
            }
        }
        default: {
            return { moves: [], isComplete: false }
        }
    }
}

const standardCallChangeOf = (
    signer: string,
    call: NonNullable<EthereumTransactionView['call']>,
): CallChange => {
    const isSigner = (address: string) => areEvmAddressesEqual(address, signer)
    const moved = (
        from: string,
        to: string,
        asset: EvmBalanceAsset,
        amount: Decimal,
    ): EvmBalanceMove[] => {
        if (isSigner(from) === isSigner(to)) return []
        return [{ asset, amount: isSigner(from) ? amount.negated() : amount }]
    }
    switch (call.kind) {
        case 'transfer': {
            return {
                moves: moved(
                    call.from,
                    call.to,
                    tokenOf(call.contract),
                    call.value,
                ),
                isComplete: true,
            }
        }
        case 'transfer-from': {
            return {
                moves: moved(
                    call.from,
                    call.to,
                    {
                        kind: 'token-or-nft',
                        contract: call.contract,
                        nftAssetId: toEvmNftAssetId(
                            call.contract,
                            call.value.toFixed(),
                        ),
                    },
                    call.value,
                ),
                isComplete: true,
            }
        }
        case 'erc721-safe-transfer': {
            return {
                moves: moved(
                    call.from,
                    call.to,
                    {
                        kind: 'nft',
                        assetId: toEvmNftAssetId(call.contract, call.tokenId),
                    },
                    new Decimal(1),
                ),
                isComplete: true,
            }
        }
        case 'erc1155-transfer': {
            return {
                moves: call.items.flatMap(item =>
                    moved(
                        call.from,
                        call.to,
                        {
                            kind: 'nft',
                            assetId: toEvmNftAssetId(
                                call.contract,
                                item.tokenId,
                            ),
                        },
                        item.amount,
                    ),
                ),
                isComplete: true,
            }
        }
        // An approval grants; it moves nothing.
        default: {
            return { moves: [], isComplete: true }
        }
    }
}

// A call no decoder reads may spend an allowance, so only a bare value send is complete.
const calledChangeOf = (
    view: EthereumTransactionView,
    isDecoding: boolean,
): CallChange => {
    if (!isDecoding) return { moves: [], isComplete: view.data === '0x' }
    if (view.call) return standardCallChangeOf(view.from, view.call)
    if (view.action) return actionChangeOf(view, view.action)
    return { moves: [], isComplete: view.data === '0x' }
}

const callChangeOf = (
    view: EthereumTransactionView,
    isDecoding: boolean,
): CallChange => {
    const signer = view.from
    const isToSigner = (address: string) =>
        areEvmAddressesEqual(address, signer)
    const valueMoves: EvmBalanceMove[] =
        view.value.greaterThan(0) && !(view.to && isToSigner(view.to))
            ? [{ asset: NATIVE, amount: view.value.negated() }]
            : []
    if (view.token) {
        return {
            moves: isToSigner(view.token.to)
                ? []
                : [
                      {
                          asset: tokenOf(view.token.contract),
                          amount: view.token.amount.negated(),
                      },
                  ],
            isComplete: true,
        }
    }
    if (view.nft) {
        return {
            moves: isToSigner(view.nft.to)
                ? []
                : [
                      {
                          asset: { kind: 'nft', assetId: view.nft.assetId },
                          amount: view.nft.amount.negated(),
                      },
                  ],
            isComplete: true,
        }
    }
    if (view.kind === 'transfer') {
        return { moves: valueMoves, isComplete: true }
    }
    const called = calledChangeOf(view, isDecoding)
    return {
        moves: [...valueMoves, ...called.moves],
        isComplete: called.isComplete,
    }
}

const keyOf = (asset: EvmBalanceAsset): string => {
    switch (asset.kind) {
        case 'native': {
            return 'native'
        }
        case 'token-or-nft': {
            return `token-or-nft:${asset.nftAssetId}`
        }
        default: {
            return `${asset.kind}:${asset.assetId}`
        }
    }
}

/** One move per asset, in first-seen order; an asset whose moves cancel out is left out. */
export const netEvmBalanceMoves = <T extends EvmBalanceMove>(
    moves: readonly T[],
): T[] => {
    const net = new Map<string, T>()
    for (const move of moves) {
        const key = keyOf(move.asset)
        const held = net.get(key)
        net.set(key, {
            ...move,
            amount: held ? held.amount.plus(move.amount) : move.amount,
        })
    }
    return [...net.values()].filter(move => !move.amount.isZero())
}

/**
 * What a batch's calls move in and out of the signer's account as their
 * calldata reads, with no simulation: the backend simulates one transaction
 * at a time, and the later calls run against state the earlier ones create.
 */
export const ethereumBatchBalanceChangeOf = (
    views: readonly EthereumTransactionView[],
    { isDecoding }: EvmBatchBalanceChangeOptions,
): EvmBatchBalanceChange => {
    const changes = views.map(view => callChangeOf(view, isDecoding))
    return {
        moves: netEvmBalanceMoves(changes.flatMap(change => change.moves)),
        isComplete: changes.every(change => change.isComplete),
    }
}

const maxFeeOfView = (view: EthereumTransactionView): Optional<Decimal> => {
    if ('fee' in view) return view.fee.maxFee
    if ('isPreview' in view) return view.maxFee
    return undefined
}

/**
 * Wei: the most the batch's calls can cost in network fees together, or null
 * when a call's cost has no bound, such as a later call whose gas couldn't be
 * estimated before the calls ahead of it run.
 */
export const ethereumBatchMaxFeeOf = (
    views: readonly EthereumTransactionView[],
): Nullable<Decimal> => {
    let total = new Decimal(0)
    for (const view of views) {
        const maxFee = maxFeeOfView(view)
        if (!maxFee) return null
        total = total.plus(maxFee)
    }
    return total
}
