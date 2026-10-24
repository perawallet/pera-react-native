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

import { useEffect, useMemo, useRef } from 'react'
import {
    addressOn,
    getAccountDisplayName,
    useAccountBalancesHistoryQuery,
    useAccountValueTotalsQuery,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { percentChange } from '@perawallet/wallet-core-shared'
import type { WatchPortfolioInput } from '../state'

/**
 * `undefined` when disabled or until the first totals read lands. Values are
 * in the preferred currency; `total` is null where the fiat value is unknown,
 * and `totalAlgo` is the total in `scope`'s native asset. The 24h `change` is
 * null until the history is in, and never holds the result back.
 */
export const useWatchPortfolio = (
    accounts: WalletAccount[],
    scope: ChainScope,
    isEnabled: boolean,
): WatchPortfolioInput | undefined => {
    const { usdToPreferred } = useCurrency(scope)
    const totals = useAccountValueTotalsQuery(accounts, scope, isEnabled)

    // Callers rebuild `accounts` per render; keying on the strings keeps the
    // result's identity while nothing shown has changed.
    const rowsKey = JSON.stringify(
        accounts.flatMap(account => {
            const address = addressOn(account, scope)
            return address
                ? [[address, getAccountDisplayName(account, scope.chainId)]]
                : []
        }),
    )
    const rows = useMemo(
        () =>
            (JSON.parse(rowsKey) as [string, string][]).map(
                ([address, name]) => ({ address, name }),
            ),
        [rowsKey],
    )
    const addresses = useMemo(() => rows.map(row => row.address), [rows])
    const history = useAccountBalancesHistoryQuery(
        addresses,
        'one-day',
        scope,
        isEnabled,
    )

    // Points with no preferred value have no rate behind them; keeping them
    // would invent a swing from (or to) zero. While the history is pending,
    // paused offline or failed, `data` is empty and there is no change.
    const priced = history.data.flatMap(point =>
        point.preferredValue ? [point.preferredValue] : [],
    )
    const first = priced.at(0)
    const last = priced.at(-1)
    // One point is a price, not a change; reporting 0% would be a number
    // nobody measured.
    const hasChange = priced.length >= 2
    // Keyed on the endpoints, not the array, which is rebuilt every render.
    const change = useMemo(
        () =>
            hasChange && first && last
                ? {
                      absolute: last.minus(first),
                      percent: percentChange(first, last),
                  }
                : null,
        [hasChange, first, last],
    )

    // A read that never succeeded sums as zero, which is not a value. Once one
    // has, a failed refetch leaves the query's data in place, so it is used.
    const hasLoadedRef = useRef(false)
    useEffect(() => {
        if (!totals.isPending && !totals.isError) hasLoadedRef.current = true
    }, [totals.isPending, totals.isError])

    return useMemo(() => {
        if (!isEnabled || totals.isPending) return undefined
        if (totals.isError && !hasLoadedRef.current) {
            return {
                total: null,
                totalAlgo: null,
                change: null,
                accounts: rows.map(({ name }) => ({ name, value: null })),
            }
        }
        return {
            total: totals.hasFiatTotal
                ? usdToPreferred(totals.portfolioFiatValue)
                : null,
            totalAlgo: totals.portfolioNativeValue,
            change,
            accounts: rows.map(({ address, name }) => ({
                name,
                value: usdToPreferred(
                    totals.accountValueTotals.get(address)?.fiatValue,
                ),
            })),
        }
    }, [isEnabled, totals, usdToPreferred, change, rows])
}
