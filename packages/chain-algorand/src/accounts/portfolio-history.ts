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
    HoldingBalanceHistoryPoint,
    PortfolioHistoryPoint,
} from '@perawallet/wallet-core-accounts'
import {
    CHART_QUERY_TIMEOUT_MS,
    isNotFoundError,
    partition,
    queryClient,
    type HistoryPeriod,
} from '@perawallet/wallet-core-shared'
import { type AlgorandNetworkId, algorandScope } from '../network-id'

// 61 bytes per address in the query string: ~270 overflows the edge's 16 KB limit (431); the GET caps at 300.
// Not in constants.ts: importing it here loads vocabulary too early for the integration platform mock.
export const ALGORAND_PORTFOLIO_HISTORY_MAX_ADDRESSES = 100

export type PortfolioHistoryResponseItem = {
    datetime: string
    usd_value: string
    algo_value: string
    round: number
}

export type PortfolioHistoryResponse = {
    results: PortfolioHistoryResponseItem[]
}

export type HoldingBalanceHistoryResponseItem = {
    datetime: string
    /** Asset amount in display units; this endpoint has no algo_value field. */
    // lanekeep-ignore-next-line pera/amount-types reason: JSON wire response shape
    amount: string
    usd_value: string
    round: number
}

export type HoldingBalanceHistoryResponse = {
    results: HoldingBalanceHistoryResponseItem[]
}

export const getPortfolioHistoryEndpointPath = () => `/v1/wallet/wealth/`

export const getHoldingBalanceHistoryEndpointPath = (
    address: string,
    assetId: string,
) => `/v1/accounts/${address}/assets/${assetId}/balance-history/`

// `data` and `data.results` are absent when the endpoint answers with an empty
// or 204 body (the fetch layer yields `undefined` for those); that collapses to
// an empty chart rather than a query error.
const fetchWealthChunk = async (
    addresses: string[],
    period: HistoryPeriod,
    network: AlgorandNetworkId,
    signal?: AbortSignal,
): Promise<PortfolioHistoryPoint[]> => {
    const response = await queryClient<PortfolioHistoryResponse>({
        backend: 'pera',
        scope: algorandScope(network),
        method: 'GET',
        url: getPortfolioHistoryEndpointPath(),
        params: {
            account_addresses: addresses,
            period,
        },
        signal,
        timeout: CHART_QUERY_TIMEOUT_MS,
    })
    return (
        response.data?.results?.map(item => ({
            timestamp: Date.parse(item.datetime),
            usdValue: new Decimal(item.usd_value),
            nativeValue: new Decimal(item.algo_value),
        })) ?? []
    )
}

// A combined request would count an account with no history as zero, so a chunk
// adds zero before its first point and its latest point after its last.
const sumWealthChunks = (
    chunks: PortfolioHistoryPoint[][],
): PortfolioHistoryPoint[] => {
    const timestamps = [
        ...new Set(chunks.flatMap(chunk => chunk.map(p => p.timestamp))),
    ].sort((a, b) => a - b)
    const cursors = chunks.map(() => 0)
    return timestamps.map(timestamp => {
        let usdValue = new Decimal(0)
        let nativeValue = new Decimal(0)
        chunks.forEach((chunk, i) => {
            let cursor = cursors[i]!
            while (
                cursor < chunk.length &&
                chunk[cursor]!.timestamp <= timestamp
            ) {
                cursor++
            }
            cursors[i] = cursor
            const latest = chunk[cursor - 1]
            if (latest) {
                usdValue = usdValue.plus(latest.usdValue)
                nativeValue = nativeValue.plus(latest.nativeValue)
            }
        })
        return { timestamp, usdValue, nativeValue }
    })
}

// Addresses go out in chunks to stay under the edge's URL limit. Any failed
// chunk rejects the read: a partial sum would chart a total that is too low.
export const fetchAlgorandPortfolioHistory = async (
    addresses: string[],
    period: HistoryPeriod,
    network: AlgorandNetworkId,
    signal?: AbortSignal,
): Promise<PortfolioHistoryPoint[]> => {
    const chunks = await Promise.all(
        partition(addresses, ALGORAND_PORTFOLIO_HISTORY_MAX_ADDRESSES).map(
            chunk => fetchWealthChunk(chunk, period, network, signal),
        ),
    )
    return chunks.length === 1 ? chunks[0]! : sumWealthChunks(chunks)
}

export const fetchAlgorandHoldingBalanceHistory = async (
    address: string,
    assetId: string,
    period: HistoryPeriod,
    network: AlgorandNetworkId,
    signal?: AbortSignal,
): Promise<HoldingBalanceHistoryPoint[]> => {
    // 404 means the backend has no balance history for this holding.
    const response = await queryClient<HoldingBalanceHistoryResponse>({
        backend: 'pera',
        scope: algorandScope(network),
        method: 'GET',
        url: getHoldingBalanceHistoryEndpointPath(address, assetId),
        params: { period },
        signal,
        timeout: CHART_QUERY_TIMEOUT_MS,
    }).catch(error => {
        if (isNotFoundError(error)) return undefined
        throw error
    })
    if (!response) return []
    return (
        response.data?.results?.map(item => ({
            timestamp: Date.parse(item.datetime),
            amount: new Decimal(item.amount ?? '0'),
            usdValue: new Decimal(item.usd_value ?? '0'),
        })) ?? []
    )
}
