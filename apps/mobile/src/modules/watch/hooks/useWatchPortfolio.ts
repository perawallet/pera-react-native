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
    accountKindGlyph,
    accountKindIdOf,
    accountValueKey,
    addressOn,
    getAccountDisplayName,
    useAccountBalancesHistoryQuery,
    useAccountValueTotalsQuery,
    usePerAccountHistoryQuery,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import {
    percentChange,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { Decimal } from 'decimal.js'
import type { WatchChangeInput, WatchPortfolioInput } from '../state'

// Values with no rate behind them are dropped: keeping them would invent a
// swing from (or to) zero. One point is a price, not a change; reporting 0%
// would be a number nobody measured.
const changeOf = (values: Nullable<Decimal>[]): Nullable<WatchChangeInput> => {
    const priced = values.filter((value): value is Decimal => !!value)
    const first = priced.at(0)
    const last = priced.at(-1)
    if (priced.length < 2 || !first || !last) return null
    return { absolute: last.minus(first), percent: percentChange(first, last) }
}

/**
 * `undefined` when disabled or until the first totals read lands. Values are
 * in the preferred currency; `total` is null where the fiat value of any
 * account is unknown, and `totalAlgo` is the total in `scope`'s native asset. The 24h `change` is
 * null until the history is in, and never holds the result back.
 */
export const useWatchPortfolio = (
    accounts: WalletAccount[],
    scope: ChainScope,
    isEnabled: boolean,
): Optional<WatchPortfolioInput> => {
    const { usdToPreferred } = useCurrency(scope)
    const totals = useAccountValueTotalsQuery(accounts, scope, isEnabled)

    // Callers rebuild `accounts` per render; keying on the strings keeps the
    // result's identity while nothing shown has changed.
    const rowsKey = JSON.stringify(
        accounts.flatMap(account => {
            const address = addressOn(account, scope)
            const glyph = accountKindGlyph(
                accountKindIdOf(account, scope.chainId),
                scope.chainId,
            )
            return address
                ? [
                      [
                          address,
                          getAccountDisplayName(account, scope.chainId),
                          glyph ?? null,
                      ],
                  ]
                : []
        }),
    )
    const rows = useMemo(
        () =>
            (JSON.parse(rowsKey) as [string, string, Nullable<string>][]).map(
                ([address, name, glyph]) => ({ address, name, glyph }),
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

    // While the history is pending, paused offline or failed, `data` is empty
    // and there is no change.
    const priced = history.data.flatMap(point =>
        point.preferredValue ? [point.preferredValue] : [],
    )
    // Keyed on the endpoints, not the array, which is rebuilt every render.
    const first = priced.length >= 2 ? priced.at(0) : undefined
    const last = priced.at(-1)
    const change = useMemo(
        () => (first && last ? changeOf([first, last]) : null),
        [first, last],
    )

    const { histories } = usePerAccountHistoryQuery(
        addresses,
        'one-day',
        scope,
        isEnabled,
    )
    const accountChanges = useMemo(
        () =>
            histories.map(points =>
                changeOf(
                    (points ?? []).map(point => usdToPreferred(point.usdValue)),
                ),
            ),
        [histories, usdToPreferred],
    )

    // A read that never succeeded sums as zero, which is not a value. Once one
    // has, a failed refetch leaves the query's data in place, so it is used.
    // That holds only for the same accounts on the same network.
    const readKey = `${scope.chainId}/${scope.networkId}/${addresses.join()}`
    const loadedKeyRef = useRef<Nullable<string>>(null)
    useEffect(() => {
        if (!totals.isPending && !totals.isError) loadedKeyRef.current = readKey
    }, [totals.isPending, totals.isError, readKey])

    return useMemo(() => {
        if (!isEnabled || totals.isPending) return undefined
        if (totals.isError && loadedKeyRef.current !== readKey) {
            return {
                total: null,
                totalAlgo: null,
                change: null,
                accounts: rows.map(({ name, glyph }) => ({
                    name,
                    glyph,
                    value: null,
                    totalAlgo: null,
                    change: null,
                })),
            }
        }
        return {
            total:
                totals.hasFiatTotal && !totals.isPortfolioFiatValuePartial
                    ? usdToPreferred(totals.portfolioFiatValue)
                    : null,
            totalAlgo: totals.portfolioNativeValue,
            change,
            accounts: rows.map(({ address, name, glyph }, index) => {
                const accountTotals = totals.accountValueTotals.get(
                    accountValueKey(scope.chainId, address),
                )
                return {
                    name,
                    glyph,
                    value: usdToPreferred(accountTotals?.fiatValue),
                    totalAlgo: accountTotals?.nativeValue ?? null,
                    change: accountChanges[index] ?? null,
                }
            }),
        }
    }, [
        isEnabled,
        totals,
        usdToPreferred,
        change,
        rows,
        accountChanges,
        scope.chainId,
        readKey,
    ])
}
