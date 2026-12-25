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

import type { Decimal } from 'decimal.js'
import {
    decodeFunctionResult,
    encodeFunctionData,
    erc20Abi,
    erc721Abi,
    getAddress,
    parseAbi,
    type Address,
    type Hex,
    type PublicClient,
} from 'viem'
import type {
    ChainContext,
    ChainScope,
    KnownSpender,
    TokenApproval,
} from '@perawallet/wallet-core-chain-contract'
import {
    mapWithConcurrency,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { TokenApprovalList } from '@perawallet/wallet-core-transactions'
import { evmErrorCodeOf } from '../blockchain/errors/toEvmError'
import { EvmErrorCode } from '../blockchain/errors/evmErrorCodes'
import { toRpcTransportError } from '../blockchain/errors/toRpcTransportError'
import { eip155ChainIdOf } from '../blockchain/utils/caip19'
import { createEvmClient } from '../blockchain/utils/createEvmClient'
import { aggregate3, type Aggregate3Call } from '../blockchain/utils/erc20'
import type { EvmChain } from '../chains/types'
import { fetchEvmContractMetadata } from '../contracts/api/endpoints'
import { toAllowanceAmount } from '../signing/allowance'
import { knownSpenderOf, PERMIT2_ADDRESS } from '../signing/known-contracts'
import { fetchEvmApprovalCandidates } from './api/endpoints'
import type { EvmApprovalCandidate } from './api/schema'

const LABEL_LOOKUPS_IN_FLIGHT = 4

const PERMIT2_ABI = parseAbi([
    'function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
])

const PERMIT2_VIA = { contract: PERMIT2_ADDRESS, name: 'Permit2' }

const callOf = (
    candidate: EvmApprovalCandidate,
    owner: Address,
): Aggregate3Call => {
    switch (candidate.kind) {
        case 'allowance': {
            return {
                target: candidate.token,
                allowFailure: true,
                callData: encodeFunctionData({
                    abi: erc20Abi,
                    functionName: 'allowance',
                    args: [owner, candidate.spender],
                }),
            }
        }
        case 'permit2': {
            return {
                target: PERMIT2_ADDRESS,
                allowFailure: true,
                callData: encodeFunctionData({
                    abi: PERMIT2_ABI,
                    functionName: 'allowance',
                    args: [owner, candidate.token, candidate.spender],
                }),
            }
        }
        case 'operator': {
            return {
                target: candidate.collection,
                allowFailure: true,
                callData: encodeFunctionData({
                    abi: erc721Abi,
                    functionName: 'isApprovedForAll',
                    args: [owner, candidate.operator],
                }),
            }
        }
    }
}

const nameCallOf = (collection: Address): Aggregate3Call => ({
    target: collection,
    allowFailure: true,
    callData: encodeFunctionData({ abi: erc721Abi, functionName: 'name' }),
})

type CallResult = { success: boolean; returnData: Hex }

// Null when the call fails even alone, other than by reverting.
type Answer = Nullable<Hex>

const LONE_READS_IN_FLIGHT = 50

const isRevert = (reason: unknown): boolean => {
    const code = evmErrorCodeOf(reason)
    return (
        code === EvmErrorCode.REVERTED ||
        code === EvmErrorCode.REVERTED_WITH_REASON
    )
}

// One contract that burns the gas it is given can fail the aggregate, or leave
// too little for the calls after it, so whatever failed is asked again alone.
// That contract then costs only its own answer. A revert when alone is the
// contract's own verdict, which no retry changes: it holds no approval we can
// read, like a target with no code.
const readEach = async (
    client: PublicClient,
    calls: Aggregate3Call[],
): Promise<Answer[]> => {
    let answers: Answer[]
    let aggregateFailure: Optional<{ reason: unknown }>
    try {
        const results = await aggregate3(client, calls)
        answers = results.map(({ success, returnData }) =>
            success ? returnData : null,
        )
    } catch (reason) {
        const transportError = toRpcTransportError(reason)
        if (transportError) throw transportError
        aggregateFailure = { reason }
        answers = calls.map(() => null)
    }
    const unanswered = answers.flatMap((answer, index) =>
        answer === null ? [index] : [],
    )
    const reads = await mapWithConcurrency(
        unanswered,
        LONE_READS_IN_FLIGHT,
        async index => {
            const { target, callData } = calls[index]!
            try {
                const { data } = await client.call({
                    to: target,
                    data: callData,
                })
                return data ?? '0x'
            } catch (reason) {
                if (isRevert(reason)) return '0x'
                throw reason
            }
        },
    )
    reads.forEach((read, position) => {
        if (read.status === 'fulfilled') {
            answers[unanswered[position]!] = read.value
        }
    })
    // Not one contract's doing: the node refuses these reads.
    if (aggregateFailure && answers.every(answer => answer === null)) {
        throw aggregateFailure.reason
    }
    return answers
}

// The chain's own answer for one pair: the allowance left, or whether the
// operator is approved. Null when it could not be read, which says nothing
// about whether the approval stands. Empty data is an answer: a target with
// no code holds no approval.
const answerOf = (
    candidate: EvmApprovalCandidate,
    returnData: Answer,
    nowSeconds: number,
): Nullable<bigint | boolean> => {
    if (returnData === null) return null
    if (returnData === '0x') return false
    try {
        switch (candidate.kind) {
            case 'allowance': {
                return decodeFunctionResult({
                    abi: erc20Abi,
                    functionName: 'allowance',
                    data: returnData,
                })
            }
            case 'permit2': {
                // Permit2 refuses to spend once `expiration` (seconds) has
                // passed, so a lapsed allowance is no allowance.
                const [amount, expiration] = decodeFunctionResult({
                    abi: PERMIT2_ABI,
                    functionName: 'allowance',
                    data: returnData,
                })
                return expiration >= nowSeconds ? amount : 0n
            }
            case 'operator': {
                return decodeFunctionResult({
                    abi: erc721Abi,
                    functionName: 'isApprovedForAll',
                    data: returnData,
                })
            }
        }
    } catch {
        return null
    }
}

const nameOf = (result: Optional<CallResult>): Optional<string> => {
    if (!result?.success) return undefined
    try {
        const name = decodeFunctionResult({
            abi: erc721Abi,
            functionName: 'name',
            data: result.returnData,
        }).trim()
        return name || undefined
    } catch {
        return undefined
    }
}

// Names only label the rows, so a failed read leaves them out.
const readNames = async (
    client: PublicClient,
    collections: Address[],
): Promise<Map<Address, Optional<string>>> => {
    if (collections.length === 0) return new Map()
    const results = await aggregate3(client, collections.map(nameCallOf)).catch(
        () => [],
    )
    return new Map(
        collections.map((collection, index) => [
            collection,
            nameOf(results[index]),
        ]),
    )
}

const spenderOf = (candidate: EvmApprovalCandidate): Address =>
    candidate.kind === 'operator' ? candidate.operator : candidate.spender

// Pera's curated name when the backend vouches for the contract, else the
// bundled registry's, as a dApp review names it.
const labelSpenders = async (
    scope: ChainScope,
    chain: EvmChain,
    spenders: Address[],
): Promise<Map<Address, KnownSpender>> => {
    const eip155ChainId = eip155ChainIdOf(scope, chain)
    const settled = await mapWithConcurrency(
        spenders,
        LABEL_LOOKUPS_IN_FLIGHT,
        spender => fetchEvmContractMetadata(scope, chain, spender),
    )
    const labels = new Map<Address, KnownSpender>()
    spenders.forEach((spender, index) => {
        const read = settled[index]
        const metadata = read?.status === 'fulfilled' ? read.value : null
        const label = metadata
            ? { name: metadata.name }
            : knownSpenderOf(eip155ChainId, spender)
        if (label) labels.set(spender, label)
    })
    return labels
}

/**
 * The approvals `owner` has given that the chain says still stand. Each
 * backend candidate is re-read in Multicall3 `aggregate3` calls, since a
 * later `transferFrom` spends an allowance down without a log; a pair that
 * reads zero or false, has expired in Permit2, or whose contract has no code or
 * reverts when read alone is dropped. A pair that could not be read, or
 * answers with malformed data, is left out too and makes the list incomplete. A collection's name is its
 * contract's own `name()`. An unreachable node or backend rejects, so a lapsed
 * approval is never listed as live.
 */
export const readEvmApprovals = async (
    ctx: ChainContext,
    chain: EvmChain,
    scope: ChainScope,
    owner: string,
): Promise<TokenApprovalList> => {
    const { candidates, hasUnreadableRow } = await fetchEvmApprovalCandidates(
        scope,
        chain,
        owner,
    )
    let isIncomplete = hasUnreadableRow
    if (candidates.length === 0) return { approvals: [], isIncomplete }
    const holder = getAddress(owner)
    const client = createEvmClient(scope, ctx, chain)
    const answers = await readEach(
        client,
        candidates.map(candidate => callOf(candidate, holder)),
    )
    const nowSeconds = Math.floor(Date.now() / 1000)
    const live: { candidate: EvmApprovalCandidate; amount?: Decimal }[] = []
    candidates.forEach((candidate, index) => {
        const answer = answerOf(candidate, answers[index]!, nowSeconds)
        if (answer === null) {
            isIncomplete = true
        } else if (candidate.kind === 'operator') {
            if (answer === true) live.push({ candidate })
        } else if (typeof answer === 'bigint' && answer > 0n) {
            live.push({ candidate, amount: toAllowanceAmount(answer) })
        }
    })
    const [labels, names] = await Promise.all([
        labelSpenders(scope, chain, [
            ...new Set(live.map(({ candidate }) => spenderOf(candidate))),
        ]),
        readNames(client, [
            ...new Set(
                live.flatMap(({ candidate }) =>
                    candidate.kind === 'operator' ? [candidate.collection] : [],
                ),
            ),
        ]),
    ])
    const approvals = live.map(({ candidate, amount }): TokenApproval => {
        const knownSpender = labels.get(spenderOf(candidate))
        if (candidate.kind === 'operator') {
            const collectionName = names.get(candidate.collection)
            return {
                kind: 'collection',
                collection: candidate.collection,
                ...(collectionName && { collectionName }),
                spender: candidate.operator,
                ...(knownSpender && { knownSpender }),
            }
        }
        return {
            kind: 'allowance',
            assetRef: { chainId: chain.row.id, assetId: candidate.token },
            spender: candidate.spender,
            ...(amount && { amount }),
            ...(knownSpender && { knownSpender }),
            ...(candidate.kind === 'permit2' && { via: PERMIT2_VIA }),
        }
    })
    return { approvals, isIncomplete }
}
