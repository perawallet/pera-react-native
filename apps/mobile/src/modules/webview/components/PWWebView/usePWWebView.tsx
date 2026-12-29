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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import {
    WebView,
    type WebViewMessageEvent,
    type WebViewProps,
} from 'react-native-webview'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTheme } from '@rneui/themed'
import type {
    WebViewErrorEvent,
    WebViewHttpErrorEvent,
    WebViewNativeEvent,
    WebViewNavigationEvent,
} from 'react-native-webview/lib/WebViewTypes'
import {
    baseJS,
    peraConnectJS,
    peraMobileInterfaceJS,
} from './injected-scripts'
import { useEip1193Bridge } from './useEip1193Bridge'
import { useStyles } from './styles'
import {
    useContextFingerprints,
    usePeraWebviewInterface,
} from '@modules/webview/hooks'
import {
    generateBridgeToken,
    hasValidBridgeToken,
    isTrustedWebviewOrigin,
    toValidatedBrowserUrl,
    type WebviewMessageSecurity,
} from '@modules/webview/hooks/handlers'
import { useNotifyWebViewOnContextChange } from '@modules/webview/hooks/useNotifyWebViewOnContextChange'
import { useWebViewSuspension } from '@modules/webview/hooks/webViewSuspension'
import {
    joinWebViewScripts,
    webViewScript,
    type WebViewScript,
} from '../../utils/webViewScript'
import { claimReplyReceipt } from '../../utils/replyReceipts'
import { useWebViewNavigationGuard } from './useWebViewNavigationGuard'
import { useWebViewMessageSecurity } from './useWebViewMessageSecurity'
import { usePWWebViewLoadState } from './usePWWebViewLoadState'
import { useBlurWebViewWhenCovered } from './useBlurWebViewWhenCovered'
import { PWView } from '@components/core'
import { LoadingView } from '@components/LoadingView'
import {
    isSameOrigin,
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { toLoadableUrl } from './toLoadableUrl'
import { WebViewErrorOverlay } from './WebViewErrorOverlay'
import { getWebViewUserAgent } from './getWebViewUserAgent'
import { HARDENED_WEBVIEW_PROPS } from './hardenedWebViewProps'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import { useLanguage } from '@hooks/useLanguage'
import { useWebViewStore, type WebViewFavorite } from '../../hooks'
import { usePeraProvider } from '@perawallet/wallet-extension-provider'
import { config } from '@perawallet/wallet-core-config'

export type PWWebViewProps = {
    url: string
    enablePeraConnect: boolean
    requestId?: string
    showControls?: boolean
    // Gates the bottom back/forward/home bar independently of showControls (which
    // also drives the top close/reload bar). Defaults to true; set false for
    // single-page-app hosts (e.g. Bidali) where the WebView history-based
    // navigation the bar relies on never tracks in-app routing.
    showFooterBar?: boolean
    // For a host WebView that renders no controls of its own: open navigations
    // that leave `url`'s origin in the in-app browser (which has back/close)
    // instead of loading them in place, where the user would be stranded.
    openExternalLinksInBrowser?: boolean
    onClose?: () => void
    onBack?: () => void
    inBottomSheet?: boolean
    customJavaScript?: WebViewScript
    // Untokened: the caller must authenticate the posting frame itself.
    onCustomMessage?: (data: unknown, security: WebviewMessageSecurity) => void
    webviewRef?: React.RefObject<Nullable<WebView>>
    favorite?: WebViewFavorite
} & WebViewProps

const updateTheme = (mode: 'light' | 'dark'): WebViewScript =>
    webViewScript`updateTheme?.(${mode === 'dark' ? 'dark-theme' : 'light-theme'});`

export type UsePWWebViewResult = {
    title: string
    /** Empty while a navigation to another origin may or may not have replaced the page. */
    pageUrl: string
    onCloseRequested: () => void
    loadState: ReturnType<typeof usePWWebViewLoadState>
    renderWebView: () => React.ReactElement
    /** The page must not be rendered: its site data is being cleared. */
    isSuspended: boolean
    showControls: boolean
    showFooterBar: boolean
    favorite: Optional<WebViewFavorite>
    webview: React.RefObject<Nullable<WebView>>
    homeUrl: string
    navigationState: Optional<WebViewNativeEvent>
    bottomInset: number
}

export const usePWWebView = (props: PWWebViewProps): UsePWWebViewResult => {
    const {
        url,
        enablePeraConnect,
        requestId,
        showControls = false,
        showFooterBar = true,
        openExternalLinksInBrowser = false,
        onClose,
        onBack,
        inBottomSheet = false,
        customJavaScript,
        onCustomMessage,
        webviewRef,
        favorite,
        ...rest
    } = props
    const insets = useSafeAreaInsets()
    const isSuspended = useWebViewSuspension()
    // A bottom sheet supplies no bottom inset of its own, so the footer must
    // clear the home indicator / system nav bar itself. Outside a sheet the
    // host screen handles insets, so keep it 0 to avoid double-insetting.
    const footerBottomInset = inBottomSheet ? insets.bottom : 0
    const styles = useStyles({ bottomInset: footerBottomInset })
    const { theme } = useTheme()
    const removeWebView = useWebViewStore(state => state.removeWebView)
    const pushWebView = useWebViewStore(state => state.pushWebView)
    const internalRef = useRef<WebView>(null)
    const webview = webviewRef ?? internalRef
    // Per-mount secret stamped onto bridge messages by the main-frame-only
    // injected script; native drops messages without it (subframe-forged).
    const bridgeToken = useRef(generateBridgeToken()).current
    const eip1193 = useEip1193Bridge({
        webview,
        bridgeToken,
        isEnabled: enablePeraConnect,
    })
    const [title, setTitle] = useState('')
    const [navigationState, setNavigationState] = useState<WebViewNativeEvent>()
    const isDarkMode = useIsDarkMode()
    const { t } = useLanguage()
    const contextFingerprints = useContextFingerprints()

    // Normalize before loading: a scheme-less url (e.g. a bare host typed into
    // the Discover URL bar) is otherwise resolved by WKWebView as a bundle-
    // relative path and never loads. Trust/origin checks below still run on the
    // live navigation url, so this only affects the initial load target.
    const loadableUrl = toLoadableUrl(url)

    // The URL of the latest navigation event, which may name a page that never
    // replaces this one.
    const [currentUrl, setCurrentUrl] = useState(url)

    // Empty on iOS from a navigation to another origin until a page finishes.
    const [committedUrl, setCommittedUrl] = useState(url)

    // No event says that a navigation was abandoned, so while the two disagree
    // either page may be on screen: the title bar names neither and the page is
    // trusted as neither.
    const pageUrl =
        currentUrl === committedUrl || isSameOrigin(currentUrl, committedUrl)
            ? committedUrl
            : ''

    const isSecure = useMemo(
        () => isTrustedWebviewOrigin(pageUrl, [config.discoverBaseUrl]),
        [pageUrl],
    )

    const { trackNavigation, trackPage, resolveMessageSecurity } =
        useWebViewMessageSecurity(loadableUrl)

    useEffect(() => {
        trackPage(pageUrl)
    }, [trackPage, pageUrl])

    useBlurWebViewWhenCovered(webview, requestId)

    useNotifyWebViewOnContextChange(
        webview,
        enablePeraConnect ? contextFingerprints : undefined,
        isSecure,
    )

    const provider = usePeraProvider()
    const deviceInfo = provider.deviceInfo

    // Append the Pera identifier to the WebView's default browser UA rather
    // than replacing it: a bare non-browser UA (no Mozilla token) makes some
    // dApp CDNs/bot filters serve 404. The API User-Agent header
    // (useAppBootstrap) is separate and unaffected. Trust is decided once from
    // the initial load target, not per navigation: WKWebView reads
    // applicationNameForUserAgent only at WebView creation, so it cannot
    // follow an in-place navigation across the trust boundary (dapps opened
    // from Discover get their own PWWebView, so they load with the coarse UA).
    const applicationNameForUserAgent = useMemo(
        () =>
            getWebViewUserAgent(
                deviceInfo,
                isTrustedWebviewOrigin(loadableUrl, [config.discoverBaseUrl]),
            ),
        [deviceInfo, loadableUrl],
    )

    const onCloseRequested = useCallback(() => {
        if (!requestId) {
            onClose?.()
            return
        }
        removeWebView(requestId)
    }, [onClose, requestId, removeWebView])

    const mobileInterface = usePeraWebviewInterface(
        webview.current,
        isSecure,
        onCloseRequested,
        onBack,
    )

    const externalNavigation = useMemo(
        () =>
            openExternalLinksInBrowser
                ? {
                      hostUrl: loadableUrl,
                      onExternalNavigation: (target: string) => {
                          const url = toValidatedBrowserUrl(target)
                          if (url) pushWebView({ url })
                      },
                  }
                : undefined,
        [openExternalLinksInBrowser, loadableUrl, pushWebView],
    )

    const { onShouldStartLoadWithRequest } = useWebViewNavigationGuard({
        isTrustedOrigin: isSecure,
        pageUrl: committedUrl,
        webviewRef: webview,
        externalNavigation,
    })

    const handleEvent = useCallback(
        (event: WebViewMessageEvent) => {
            const dataString = event.nativeEvent.data
            if (!dataString) {
                return
            }

            let data: unknown
            try {
                data = JSON.parse(dataString)
            } catch {
                return
            }

            // Ahead of the token check: a receipt carries its own one-time
            // value, and is nothing a handler should see.
            if (claimReplyReceipt(data)) {
                return
            }

            if (onCustomMessage) {
                onCustomMessage(data, resolveMessageSecurity(event))
                return
            }

            if (!enablePeraConnect) {
                return
            }

            // Main-frame-only gate: the bridge API is injected into the main
            // frame only and stamps each message with this webview's token. A
            // message lacking the matching token originated from a subframe
            // (or was forged) and must not reach the bridge.
            if (!hasValidBridgeToken(data, bridgeToken)) {
                logger.warn(
                    'WebView: dropped bridge message with missing/invalid token',
                )
                return
            }

            // Answered by the dApp transport, which reads the posting frame's
            // origin itself; it never reaches the Pera bridge.
            if (eip1193.handleMessage(data, resolveMessageSecurity(event))) {
                return
            }
            logger.debug('WebView: Received onMessage event', {
                data,
            })
            // Trust is decided against this message's own originating URL —
            // never the React-state snapshot, which a message racing a
            // navigation would beat to the update.
            mobileInterface.handleMessage(
                data as Parameters<typeof mobileInterface.handleMessage>[0],
                resolveMessageSecurity(event),
            )
        },
        [
            onCustomMessage,
            enablePeraConnect,
            mobileInterface,
            bridgeToken,
            resolveMessageSecurity,
            eip1193,
        ],
    )

    const navigationStateChange = useCallback(
        (navState: WebViewNativeEvent) => {
            logger.debug('WebView: Navigation state change', { navState })
            setNavigationState(navState)
            if (navState.url) {
                trackNavigation(navState.url)
                eip1193.trackNavigation(navState.url)
                setCurrentUrl(navState.url)
                // iOS reports no commit, so only a finish can name the page
                // again. Android reports commits but its late finishes would
                // clear the host with nothing to restore it.
                if (Platform.OS !== 'android') {
                    setCommittedUrl(previous =>
                        previous === navState.url ||
                        isSameOrigin(previous, navState.url)
                            ? previous
                            : '',
                    )
                }
            }
        },
        [trackNavigation, eip1193],
    )

    const reload = useCallback(() => {
        webview.current?.reload()
        // webview is a ref (stable); a ref is not a valid dependency.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const loadState = usePWWebViewLoadState({ onReload: reload })

    const verifyLoad = useCallback((event: WebViewNavigationEvent) => {
        logger.debug('WebView: Loading', {
            url: event.nativeEvent.url,
            isSecure,
        })
        // Android sends this from doUpdateVisitedHistory, which follows the
        // commit; iOS sends it before the navigation is even allowed.
        if (Platform.OS === 'android' && event.nativeEvent.url) {
            setCommittedUrl(event.nativeEvent.url)
        }
        loadState.handleLoadStart()
        // isSecure is only debug-logged here; loadState handlers are
        // stable useCallbacks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const loadCompleted = useCallback((event: WebViewNavigationEvent) => {
        logger.debug('WebView: Title', { title: event.nativeEvent.title })
        setTitle(event.nativeEvent.title)
        // Android also finishes aborted navigations. iOS also sends this for
        // history.pushState, naming any navigation still in progress, and only
        // `loading` tells that apart.
        if (
            Platform.OS !== 'android' &&
            event.nativeEvent.url &&
            !event.nativeEvent.loading
        ) {
            setCommittedUrl(event.nativeEvent.url)
        }
        loadState.handleLoadEnd()
        loadState.handleDocumentLoaded(event.nativeEvent.url)
        // loadState handlers are stable useCallbacks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Load failures surface through the in-view error/offline pages, not
    // toasts: `onError` fires PER FAILED SUBRESOURCE, so an offline page
    // load used to storm the global notifier with hardcoded-English
    // "Failed to load resource" toasts carrying raw URLs.
    const handleLoadError = useCallback(
        (event: WebViewErrorEvent) => {
            loadState.handleLoadEnd()
            logger.warn('WebView: load error', {
                url: event.nativeEvent.url,
                code: event.nativeEvent.code,
                description: event.nativeEvent.description,
            })
        },
        // loadState handlers are stable useCallbacks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    )

    // react-native-webview's renderError covers network failures only; a 5xx
    // still renders the server's own error page unless we cover it.
    const handleHttpError = useCallback(
        (event: WebViewHttpErrorEvent) => {
            logger.warn('WebView: http error', {
                url: event.nativeEvent.url,
                statusCode: event.nativeEvent.statusCode,
                description: event.nativeEvent.description,
            })
            loadState.handleHttpError({
                url: event.nativeEvent.url,
                statusCode: event.nativeEvent.statusCode,
            })
        },
        // loadState handlers are stable useCallbacks.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    )

    // Installed before the page runs any script: @perawallet/connect calls
    // window.open('perawallet-wc://…') on connect, possibly before document-end
    // injection, and WKWebView drops it unless the hook is in place. Interface
    // before connect: peraConnectJS's processModals() needs window.peraRPC.
    // `true;` keeps iOS from choking on a non-serializable eval result.
    // Undefined, never '', without Pera Connect: iOS would install an empty
    // user script.
    const preLoadJS = useMemo(
        () =>
            enablePeraConnect
                ? joinWebViewScripts(
                      peraMobileInterfaceJS(bridgeToken),
                      peraConnectJS,
                      eip1193.injectedScript,
                      webViewScript`true;`,
                  )
                : undefined,
        [enablePeraConnect, bridgeToken, eip1193.injectedScript],
    )

    // The connect/interface scripts run again at document end because
    // before-content-loaded injection is unreliable on some Android versions;
    // their idempotency guards make the second pass a no-op. baseJS,
    // customJavaScript and updateTheme need the DOM, so they run here only.
    const jsToLoad = useMemo(
        () =>
            joinWebViewScripts(
                baseJS,
                enablePeraConnect
                    ? peraMobileInterfaceJS(bridgeToken)
                    : undefined,
                enablePeraConnect ? peraConnectJS : undefined,
                eip1193.injectedScript,
                customJavaScript,
                updateTheme(theme.mode),
            ),
        [
            enablePeraConnect,
            customJavaScript,
            theme.mode,
            bridgeToken,
            eip1193.injectedScript,
        ],
    )

    const renderWebView = useCallback(() => {
        return (
            <WebView
                ref={webview}
                // Safe defaults a caller may still override: third-party
                // payment pages (Bidali, onramp) can need cookies or a mixed
                // content mode to complete a redirect/3DS handoff.
                thirdPartyCookiesEnabled={false}
                mixedContentMode='never'
                {...rest}
                // oxlint-disable-next-line pera/no-unvalidated-open-url -- the url prop is checked at each <PWWebView> by this rule
                source={{
                    uri: loadableUrl,
                }}
                // Route EVERY scheme through onShouldStartLoadWithRequest — the
                // default http(s) whitelist hands custom-scheme URLs straight to
                // the OS before the guard runs, bypassing the origin check. With
                // '*' the guard is the sole decision point.
                // oxlint-disable-next-line pera/no-unvalidated-open-url -- the navigation guard decides every scheme (see above)
                originWhitelist={['*']}
                style={styles.webview}
                renderLoading={() => (
                    <PWView style={styles.absoluteFill}>
                        <LoadingView
                            variant='circle'
                            size='lg'
                        />
                    </PWView>
                )}
                renderError={() => (
                    <WebViewErrorOverlay
                        title={t('common.webview.failed_title')}
                        body={t('common.webview.failed_body')}
                        onRetry={reload}
                    />
                )}
                containerStyle={styles.container}
                startInLoadingState
                onMessage={handleEvent}
                webviewDebuggingEnabled={config.debugEnabled}
                pullToRefreshEnabled={true}
                injectedJavaScript={jsToLoad}
                // Deliberately NOT setting
                // injectedJavaScriptBeforeContentLoadedForMainFrameOnly: its
                // `true` default is load-bearing for the bridge-token model
                // (the token must stay unreadable from subframes).
                injectedJavaScriptBeforeContentLoaded={preLoadJS}
                setSupportMultipleWindows={false}
                {...HARDENED_WEBVIEW_PROPS}
                applicationNameForUserAgent={applicationNameForUserAgent}
                forceDarkOn={isDarkMode}
                onLoadStart={verifyLoad}
                onLoad={loadCompleted}
                onError={handleLoadError}
                onHttpError={handleHttpError}
                dataDetectorTypes={[]}
                onNavigationStateChange={navigationStateChange}
                onShouldStartLoadWithRequest={
                    rest.onShouldStartLoadWithRequest ??
                    onShouldStartLoadWithRequest
                }
                nestedScrollEnabled
            />
        )
    }, [
        reload,
        handleEvent,
        verifyLoad,
        loadCompleted,
        handleLoadError,
        handleHttpError,
        navigationStateChange,
        onShouldStartLoadWithRequest,
        isDarkMode,
        applicationNameForUserAgent,
        jsToLoad,
        preLoadJS,
        rest,
        styles.container,
        styles.webview,
        webview,
        styles.absoluteFill,
        t,
        loadableUrl,
    ])

    return {
        title,
        pageUrl,
        onCloseRequested,
        loadState,
        renderWebView,
        isSuspended,
        showControls,
        showFooterBar,
        favorite,
        webview,
        homeUrl: loadableUrl,
        navigationState,
        bottomInset: footerBottomInset,
    }
}
