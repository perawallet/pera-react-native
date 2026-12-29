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
import { Linking } from 'react-native'
import {
    generateOrderedUniqueId,
    logger,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { getUniversalLinkPath } from '@perawallet/wallet-core-deeplinks'
import { isSiteOfDapp, toSiteHost } from '@perawallet/wallet-core-site-safety'
import { routeCapabilities } from '@routes/capabilities'
import { useBottomSheet } from '@modules/bottom-sheet'
import { toValidatedBrowserUrl, useWebView } from '@modules/webview'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { OpenSiteContent } from '../components/OpenSiteContent'

const PERA_DOMAIN = 'perawallet.app'

/** The url rebuilt around the host that is checked and shown, or null to refuse it. */
const toCanonicalUrl = (raw: string): Nullable<string> => {
    const validated = toValidatedBrowserUrl(raw)
    const host = toSiteHost(validated)?.ascii
    if (!validated || !host) return null
    const { port, pathname, search, hash } = new URL(validated)
    const url = `https://${host}${port ? `:${port}` : ''}${pathname}${search}${hash}`
    // The page would hand such a link back to the app as Pera's own.
    return getUniversalLinkPath(url)?.startsWith('/qr/') ? null : url
}

export type BrowserDeeplinkHandler = (params: {
    url: string
    sourceUrl: string
    onError?: () => void
}) => boolean

/**
 * Shared handler for INTERNAL_BROWSER and DISCOVER_BROWSER deeplinks. Only
 * Pera's own sites open at once, whatever the link's source; any other site is
 * named and confirmed first. Returns false if the URL was blocked (caller should
 * bail before logging "handled successfully"), and does not wait for the answer.
 */
export const useBrowserDeeplink = (): BrowserDeeplinkHandler => {
    const { pushWebView } = useWebView()
    const { errorToast } = useToast()
    const { t } = useLanguage()
    const { request } = useBottomSheet()

    return useCallback(
        ({ url, sourceUrl, onError }) => {
            const validatedUrl = toValidatedBrowserUrl(toCanonicalUrl(url))
            const host = toSiteHost(validatedUrl)?.ascii
            if (!validatedUrl || !host) {
                logger.warn('Blocked deeplink WebView push for unsafe URL', {
                    url,
                    sourceUrl,
                })
                errorToast(
                    t('errors.deeplink.invalid_url_title'),
                    t('errors.deeplink.invalid_url_body'),
                )
                onError?.()
                return false
            }
            const open = () => {
                if (!routeCapabilities.inAppWebView) {
                    // Capability contract (capabilities-types.ts): off ⇒
                    // Linking.openURL. On web nothing mounts the webview stack,
                    // so pushWebView would silently no-op.
                    void Linking.openURL(validatedUrl)
                    return
                }
                pushWebView({
                    id: generateOrderedUniqueId(),
                    url: validatedUrl,
                })
            }
            if (isSiteOfDapp(validatedUrl, PERA_DOMAIN)) {
                open()
                return true
            }
            void request<boolean>({
                contents: (
                    <OpenSiteContent
                        url={validatedUrl}
                        host={host}
                    />
                ),
                options: { size: 'auto', enablePanDownToClose: true },
            }).then(isConfirmed => {
                if (isConfirmed) open()
            })
            return true
        },
        [errorToast, pushWebView, request, t],
    )
}
