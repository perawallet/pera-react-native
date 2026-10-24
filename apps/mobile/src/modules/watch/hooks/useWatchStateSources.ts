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
    addressOn,
    useSigningAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    useSelectedScope,
    useWalletDeployment,
} from '@perawallet/wallet-core-chain-shared'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { useSettings } from '@perawallet/wallet-core-settings'
import { useWidgetReceiveTargets } from '@modules/widgets'
import { useCapableChainId } from '@hooks/useCapableChainIds'
import { useLanguage } from '@hooks/useLanguage'
import { useNetworkLabel } from '@hooks/useNetworkLabel'
import type { BuildWatchStateInput } from '../state'
import { useWatchFavoritesQuery } from './useWatchFavoritesQuery'
import { useWatchNftsQuery } from './useWatchNftsQuery'
import { useWatchPortfolio } from './useWatchPortfolio'
import { useWatchRequestsQuery } from './useWatchRequestsQuery'

const addressesOf = (accounts: WalletAccount[], scope: ChainScope): string[] =>
    accounts.flatMap(account => {
        const address = addressOn(account, scope)
        return address ? [address] : []
    })

export const useWatchStateSources = (): BuildWatchStateInput => {
    const { t, currentLanguage } = useLanguage()
    const networkLabel = useNetworkLabel()
    const { privacyMode } = useSettings()
    const isLive = useWalletDeployment() === 'live'

    // The capabilities can sit on different chains, so each section picks its own.
    const portfolioChainId = useCapableChainId('balanceHistory')
    const favoritesChainId = useCapableChainId('assetFavorites')
    const nftChainId = useCapableChainId('nft')
    const portfolioScope = useSelectedScope(portfolioChainId)
    const favoritesScope = useSelectedScope(favoritesChainId)
    const nftScope = useSelectedScope(nftChainId)
    const portfolioAccounts = useSigningAccounts(portfolioChainId)
    const favoritesAccounts = useSigningAccounts(favoritesChainId)
    const nftAccounts = useSigningAccounts(nftChainId)

    // Privacy mode sends none of these, so nothing is read for them either.
    const isEnabled = !privacyMode
    const portfolio = useWatchPortfolio(
        portfolioAccounts,
        portfolioScope,
        isEnabled,
    )
    const { favorites } = useWatchFavoritesQuery(
        addressesOf(favoritesAccounts, favoritesScope),
        favoritesScope,
        isEnabled,
    )
    const { nfts } = useWatchNftsQuery(
        addressesOf(nftAccounts, nftScope),
        nftScope,
        isEnabled,
    )
    const { requests } = useWatchRequestsQuery(privacyMode)
    const receive = useWidgetReceiveTargets()
    const { preferredCurrency, usdToPreferred } = useCurrency(portfolioScope)

    return {
        locale: currentLanguage,
        // Matches the app's yellow bar: any deployment that isn't live.
        network: {
            isMainnet: isLive,
            label: networkLabel(portfolioScope.networkId),
        },
        isPrivacyMode: privacyMode,
        hasAccounts: portfolioAccounts.length > 0,
        // Keys are read by the Swift watch app.
        strings: {
            requests: t('watch.requests'),
            allCaughtUp: t('watch.all_caught_up'),
            reviewOnIphone: t('watch.review_on_iphone'),
            holdToApprove: t('watch.hold_to_approve'),
            approve: t('watch.approve'),
            reject: t('watch.reject'),
            approved: t('watch.approved'),
            rejected: t('watch.rejected'),
            failed: t('watch.failed'),
            changed: t('watch.changed'),
            openPhone: t('watch.open_phone'),
            readOnly: t('watch.read_only'),
            from: t('watch.from'),
            to: t('watch.to'),
            fee: t('watch.fee'),
            sharedAccountRequest: t('watch.shared_account_request'),
            dappRequest: t('watch.dapp_request'),
            receive: t('watch.receive'),
            favorites: t('watch.favorites'),
            favoritesEmpty: t('watch.favorites_empty'),
            nfts: t('watch.nfts'),
            nftsEmpty: t('watch.nfts_empty'),
            privacy: t('watch.privacy'),
            priceAlert: t('watch.price_alert'),
            portfolio: t('portfolio.title'),
            last24Hours: t('portfolio.last_24_hours'),
            updated: t('widgets.updated'),
        },
        now: Date.now(),
        currencyCode: preferredCurrency,
        // The builder wants a multiplier; the hook only converts amounts.
        usdToPreferred: usdToPreferred(new Decimal(1)),
        requests,
        portfolio,
        receive,
        favorites,
        nfts,
    }
}
