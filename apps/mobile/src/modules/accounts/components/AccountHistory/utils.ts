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

import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { formatISODate, type Nullable } from '@perawallet/wallet-core-shared'
import {
    TransactionFilter,
    type CustomDateRange,
} from '../TransactionsFilterContent'

/** First and last day to list, on the device's calendar. */
export const getFilterTimes = (
    filter: TransactionFilter,
    customRange?: CustomDateRange,
): { afterTime?: string; beforeTime?: string } => {
    const now = new Date()
    const year = now.getFullYear()
    const month = now.getMonth()
    const daysAgo = (days: number) =>
        formatISODate(new Date(year, month, now.getDate() - days))

    switch (filter) {
        case TransactionFilter.Today: {
            return { afterTime: daysAgo(0) }
        }
        case TransactionFilter.Yesterday: {
            return { afterTime: daysAgo(1), beforeTime: daysAgo(1) }
        }
        case TransactionFilter.LastWeek: {
            return { afterTime: daysAgo(6), beforeTime: daysAgo(0) }
        }
        case TransactionFilter.LastMonth: {
            return {
                afterTime: formatISODate(new Date(year, month - 1, 1)),
                beforeTime: formatISODate(new Date(year, month, 0)),
            }
        }
        case TransactionFilter.CustomRange: {
            if (!customRange) return {}
            return {
                afterTime: formatISODate(customRange.from),
                beforeTime: formatISODate(customRange.to),
            }
        }
        case TransactionFilter.AllTime:
        default: {
            return {}
        }
    }
}

/** What an empty history says, naming the network when narrowed to one. */
export const emptyHistoryCopy = ({
    isFiltered,
    networkChainId,
}: {
    isFiltered: boolean
    networkChainId: Nullable<ChainId>
}): {
    titleKey: I18nKey
    bodyKey: I18nKey
    params?: Record<string, string>
} => {
    if (isFiltered) {
        return {
            titleKey: i18nKey(
                'asset_details.transaction_list.empty_filtered_title',
            ),
            bodyKey: i18nKey(
                'asset_details.transaction_list.empty_filtered_body',
            ),
        }
    }
    const titleKey = i18nKey('asset_details.transaction_list.empty_title')
    if (networkChainId === null) {
        return {
            titleKey,
            bodyKey: i18nKey('asset_details.transaction_list.empty_body'),
        }
    }
    return {
        titleKey,
        bodyKey: i18nKey(
            'asset_details.transaction_list.empty_on_network_body',
        ),
        params: {
            network: chainDisplayNameOf(networkChainId) ?? networkChainId,
        },
    }
}
