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

import { useCallback, useMemo, useRef, useState } from 'react'
import { Linking } from 'react-native'
import {
    getIframeOrigins,
    getPeraServicesConfig,
} from '@perawallet/wallet-core-config'
import {
    chainAccountOf,
    type AccountBalances,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    getKnownAssetId,
    isNativeAssetId,
    useNativeAsset,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import {
    addressCodecs,
    isTestTierScope,
    type ChainMode,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useSelectedChainMode } from '@perawallet/wallet-core-chain-shared'
import { track, watchConsent } from '@perawallet/wallet-core-device'
import {
    broadcasterChainAdapters,
    isSignRequestPastApproval,
    isUnknownOutcomeError,
    useSigningRequest,
} from '@perawallet/wallet-core-signing'
import { sendFlowChainAdapters } from '@perawallet/wallet-core-transactions'
import {
    generateOrderedUniqueId,
    logger,
    type Optional,
    type Nullable,
    displayUnitsToBaseUnits,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useLanguage } from '@hooks/useLanguage'
import { submitFailureReasonOf } from '@utils/submitFailureReason'
import type WebView from 'react-native-webview'
import { Decimal } from 'decimal.js'
import {
    checkAskingPage,
    createUndeliveredReplyReporter,
    generateBridgeToken,
    hasValidBridgeToken,
    isTrustedWebviewOrigin,
    webViewScript,
    type WebViewScript,
    type WebviewMessageSecurity,
} from '@modules/webview'
import { sendBidaliEvent } from './bidali-events'
import { useGiftCardScope } from './useGiftCardScope'

// The one copy: web stamps it onto the iframe URL for the browser's content script.
export const BIDALI_PAYMENT_CURRENCIES: readonly string[] = [
    'algorand',
    'usdcalgorand',
]

type CurrencyInfo = {
    assetId: string
    decimals: number
}

const getCurrencyInfo = (
    protocol: string,
    scope: ChainScope,
    nativeAsset: PeraAsset,
): Nullable<CurrencyInfo> => {
    switch (protocol) {
        case 'algorand': {
            return {
                assetId: nativeAsset.assetId,
                decimals: nativeAsset.decimals,
            }
        }
        // The protocol name comes from the page. On mainnet the test one would
        // be paid with real USDC.
        case 'testusdcalgorand':
        case 'usdcalgorand': {
            if (
                protocol === 'testusdcalgorand' &&
                !isTestTierScope(getProvider().chains, scope)
            ) {
                return null
            }

            const assetId = getKnownAssetId('USDC', scope)
            if (assetId === null) return null

            return {
                assetId,
                decimals: nativeAsset.decimals, //USDC has same number of decimals as algo
            }
        }
        default: {
            return null
        }
    }
}

// Selects the balances object the Bidali provider surface embeds: the
// selected account's ALGO/USDC amounts, keyed by Bidali's currency protocol
// names. Exported so bidali-url.web.ts can stamp the identical
// shape onto the web iframe URL instead of duplicating this math.
export const computeBidaliBalances = (
    account: Optional<WalletAccount>,
    balances: AccountBalances,
    scope: ChainScope,
    chainMode: ChainMode,
): Record<string, string> => {
    const balance = balances.get(
        (account && chainAccountOf(account, scope.chainId)?.address) ?? '',
    )

    const algoBalance = balance?.assetBalances.find(a =>
        isNativeAssetId(scope.chainId, a.assetId),
    )?.amount
    // A null id (no known USDC on this network) simply never matches an
    // asset id here — the existing "user holds no USDC" path. No branch
    // needed.
    const usdcBalance = balance?.assetBalances.find(
        a => a.assetId === getKnownAssetId('USDC', scope),
    )?.amount

    // Bidali only has live and test catalogues; every developer mode uses the test one.
    const isLiveCatalogue = chainMode === 'live'
    return {
        algorand: algoBalance?.toString() ?? '0',
        [isLiveCatalogue ? 'usdcalgorand' : 'testusdcalgorand']:
            usdcBalance?.toString() ?? '0',
    }
}

const buildBidaliProviderJS = (
    apiKey: string,
    balances: Record<string, string>,
    trustedOrigins: string[],
    bridgeToken: string,
): WebViewScript => {
    return webViewScript`
        (function() {
            if (window.top !== window || !${trustedOrigins}.includes(window.location.origin)) return;
            function sendRPC(method, params) {
                if (!window.ReactNativeWebView) return;
                window.ReactNativeWebView.postMessage(JSON.stringify({
                    jsonrpc: '2.0',
                    method: method,
                    params: params,
                    token: ${bridgeToken},
                    id: 'bidali-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
                }));
            }

            window.bidaliProvider = {
                key: ${apiKey},
                name: 'perawallet',
                paymentCurrencies: ${BIDALI_PAYMENT_CURRENCIES},
                balances: ${balances},

                onPaymentRequest: function(req) {
                    if (req == null || typeof req !== 'object') return;
                    sendRPC('bidaliPaymentRequest', {
                        address: req.address,
                        amount: req.amount,
                        protocol: req.protocol || req.currencyProtocol,
                        extraId: req.extraId,
                        chargeId: req.chargeId,
                        description: req.description
                    });
                },

                openUrl: function(urlOrObj) {
                    var url = typeof urlOrObj === 'object' && urlOrObj !== null ? urlOrObj.url : urlOrObj;
                    if (typeof url !== 'string') return;
                    sendRPC('openUrl', { url: url });
                }
            };
        })();
        true;
    `
}

type BidaliRPCMessage = {
    jsonrpc: '2.0'
    method: string
    params?: Record<string, unknown>
    id: string
}

const isBidaliRPC = (data: unknown): data is BidaliRPCMessage => {
    if (data == null || typeof data !== 'object') return false
    const msg = data as Record<string, unknown>
    return (
        msg.jsonrpc === '2.0' &&
        typeof msg.method === 'string' &&
        typeof msg.id === 'string' &&
        msg.id.startsWith('bidali-')
    )
}

type UseBidaliTransportResult = {
    providerJS: WebViewScript
    handleMessage: (data: unknown, security: WebviewMessageSecurity) => void
    webviewRef: React.RefObject<Nullable<WebView>>
}

export const useBidaliTransport = (
    account: Optional<WalletAccount>,
    balances: AccountBalances,
): UseBidaliTransportResult => {
    const scope = useGiftCardScope(account)
    const chainMode = useSelectedChainMode(scope.chainId)
    const nativeAsset = useNativeAsset(scope)
    const { t } = useLanguage()
    const { addSignRequest } = useSigningRequest()
    const webviewRef = useRef<Nullable<WebView>>(null)
    const [bridgeToken] = useState(generateBridgeToken)
    const bidaliBaseUrl = getPeraServicesConfig(scope).bidaliBaseUrl
    const trustedOrigins = useMemo(
        () => getIframeOrigins(bidaliBaseUrl),
        [bidaliBaseUrl],
    )

    const providerJS = useMemo(() => {
        return buildBidaliProviderJS(
            getPeraServicesConfig(scope).bidaliApiKey,
            computeBidaliBalances(account, balances, scope, chainMode),
            trustedOrigins,
            bridgeToken,
        )
    }, [chainMode, account, balances, scope, trustedOrigins, bridgeToken])

    // Once per visit: the page can repeat a bad request without limit.
    const hasReportedInvalidRef = useRef(false)
    const reportInvalid = useCallback(() => {
        if (hasReportedInvalidRef.current) return
        hasReportedInvalidRef.current = true
        track('gift_card_fail', { reason: 'invalid' })
    }, [])

    // Nothing was paid, so a checkout that misses this needs no notice.
    const tellCancelled = useCallback(
        (security: WebviewMessageSecurity) =>
            sendBidaliEvent(webviewRef, 'paymentCancelled', security).catch(
                (error: unknown) => {
                    logger.warn('Bidali: payment event not sent', { error })
                },
            ),
        [],
    )

    const handlePaymentRequest = useCallback(
        async (
            params: Record<string, unknown>,
            security: WebviewMessageSecurity,
        ) => {
            const { address, amount, protocol, extraId } = params

            const sender = account
                ? chainAccountOf(account, scope.chainId)?.address
                : undefined
            if (!sender) {
                logger.warn('Bidali: no selected account')
                return
            }

            if (
                typeof address !== 'string' ||
                !addressCodecs.get(scope.chainId).isValid(address) ||
                typeof amount !== 'string' ||
                typeof protocol !== 'string'
            ) {
                logger.warn('Bidali: invalid param', {
                    amount,
                    protocol,
                    address,
                })
                reportInvalid()
                return
            }
            let numericAmount: Decimal
            try {
                numericAmount = new Decimal(amount)
            } catch {
                logger.warn('Bidali: invalid amount', { amount })
                reportInvalid()
                return
            }
            if (
                !numericAmount.isFinite() ||
                numericAmount.isNegative() ||
                numericAmount.isZero()
            ) {
                logger.warn('Bidali: invalid amount', { amount })
                reportInvalid()
                return
            }

            const currencyInfo = getCurrencyInfo(protocol, scope, nativeAsset)
            if (!currencyInfo) {
                logger.warn('Bidali: unsupported protocol', { protocol })
                reportInvalid()
                return
            }

            const note =
                typeof extraId === 'string' && extraId.length > 0
                    ? extraId
                    : undefined

            const baseAmount = BigInt(
                displayUnitsToBaseUnits(amount, currencyInfo.decimals).toFixed(
                    0,
                ),
            )

            const hasConsentHeld = watchConsent()
            try {
                const txs = await sendFlowChainAdapters
                    .get(scope.chainId)
                    .buildTransferTxs({
                        scope,
                        sender,
                        receiver: address,
                        assetId: currencyInfo.assetId,
                        amount: baseAmount,
                        note,
                        allowFeeReview: true,
                    })

                const requestId = generateOrderedUniqueId()
                const report = createUndeliveredReplyReporter()

                addSignRequest({
                    id: requestId,
                    type: 'transactions',
                    transport: 'network',
                    sourceType: 'gift-card',
                    txs,
                    sourceMetadata: {
                        name: t('giftCard.signing.source_name'),
                        description: t('giftCard.signing.source_description'),
                        url: getPeraServicesConfig(scope).bidaliBaseUrl,
                    },
                    // Reports are not awaited: a receipt can take seconds.
                    approve: async () => {
                        void report(
                            'paymentSent',
                            sendBidaliEvent(
                                webviewRef,
                                'paymentSent',
                                security,
                            ),
                            requestId,
                        )
                    },
                    reject: async () => {
                        void tellCancelled(security)
                    },
                    error: async error => {
                        if (!isUnknownOutcomeError(error)) {
                            // A request that fails validation was never
                            // approved, so there is no payment to speak of.
                            if (!isSignRequestPastApproval(requestId)) {
                                void tellCancelled(security)
                                return
                            }
                            void report(
                                'paymentFailed',
                                sendBidaliEvent(
                                    webviewRef,
                                    'paymentCancelled',
                                    security,
                                ),
                                requestId,
                            )
                            return
                        }
                        // The checkout stays open: told it was cancelled, it
                        // could take a second payment while this one lands.
                        if (error.txIds.length > 0) {
                            try {
                                await broadcasterChainAdapters
                                    .get(scope.chainId)
                                    .waitForConfirmation(scope, error.txIds)
                                void report(
                                    'paymentSent',
                                    sendBidaliEvent(
                                        webviewRef,
                                        'paymentSent',
                                        security,
                                    ),
                                    requestId,
                                )
                                return
                            } catch (cause) {
                                logger.warn('Bidali: payment not confirmed', {
                                    error: cause,
                                })
                            }
                        }
                        void report(
                            'paymentUnknown',
                            checkAskingPage(webviewRef.current, security),
                            requestId,
                        )
                    },
                })
                if (hasConsentHeld()) {
                    track('gift_card_confirm', { chain_id: scope.chainId })
                }
            } catch (e) {
                if (hasConsentHeld()) {
                    track('gift_card_fail', {
                        reason: submitFailureReasonOf(e),
                    })
                }
                logger.error('Bidali: failed to build transaction', {
                    error: e,
                })
                void tellCancelled(security)
            }
        },
        [
            account,
            nativeAsset,
            addSignRequest,
            t,
            scope,
            reportInvalid,
            tellCancelled,
        ],
    )

    const handleOpenUrl = useCallback((params: Record<string, unknown>) => {
        const { url } = params

        if (
            typeof url !== 'string' ||
            url.length === 0 ||
            (!url.startsWith('https://') && !url.startsWith('http://'))
        ) {
            logger.warn('Bidali: invalid url parameter', { url })
            return
        }

        // oxlint-disable-next-line pera/no-unvalidated-open-url -- http(s) check above
        void Linking.openURL(url)
    }, [])

    const handleMessage = useCallback(
        (data: unknown, security: WebviewMessageSecurity) => {
            if (!isBidaliRPC(data)) return
            const isAuthenticated =
                security.isAuthenticatedFrame === true ||
                hasValidBridgeToken(data, bridgeToken)
            // Some Android bridges report the top page URL for every frame.
            if (
                !isAuthenticated ||
                !isTrustedWebviewOrigin(
                    security.sourceUrl ?? '',
                    trustedOrigins,
                )
            ) {
                logger.warn(
                    'Bidali: dropped message without trusted main-frame provenance',
                    {
                        method: data.method,
                    },
                )
                return
            }

            const { method, params } = data

            if (!params) {
                logger.warn('Bidali: message missing params', { method })
                return
            }

            switch (method) {
                case 'bidaliPaymentRequest': {
                    void handlePaymentRequest(params, security)
                    break
                }
                case 'openUrl': {
                    handleOpenUrl(params)
                    break
                }
                default: {
                    logger.warn('Bidali: unknown method', { method })
                }
            }
        },
        [handlePaymentRequest, handleOpenUrl, trustedOrigins, bridgeToken],
    )

    return { providerJS, handleMessage, webviewRef }
}
