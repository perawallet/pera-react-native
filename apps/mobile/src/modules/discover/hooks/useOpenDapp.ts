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

import { useCallback } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { track, type EventValue } from '@perawallet/wallet-core-device'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { toValidatedBrowserUrl, useWebView } from '@modules/webview'
import { useDiscoverFavoritesStore } from '../store/useDiscoverFavoritesStore'
import type { DiscoverDapp } from '../types'
import { useToggleDiscoverFavorite } from './useToggleDiscoverFavorite'

export type DappOpenedFrom = Exclude<
    EventValue<'dapp_open', 'opened_from'>,
    'web_page'
>

export type UseOpenDappResult = {
    openDapp: (
        dapp: DiscoverDapp,
        chain: Nullable<ChainId>,
        openedFrom: DappOpenedFrom,
    ) => void
    openWebPage: (rawUrl: string) => void
}

export const useOpenDapp = (): UseOpenDappResult => {
    const { pushWebView } = useWebView()
    const toggle = useToggleDiscoverFavorite()

    const openDapp = useCallback(
        (
            dapp: DiscoverDapp,
            chain: Nullable<ChainId>,
            openedFrom: DappOpenedFrom,
        ) => {
            const url = toValidatedBrowserUrl(dapp.url)
            if (url === null) {
                logger.warn('Discover refused to open an invalid dApp URL', {
                    url: dapp.url,
                })
                return
            }
            track('dapp_open', { opened_from: openedFrom })
            // Most visited counts opens from Discover; non-favorites are ignored.
            useDiscoverFavoritesStore.getState().recordVisit(url)
            pushWebView({
                url,
                enablePeraConnect: true,
                favorite: {
                    initialIsFavorite: useDiscoverFavoritesStore
                        .getState()
                        .isFavorite(url),
                    onToggle: () => {
                        toggle({ ...dapp, url }, chain)
                    },
                },
            })
        },
        [pushWebView, toggle],
    )

    // DuckDuckGo and URL recents: no favorite hook.
    const openWebPage = useCallback(
        (rawUrl: string) => {
            const url = toValidatedBrowserUrl(rawUrl)
            if (url === null) {
                logger.warn(
                    'Discover refused to open an invalid web page URL',
                    {
                        url: rawUrl,
                    },
                )
                return
            }
            track('dapp_open', { opened_from: 'web_page' })
            pushWebView({ url, enablePeraConnect: true })
        },
        [pushWebView],
    )

    return { openDapp, openWebPage }
}
