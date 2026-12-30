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
import type {
    FetchMoreTransactionsParams,
    FetchTransactionHistoryParams,
    HistoryChainAdapter,
    HistoryChainDataCodec,
    TransactionHistoryItem,
    TransactionHistoryResult,
} from '@perawallet/wallet-core-transactions'
import type {
    ChainScope,
    TransactionRecord,
    TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
} from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import {
    findOnFixtureNode,
    requestFixtureNode,
    type FixtureNodePage,
    type FixtureNodeStatus,
    type FixtureNodeTransaction,
} from '../node-client'
import {
    assetRefOf,
    FIXTURE_MIN_FEE,
    fixtureSummary,
} from '../transaction'

const pagePath = (address: string, cursor?: string): string =>
    cursor
        ? `/accounts/${address}/transactions?cursor=${encodeURIComponent(cursor)}`
        : `/accounts/${address}/transactions`

const readPage = async (
    path: string,
    signal?: AbortSignal,
): Promise<FixtureNodePage> =>
    (await findOnFixtureNode<FixtureNodePage>(path, { signal })) ?? {
        transactions: [],
    }

const summaryOf = (
    assetId: string,
    amount: Decimal,
    from: string,
    to: string,
    address: string,
): TransactionSummary => {
    const isOut = from === address
    const isSelf = isOut && to === address
    const outgoing = isSelf
        ? ({ direction: 'self', icon: 'self' } as const)
        : ({ direction: 'out', icon: 'send' } as const)
    return fixtureSummary({
        kind:
            assetId === FIXTURE_NATIVE_ASSET_ID ? 'transfer' : 'token-transfer',
        counterparty: isOut ? to : from,
        amount: { assetRef: assetRefOf(assetId), value: amount },
        ...(isOut ? outgoing : { direction: 'in', icon: 'receive' }),
    })
}

const toRecord = (
    node: FixtureNodeTransaction,
    scope: ChainScope,
    address: string,
): TransactionRecord => ({
    id: node.id,
    scope,
    status: 'confirmed',
    timestamp: node.timestamp,
    fee: new Decimal(FIXTURE_MIN_FEE),
    initiator: node.from,
    summary: summaryOf(
        node.assetId,
        new Decimal(node.amount),
        node.from,
        node.to,
        address,
    ),
    chainData: { family: 'fixture' },
})

const toItem = (node: FixtureNodeTransaction): TransactionHistoryItem => {
    const { name, symbol, decimals } = fixtureDescriptor.nativeAsset
    const isNative = node.assetId === FIXTURE_NATIVE_ASSET_ID
    return {
        id: node.id,
        txType: 'transfer',
        sender: node.from,
        assetSender: null,
        receiver: node.to,
        status: 'confirmed',
        roundTime: Math.floor(node.timestamp / 1000),
        interpretedMeaning: null,
        fee: new Decimal(FIXTURE_MIN_FEE),
        amount: new Decimal(node.amount),
        asset: {
            assetId: node.assetId,
            name: isNative ? name : node.assetId,
            unitName: isNative ? symbol : node.assetId,
            decimals: isNative ? decimals : 0,
        },
        balanceImpacts: [],
        chainData: { assetId: node.assetId },
    }
}

const toResult = (
    { transactions, next }: FixtureNodePage,
    address: string,
): TransactionHistoryResult => ({
    transactions: transactions.map(toItem),
    pagination: {
        hasNextPage: next !== undefined,
        hasPreviousPage: false,
        nextUrl: next === undefined ? null : pagePath(address, next),
        previousUrl: null,
        totalFetched: transactions.length,
    },
    currentRound: 0,
})

const fetchHistory = async ({
    accountAddress,
    scope,
    signal,
}: FetchTransactionHistoryParams): Promise<TransactionHistoryResult> => {
    assertFixtureScope(scope)
    return toResult(
        await readPage(pagePath(accountAddress), signal),
        accountAddress,
    )
}

const fetchMoreHistory = async ({
    url,
    scope,
    accountAddress = '',
    signal,
}: FetchMoreTransactionsParams): Promise<TransactionHistoryResult> => {
    assertFixtureScope(scope)
    return toResult(await readPage(url, signal), accountAddress)
}

const chainData: Complete<HistoryChainDataCodec> = {
    encode: ({ confirmedRound, roundTime, chainData }) =>
        JSON.stringify({ confirmedRound, roundTime, chainData }),
    decode: json => JSON.parse(json),
    assetIdPaths: ['$.chainData.assetId'],
    stickyPaths: [],
    mergedObjectPaths: ['$.chainData'],
}

export const fixtureHistoryAdapter: Complete<HistoryChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    fetchHistory,
    fetchMoreHistory,
    getTransactionHistory: async (address, scope, page, options) => {
        assertFixtureScope(scope)
        const { transactions, next } = await readPage(
            pagePath(address, page?.cursor),
            options?.signal,
        )
        return {
            items: transactions
                .filter(
                    ({ assetId }) =>
                        !options?.assetId || assetId === options.assetId,
                )
                .map(node => toRecord(node, scope, address)),
            next: next === undefined ? undefined : { cursor: next },
        }
    },
    getTransactionDetail: async (txId, scope) => {
        assertFixtureScope(scope)
        const status = await findOnFixtureNode<FixtureNodeStatus>(
            `/transactions/${txId}`,
        )
        return status
            ? { family: 'fixture', transaction: { id: txId, ...status } }
            : null
    },
    summarize: (item, address) =>
        summaryOf(
            item.asset?.assetId ?? FIXTURE_NATIVE_ASSET_ID,
            item.amount ?? new Decimal(0),
            item.sender,
            item.receiver ?? '',
            address,
        ),
    groupToOpen: () => null,
    toTransactionNative: item => ({ family: 'fixture', transaction: item }),
    resolveAssetFacts: (assetId, facts) =>
        assetId === FIXTURE_NATIVE_ASSET_ID
            ? {
                  unitName: fixtureDescriptor.nativeAsset.symbol,
                  decimals: fixtureDescriptor.nativeAsset.decimals,
              }
            : facts,
    chainData,
    exportCsv: async ({ accountAddress, scope }) => {
        assertFixtureScope(scope)
        const { transactions } = await requestFixtureNode<FixtureNodePage>(
            pagePath(accountAddress),
        )
        const rows = transactions.map(node =>
            [node.id, node.from, node.to, node.assetId, node.amount].join(','),
        )
        return {
            csvContent: ['id,from,to,asset,amount', ...rows].join('\n'),
            filename: `${FIXTURE_CHAIN_ID}-${accountAddress}.csv`,
            accountAddress,
            rowCount: rows.length,
        }
    },
    healCachedRows: async ({ scope }) => assertFixtureScope(scope),
}
