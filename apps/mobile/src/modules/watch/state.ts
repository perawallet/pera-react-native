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

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { Decimal } from 'decimal.js'
import {
    ALGO_ASSET_NAME,
    ASSET_MAX_PRECISION,
    DEFAULT_PRECISION,
    formatPercentage,
    truncateMiddle,
    type Maybe,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { formatWidgetAmount, type WidgetReceiveTarget } from '@modules/widgets'
import {
    WATCH_STATE_VERSION,
    type WatchRequestSummary,
    type WatchState,
} from './protocol'
import { qrMatrixOf } from './qr'

const FIAT_PRECISION = 2
// Half of a SHA-256's 64 hex characters: plenty to tell QR codes apart.
const QR_KEY_LENGTH = 32

type HoldingsKey = 'portfolio' | 'receive' | 'favorites'
type SectionKey = HoldingsKey | 'requests' | 'isRequestsIncomplete'

export type WatchPortfolioInput = {
    /** Display units of the preferred currency; null without a rate. */
    total: Nullable<Decimal>
    /** ALGO. */
    totalAlgo: Nullable<Decimal>
    /** Display units of the preferred currency; percent as 5 for +5%. */
    change: Nullable<WatchChangeInput>
    accounts: {
        name: string
        /** The app's account-kind glyph id, e.g. `accounts/glyph/ledger-account`; null for a kind with none. */
        glyph: Nullable<string>
        /** Display units of the preferred currency. */
        value: Nullable<Decimal>
        /** ALGO. */
        totalAlgo: Nullable<Decimal>
        change: Nullable<WatchChangeInput>
    }[]
}

/** Display units of the preferred currency; percent as 5 for +5%. */
export type WatchChangeInput = { absolute: Decimal; percent: Decimal }

export type WatchFavoriteInput = {
    /** Decimal string; can exceed 2^53. */
    assetId: string
    name: string
    unitName: string
    /** Price of one unit in USD, display units. */
    usdPrice: Nullable<Decimal>
    isPriceAlertEnabled: boolean
    canToggleAlert: boolean
}

/**
 * `undefined` on `requests`, `portfolio`, `favorites` or `figuresUpdatedAt` means "still loading"; `null` values inside them mean genuinely unknown (no rate).
 */
export type BuildWatchStateInput = {
    locale: string
    network: { isMainnet: boolean; label: string }
    isPrivacyMode: boolean
    hasAccounts: boolean
    strings: Record<string, string>
    /** When the prices behind the figures were synced, epoch ms; 0 when unknown. */
    figuresUpdatedAt: Optional<number>
    /** The currency every amount is shown in. */
    currencyCode: string
    /** Multiplier from USD to `currencyCode`; null without a rate. */
    usdToPreferred: Nullable<Decimal>
    requests: Optional<WatchRequestSummary[]>
    /** The shared-account requests were never read, so an empty list proves nothing. */
    isRequestsIncomplete: boolean
    portfolio: Optional<WatchPortfolioInput>
    receive: WidgetReceiveTarget[]
    /** Null when they could not be read. */
    favorites: Maybe<WatchFavoriteInput[]>
}

// Names the QR file on the watch: the same address always gives the same key, so a
// QR is never re-sent, and hex always passes FileStore's key check.
export const qrKeyOf = (address: string): string =>
    bytesToHex(sha256(utf8ToBytes(address))).slice(0, QR_KEY_LENGTH)

const signOf = (value: Decimal) => {
    if (value.gt(0)) return '+'
    return value.lt(0) ? '-' : ''
}

// Lists the fields that survive: a field added to the schema later must be
// carried here on purpose, never leak to the watch through a spread.
const hideRequestDetails = ({
    id,
    source,
    createdAt,
    title,
}: WatchRequestSummary): WatchRequestSummary => ({
    id,
    source,
    createdAt,
    title,
    accountName: null,
    dappName: null,
    sharedAccountAddress: null,
    amount: null,
    approval: null,
})

const buildPortfolio = (
    portfolio: WatchPortfolioInput,
    currencyCode: string,
    locale: string,
): NonNullable<WatchState['portfolio']> => {
    const fiat = (value: Decimal) =>
        formatWidgetAmount(value, FIAT_PRECISION, currencyCode, locale)
    const algo = (value: Nullable<Decimal>) =>
        value === null
            ? null
            : formatWidgetAmount(value, FIAT_PRECISION, ALGO_ASSET_NAME, locale)
    const changeOf = (change: Nullable<WatchChangeInput>) =>
        change === null
            ? null
            : {
                  formatted: `${signOf(change.absolute)}${fiat(change.absolute.abs())}`,
                  // Unsigned, as the home portfolio shows it: `isPositive` is the arrow.
                  percent: formatPercentage(change.percent.abs()),
                  isPositive: change.absolute.gte(0),
              }

    return {
        total: portfolio.total === null ? null : fiat(portfolio.total),
        totalAlgo: algo(portfolio.totalAlgo),
        change: changeOf(portfolio.change),
        accounts: portfolio.accounts.map(account => ({
            name: account.name,
            glyph: account.glyph,
            value: account.value === null ? null : fiat(account.value),
            totalAlgo: algo(account.totalAlgo),
            change: changeOf(account.change),
        })),
    }
}

const buildFavorites = (
    favorites: WatchFavoriteInput[],
    currencyCode: string,
    usdToPreferred: Nullable<Decimal>,
    locale: string,
): NonNullable<WatchState['favorites']> =>
    favorites.map(favorite => ({
        assetId: favorite.assetId,
        name: favorite.name,
        unitName: favorite.unitName,
        // The app's unit-price rule, as the widgets' ALGO price uses.
        price:
            favorite.usdPrice === null || usdToPreferred === null
                ? null
                : formatWidgetAmount(
                      favorite.usdPrice.mul(usdToPreferred),
                      ASSET_MAX_PRECISION,
                      currencyCode,
                      locale,
                      DEFAULT_PRECISION,
                  ),
        isPriceAlertEnabled: favorite.isPriceAlertEnabled,
        canToggleAlert: favorite.canToggleAlert,
    }))

export const buildWatchState = (
    input: BuildWatchStateInput,
): Optional<WatchState> => {
    const {
        locale,
        isPrivacyMode,
        currencyCode,
        requests,
        isRequestsIncomplete,
    } = input

    const base: Omit<WatchState, SectionKey> = {
        version: WATCH_STATE_VERSION,
        updatedAt: input.figuresUpdatedAt ?? 0,
        locale,
        network: input.network,
        isPrivacyMode,
        strings: input.strings,
    }
    const withoutHoldings: Pick<WatchState, HoldingsKey> = {
        portfolio: null,
        receive: [],
        favorites: null,
    }

    if (!input.hasAccounts) {
        return {
            ...base,
            requests: [],
            isRequestsIncomplete: false,
            ...withoutHoldings,
        }
    }

    if (requests === undefined) return undefined

    // Requests stay in privacy mode, as titles and times only.
    if (isPrivacyMode) {
        return {
            ...base,
            requests: requests.map(hideRequestDetails),
            isRequestsIncomplete,
            ...withoutHoldings,
        }
    }

    const { portfolio, favorites } = input
    if (
        portfolio === undefined ||
        favorites === undefined ||
        input.figuresUpdatedAt === undefined
    ) {
        return undefined
    }

    return {
        ...base,
        requests,
        isRequestsIncomplete,
        portfolio: buildPortfolio(portfolio, currencyCode, locale),
        receive: input.receive.map(target => ({
            qrKey: qrKeyOf(target.address),
            qr: qrMatrixOf(target.address),
            name: target.name,
            shortAddress: truncateMiddle(target.address),
        })),
        favorites:
            favorites &&
            buildFavorites(
                favorites,
                currencyCode,
                input.usdToPreferred,
                locale,
            ),
    }
}
