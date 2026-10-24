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
    formatPercentage,
    truncateAlgorandAddress,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    formatWidgetAmount,
    selectWidgetNftImages,
    type WidgetNftCandidate,
    type WidgetReceiveTarget,
} from '@modules/widgets'
import {
    WATCH_STATE_VERSION,
    type WatchRequestSummary,
    type WatchState,
} from './protocol'

const FIAT_PRECISION = 2
const PRICE_PRECISION = 4
// Half of a SHA-256's 64 hex characters: plenty to tell QR codes apart.
const QR_KEY_LENGTH = 32

type HoldingsKey = 'portfolio' | 'receive' | 'favorites' | 'nfts'
type SectionKey = HoldingsKey | 'requests'

export type WatchPortfolioInput = {
    /** Display units of the preferred currency; null without a rate. */
    total: Nullable<Decimal>
    /** ALGO. */
    totalAlgo: Nullable<Decimal>
    /** Display units of the preferred currency; percent as 5 for +5%. */
    change: { absolute: Decimal; percent: Decimal } | null
    accounts: { name: string; value: Nullable<Decimal> }[]
}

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
 * `undefined` on `requests`, `portfolio`, `favorites` or `nfts` means "still
 * loading"; `null` values inside them mean genuinely unknown (no rate).
 */
export type BuildWatchStateInput = {
    locale: string
    network: { isMainnet: boolean; label: string }
    isPrivacyMode: boolean
    hasAccounts: boolean
    strings: Record<string, string>
    /** Epoch ms. */
    now: number
    /** The currency every amount is shown in. */
    currencyCode: string
    /** Multiplier from USD to `currencyCode`; null without a rate. */
    usdToPreferred: Nullable<Decimal>
    requests: WatchRequestSummary[] | undefined
    portfolio: WatchPortfolioInput | undefined
    receive: WidgetReceiveTarget[]
    favorites: WatchFavoriteInput[] | undefined
    nfts: WidgetNftCandidate[] | undefined
}

// Names the QR file on the watch: the same URI always gives the same key, so a
// QR is never re-sent, and hex always passes FileStore's key check.
export const qrKeyOf = (paymentUri: string): string =>
    bytesToHex(sha256(utf8ToBytes(paymentUri))).slice(0, QR_KEY_LENGTH)

const signOf = (value: Decimal) => (value.gt(0) ? '+' : value.lt(0) ? '-' : '')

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
    const { change } = portfolio

    return {
        total: portfolio.total === null ? null : fiat(portfolio.total),
        totalAlgo:
            portfolio.totalAlgo === null
                ? null
                : formatWidgetAmount(
                      portfolio.totalAlgo,
                      FIAT_PRECISION,
                      ALGO_ASSET_NAME,
                      locale,
                  ),
        change:
            change === null
                ? null
                : {
                      formatted: `${signOf(change.absolute)}${fiat(change.absolute.abs())}`,
                      // Unsigned, as the home portfolio shows it: `isPositive` is the arrow.
                      percent: formatPercentage(change.percent.abs()),
                      isPositive: change.absolute.gte(0),
                  },
        accounts: portfolio.accounts.map(account => ({
            name: account.name,
            value: account.value === null ? null : fiat(account.value),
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
        price:
            favorite.usdPrice === null || usdToPreferred === null
                ? null
                : formatWidgetAmount(
                      favorite.usdPrice.mul(usdToPreferred),
                      PRICE_PRECISION,
                      currencyCode,
                      locale,
                  ),
        isPriceAlertEnabled: favorite.isPriceAlertEnabled,
        canToggleAlert: favorite.canToggleAlert,
    }))

// Only NFTs whose image will be sent, so the watch never lists one it can't
// show, and `imageKey` always passes FileStore's key check.
const buildNfts = (
    nfts: WidgetNftCandidate[],
): NonNullable<WatchState['nfts']> => {
    const sendable = new Set(
        selectWidgetNftImages(nfts).map(image => image.key),
    )

    return nfts
        .filter(nft => sendable.has(nft.assetId))
        .map(nft => ({
            assetId: nft.assetId,
            title: nft.title,
            ...(nft.collectionName
                ? { collectionName: nft.collectionName }
                : {}),
            imageKey: nft.assetId,
        }))
}

export const buildWatchState = (
    input: BuildWatchStateInput,
): WatchState | undefined => {
    const { locale, isPrivacyMode, currencyCode, requests } = input

    const base: Omit<WatchState, SectionKey> = {
        version: WATCH_STATE_VERSION,
        updatedAt: input.now,
        locale,
        network: input.network,
        isPrivacyMode,
        strings: input.strings,
    }
    const withoutHoldings: Pick<WatchState, HoldingsKey> = {
        portfolio: null,
        receive: [],
        favorites: null,
        nfts: null,
    }

    if (!input.hasAccounts) {
        return { ...base, requests: [], ...withoutHoldings }
    }

    if (requests === undefined) return undefined

    // Requests stay in privacy mode, as titles and times only.
    if (isPrivacyMode) {
        return {
            ...base,
            requests: requests.map(hideRequestDetails),
            ...withoutHoldings,
        }
    }

    const { portfolio, favorites, nfts } = input
    if (
        portfolio === undefined ||
        favorites === undefined ||
        nfts === undefined
    ) {
        return undefined
    }

    return {
        ...base,
        requests,
        portfolio: buildPortfolio(portfolio, currencyCode, locale),
        receive: input.receive.map(target => ({
            qrKey: qrKeyOf(target.paymentUri),
            name: target.name,
            shortAddress: truncateAlgorandAddress(target.address),
        })),
        favorites: buildFavorites(
            favorites,
            currencyCode,
            input.usdToPreferred,
            locale,
        ),
        nfts: buildNfts(nfts),
    }
}
