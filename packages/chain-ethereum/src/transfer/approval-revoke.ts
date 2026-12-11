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
    encodeFunctionData,
    erc20Abi,
    erc721Abi,
    getAddress,
    isAddress,
    type Address,
    type Hex,
} from 'viem'
import type {
    TokenApproval,
    TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import { InvalidSendParamsError } from '@perawallet/wallet-core-transactions'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import type { EvmChain } from '../chains/types'
import { PERMIT2_FUNCTIONS } from '../signing/contract-actions'
import { PERMIT2_ADDRESS } from '../signing/known-contracts'
import { standardCallSummary } from '../signing/standard-calls'

export type EvmApprovalRevoke = {
    /** The token's or collection's contract, or Permit2 for an allowance held there. */
    to: Address
    data: Hex
    summary: TransactionSummary
}

/**
 * The call that withdraws `approval`: `approve(spender, 0)` for an
 * allowance, `approve(token, spender, 0, 0)` on Permit2 for one held there,
 * `setApprovalForAll(operator, false)` for a collection. Zero is
 * the only value set, since tokens such as USDT reject moving one non-zero
 * allowance to another but accept zero.
 */
export const toEvmApprovalRevoke = (
    approval: TokenApproval,
    chain: EvmChain,
): EvmApprovalRevoke => {
    const contractId =
        approval.kind === 'allowance'
            ? approval.assetRef.assetId
            : approval.collection
    if (
        !isAddress(approval.spender) ||
        !isAddress(contractId) ||
        (approval.kind === 'allowance' &&
            (approval.assetRef.chainId !== chain.row.id ||
                (approval.via &&
                    !areEvmAddressesEqual(
                        approval.via.contract,
                        PERMIT2_ADDRESS,
                    ))))
    ) {
        throw new InvalidSendParamsError()
    }
    const spender = getAddress(approval.spender)
    const contract = getAddress(contractId)
    if (approval.kind === 'allowance') {
        // Review reads a Permit2 revoke back as this same zero `approve` (see
        // `contractCallView`), so both are titled and checked alike.
        const summary = standardCallSummary(
            { kind: 'approve', contract, spender, value: new Decimal(0) },
            chain,
        )
        if (approval.via) {
            return {
                to: PERMIT2_ADDRESS,
                data: encodeFunctionData({
                    abi: PERMIT2_FUNCTIONS,
                    functionName: 'approve',
                    args: [contract, spender, 0n, 0],
                }),
                summary,
            }
        }
        return {
            to: contract,
            data: encodeFunctionData({
                abi: erc20Abi,
                functionName: 'approve',
                args: [spender, 0n],
            }),
            summary,
        }
    }
    return {
        to: contract,
        data: encodeFunctionData({
            abi: erc721Abi,
            functionName: 'setApprovalForAll',
            args: [spender, false],
        }),
        summary: standardCallSummary(
            {
                kind: 'set-approval-for-all',
                contract,
                operator: spender,
                isApproved: false,
            },
            chain,
        ),
    }
}
