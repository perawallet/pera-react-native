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

import type { Address, PublicClient } from 'viem'
import type {
    ChainContext,
    ChainScope,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    DappRequestCodedError,
    type PreparedDappBatch,
} from '@perawallet/wallet-core-connections'
import {
    generateOrderedUniqueId,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { findTransactionBatch } from '@perawallet/wallet-core-signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { eip155ChainIdOf } from '../../blockchain/utils/caip19'
import { createEvmClient } from '../../blockchain/utils/createEvmClient'
import type { EvmChain } from '../../chains/types'
import { readDecodedCallSummary } from '../../history/decoded-call-summary'
import type { EthereumTransactionPayload } from '../../signing/adapter'
import {
    BATCH_FEE_CEILING_MULTIPLIER,
    BATCH_GAS_CEILING_MULTIPLIER,
    ethereumCallSummary,
} from '../../signing/review'
import {
    INTRINSIC_TRANSFER_GAS,
    padEvmGasLimit,
    readEvmGas,
    readEvmSurcharge,
} from '../../transfer/fees'
import {
    buildEthereumSendTransaction,
    REVERTED_ESTIMATE_GAS,
    type EthereumSendTransactionRequest,
} from '../sendTransaction'
import { EIP5792_ERROR_CODE } from './codes'
import type { EthereumCallBatchRequest } from './params'

/** What `start` reads back from a prepared batch. */
export type PreparedEthereumCallBatch = EthereumCallBatchRequest & {
    batchId: string
    /** Wei per gas; see {@link EthereumTransactionPayload.maxFeePerGasCeiling}. */
    maxFeePerGasCeiling: bigint
    /**
     * Gas units, by position in `calls`; see
     * {@link EthereumTransactionPayload.gasCeiling}. Unset for the first call,
     * which is signed on the review, as priced there, and never built again.
     */
    gasCeilings: Optional<bigint>[]
}

/**
 * What a later call may cost once reached, as far as the review can tell:
 * `surcharge` is wei, `gasCeiling` gas units.
 */
export type EthereumCallCeiling = {
    gasCeiling: bigint
    surcharge?: bigint
    /** The OP-stack surcharge couldn't be read: the cap still holds, the fee has no figure. */
    isSurchargeUnknown?: true
}

/**
 * A call shown on the batch's review before it can be priced: its nonce, gas
 * and fees depend on state the calls before it create, so it carries the
 * ceiling it will be signed under instead.
 */
export const previewEthereumCall = async (
    scope: ChainScope,
    chain: EvmChain,
    call: EthereumSendTransactionRequest,
    maxFeePerGasCeiling: bigint,
    ceiling?: EthereumCallCeiling,
): Promise<UnsignedTransaction> => {
    const payload: EthereumTransactionPayload = {
        from: call.from,
        transaction: {
            type: 'eip1559',
            chainId: eip155ChainIdOf(scope, chain),
            to: call.to,
            value: call.value,
            data: call.data,
        },
        isPreview: true,
        maxFeePerGasCeiling,
        ...(ceiling && { gasCeiling: ceiling.gasCeiling }),
        ...(ceiling?.surcharge && { surcharge: ceiling.surcharge }),
        ...(ceiling?.isSurchargeUnknown && { isSurchargeUnknown: true }),
    }
    return {
        scope,
        payload,
        summary: ethereumCallSummary(call, chain),
        historySummary: await readDecodedCallSummary(
            call,
            chain,
            scope,
            getProvider().chains.capabilities(chain.row.id).contractDecoding,
        ),
        chainData: { family: 'evm' },
    }
}

/**
 * Each call's gas limit, by position, with the batch run in order on the node
 * so a later call sees the state the earlier ones leave (a swap, its
 * approval). Unset from the first call that fails, since those after it ran
 * against state the real batch never reaches, and for every call when the node
 * can't simulate.
 */
const simulateGasLimits = async (
    client: PublicClient,
    from: Address,
    calls: readonly EthereumSendTransactionRequest[],
): Promise<Optional<bigint>[]> => {
    try {
        // Without validation the node runs at a zero base fee: gas that a chain
        // prices from it (see `isL1FeeInGas`) comes out as nothing.
        const [block] = await client.simulateBlocks({
            blocks: [
                {
                    calls: calls.map(({ to, value, data }) => ({
                        account: from,
                        to,
                        value,
                        data,
                    })),
                },
            ],
        })
        const limits: Optional<bigint>[] = []
        for (const [position, simulated] of (block?.calls ?? []).entries()) {
            if (simulated.status !== 'success') break
            // `maxUsedGas`, where a node reports it, is the peak before refunds,
            // which `gasUsed` can sit below.
            const gas = simulated.maxUsedGas ?? simulated.gasUsed
            // No call costs less than a transfer: a node reporting less is not to be trusted with the cap.
            limits.push(
                gas < INTRINSIC_TRANSFER_GAS
                    ? undefined
                    : padEvmGasLimit(calls[position], gas, block.gasLimit),
            )
        }
        return limits
    } catch (error) {
        logger.debug(
            '[ethereum] a batch could not be simulated; later calls fall back to their own estimate',
            { error },
        )
        return []
    }
}

/**
 * From the batch's simulated gas when the node gave one, else estimated
 * before the batch runs, where a call that relies on an earlier one (a swap
 * after its approval) usually reverts and gets no ceiling.
 */
const ceilingOfCall = async ({
    client,
    scope,
    chain,
    call,
    simulatedGasLimit,
    pricing,
}: {
    client: PublicClient
    scope: ChainScope
    chain: EvmChain
    call: EthereumSendTransactionRequest
    simulatedGasLimit: Optional<bigint>
    pricing: {
        nonce: number
        maxFeePerGas: bigint
        maxPriorityFeePerGas: bigint
    }
}): Promise<Optional<EthereumCallCeiling>> => {
    const { from, to, value, data } = call
    let gasCeiling: bigint
    try {
        const gasLimit =
            simulatedGasLimit ??
            (await readEvmGas(client, { from, to, value, data })).gasLimit
        const scaled = gasLimit * BATCH_GAS_CEILING_MULTIPLIER
        // A call cheap now but costly once earlier calls land must not be refused after they went out.
        gasCeiling =
            scaled > REVERTED_ESTIMATE_GAS ? scaled : REVERTED_ESTIMATE_GAS
    } catch {
        return undefined
    }
    try {
        const surcharge = await readEvmSurcharge(client, chain, {
            type: 'eip1559',
            chainId: eip155ChainIdOf(scope, chain),
            to,
            value,
            data,
            gas: gasCeiling,
            ...pricing,
        })
        return { gasCeiling, ...(surcharge > 0n && { surcharge }) }
    } catch {
        return { gasCeiling, isSurchargeUnknown: true }
    }
}

/**
 * Prices the first call on the selected network and previews the rest. A
 * dApp reusing an id it already sent from this account is refused first.
 */
export const prepareEthereumCallBatch = async (
    ctx: ChainContext,
    chain: EvmChain,
    request: EthereumCallBatchRequest,
): Promise<PreparedDappBatch> => {
    if (
        request.batchId !== undefined &&
        // Every chain: the id is unique per sender, which the record enforces.
        (await findTransactionBatch({
            batchId: request.batchId,
            senders: [request.from],
        }))
    ) {
        throw new DappRequestCodedError(
            EIP5792_ERROR_CODE.duplicateId,
            'A batch with this id was already sent',
        )
    }
    const scope = ctx.getScope()
    const client = createEvmClient(scope, ctx, chain)
    const [firstCall, ...following] = request.calls
    const [first, simulatedGasLimits] = await Promise.all([
        buildEthereumSendTransaction(ctx, chain, firstCall),
        following.length > 0 && !chain.row.isL1FeeInGas
            ? simulateGasLimits(client, request.from, request.calls)
            : [],
    ])
    const {
        maxFeePerGas,
        maxPriorityFeePerGas = 0n,
        nonce = 0,
    } = (first.payload as EthereumTransactionPayload).transaction
    if (maxFeePerGas === undefined) {
        throw new Error('The first call was built without a max fee per gas')
    }
    const maxFeePerGasCeiling = maxFeePerGas * BATCH_FEE_CEILING_MULTIPLIER
    const batchId = request.batchId ?? generateOrderedUniqueId()
    const ceilings = await Promise.all(
        following.map((call, index) =>
            ceilingOfCall({
                client,
                scope,
                chain,
                call,
                simulatedGasLimit: simulatedGasLimits[index + 1],
                pricing: {
                    nonce: nonce + index + 1,
                    maxFeePerGas: maxFeePerGasCeiling,
                    maxPriorityFeePerGas,
                },
            }),
        ),
    )
    return {
        batchId,
        first,
        following: await Promise.all(
            following.map((call, index) =>
                previewEthereumCall(
                    scope,
                    chain,
                    call,
                    maxFeePerGasCeiling,
                    ceilings[index],
                ),
            ),
        ),
        request: {
            ...request,
            batchId,
            maxFeePerGasCeiling,
            gasCeilings: [
                undefined,
                ...ceilings.map(ceiling => ceiling?.gasCeiling),
            ],
        } satisfies PreparedEthereumCallBatch,
    }
}
