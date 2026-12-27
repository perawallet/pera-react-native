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
    type SignRequest,
    useLastSigningEvent,
    useSigningPipeline,
    useSigningRequest,
    type SigningLifecycleEvent,
} from '@perawallet/wallet-core-signing'
import { EmptyView } from '@components/EmptyView'
import { LoadingView } from '@components/LoadingView'
import { useLanguage } from '@hooks/useLanguage'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import { useNavigationDocumentTitle } from '@hooks/useNavigationDocumentTitle'
import { getNavigationTheme } from '@theme/theme'
import { SigningRoutes } from '../../routes/SigningRoutes'
import {
    NavigationContainer,
    NavigationIndependentTree,
} from '@react-navigation/native'
import { PWButton, PWTouchableIcon, PWView } from '@components/core'
import { BaseErrorBoundary } from '@components/BaseErrorBoundary'
import { ErrorCategory } from '@perawallet/wallet-core-shared'
import { SiteSafetyGate } from '@modules/site-safety'
import { useSignRequestFailure } from './useSignRequestFailure'
import { useSignRequestSiteSafety } from './useSignRequestSiteSafety'
import { useStyles } from './styles'
import { SignRequestErrorFallback } from './SignRequestErrorFallback'

export type SignRequestViewProps = {
    request: SignRequest
}

export const SignRequestView = ({ request }: SignRequestViewProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const isDarkMode = useIsDarkMode()
    const documentTitle = useNavigationDocumentTitle()
    const { removeSignRequest, rejectRequest } = useSigningRequest()
    const siteSafety = useSignRequestSiteSafety(request)
    const { resolved } = useSigningPipeline()
    const failedEvent = useLastSigningEvent(
        (e): e is Extract<SigningLifecycleEvent, { type: 'failed' }> =>
            e.type === 'failed',
        request.id,
    )
    const failure = useSignRequestFailure(request, failedEvent?.error ?? null)

    const isSupported =
        request.type === 'transactions' ||
        request.type === 'arbitrary-data' ||
        request.type === 'auth-data' ||
        request.type === 'message'

    if (!isSupported) {
        return (
            <EmptyView
                title={t('signing.unknown_request_type.title')}
                body={t('signing.unknown_request_type.body')}
            />
        )
    }

    // Render-time error boundaries don't catch the XState actor's async
    // failures, so we key off the most-recent `failed` event for this
    // request (retained per-request-id by the signing event bus) to swap
    // the signing routes for an inline error view. Dismiss stops the actor.
    if (failedEvent) {
        // WalletConnect requests surface failures through the WC error
        // bottom sheet (driven by the request's `error` callback), and the
        // callback also dismisses the sign request. Don't double-show the
        // full-screen failed view here — render nothing while the queue
        // settles.
        if (resolved?.source.kind === 'walletconnect') {
            return null
        }

        const handleDismiss = () => {
            removeSignRequest(request)
        }
        return (
            <EmptyView
                title={failure.title}
                body={failure.body}
                style={styles.errorView}
                isLoading={failure.isResolving}
                loadingView={
                    <PWView style={styles.errorView}>
                        <LoadingView
                            variant='circle'
                            size='lg'
                        />
                    </PWView>
                }
                button={
                    <PWButton
                        title={t('common.done')}
                        variant='primary'
                        onPress={handleDismiss}
                        testID='sign_request_failure_done'
                    />
                }
            />
        )
    }

    const isMultisigCosign = resolved?.source.kind === 'multisig-cosign'
    const handleClose = () => {
        removeSignRequest(request)
    }

    return (
        <BaseErrorBoundary
            t={t}
            category={ErrorCategory.BLOCKCHAIN}
            fallback={(error, reset) => (
                <SignRequestErrorFallback
                    error={error}
                    reset={reset}
                    onDismiss={() => removeSignRequest(request)}
                />
            )}
        >
            <PWView
                style={styles.container}
                testID='sign-request-view'
            >
                <SiteSafetyGate
                    gate={siteSafety}
                    onReject={() => rejectRequest(request)}
                >
                    <NavigationIndependentTree>
                        {/* Theme the container so React Navigation's DefaultTheme
                        grey background (rgb(242,242,242)) doesn't paint the
                        signing scene — same fix as the send/receive sheets. */}
                        <NavigationContainer
                            documentTitle={documentTitle}
                            theme={getNavigationTheme(
                                isDarkMode ? 'dark' : 'light',
                            )}
                        >
                            <SigningRoutes />
                        </NavigationContainer>
                    </NavigationIndependentTree>
                    {isMultisigCosign && (
                        <PWTouchableIcon
                            name='cross'
                            size='md'
                            variant='primary'
                            onPress={handleClose}
                            containerStyle={styles.closeButton}
                            testID='multisig_cosign_close_button'
                            accessibilityLabel={t('common.close.label')}
                        />
                    )}
                </SiteSafetyGate>
            </PWView>
        </BaseErrorBoundary>
    )
}
