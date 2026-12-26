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

import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DelegationTargetNotFoundError } from '@perawallet/wallet-core-accounts'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { config, deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import {
    getSignRequestDetailQueryKey,
    useSignRequestDetailQuery,
    type SignRequestStatus,
} from '@perawallet/wallet-core-multisig'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    DeviceProofError,
    SignerKeyMissingError,
    SubmissionError,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import { useNodeErrorMessage } from '@hooks/useNodeErrorMessage'
import { useLanguage } from '@hooks/useLanguage'
import { resolveErrorCopy } from '@i18n/resolveErrorCopy'
import { useSignRequestScope } from '../../hooks/useSignRequestScope'

export type UseSignRequestFailureResult = {
    /**
     * True while the request's current status is being re-read from the
     * backend. The caller shows a spinner instead of the copy below, so a
     * cosign rejected by an already-resolved request doesn't flash the
     * generic failure text and then correct itself.
     */
    isResolving: boolean
    /** Fully resolved, ready-to-render — never pass these through t() again. */
    title: string
    body: string
}

/**
 * Copy for a cosign that was rejected because the request had already been
 * resolved elsewhere. `failed` is deliberately absent: a request whose
 * broadcast genuinely failed is a failure, not "another signer got there
 * first", so it keeps the generic copy.
 */
const ALREADY_RESOLVED_COPY: Partial<
    Record<SignRequestStatus, { title: I18nKey; body: I18nKey }>
> = {
    confirmed: {
        title: i18nKey('multisig.already_resolved.confirmed.title'),
        body: i18nKey('multisig.already_resolved.confirmed.body'),
    },
    declined: {
        title: i18nKey('multisig.already_resolved.declined.title'),
        body: i18nKey('multisig.already_resolved.declined.body'),
    },
    expired: {
        title: i18nKey('multisig.already_resolved.expired.title'),
        body: i18nKey('multisig.already_resolved.expired.body'),
    },
}

/**
 * Resolves what to show when a sign request fails.
 *
 * The multisig case needs a round-trip: the backend rejects a cosign for an
 * already-resolved request without saying which of confirmed/declined/expired
 * applies, and the cosign transport flattens every failure into a generic
 * `TransportError` anyway. So on failure we re-read the request and key the
 * copy off its status.
 *
 * The re-read must be forced. The pending-signatures sheet polls this same
 * query every 5s, so under the global 60s staleTime the cached status is
 * fresh-but-wrong at exactly the moment another device finalizes the request.
 * Invalidating also refreshes the sheet's own observer, which is what drops
 * its Sign button once the terminal status lands.
 */
export const useSignRequestFailure = (
    request: SignRequest,
    error: Nullable<Error>,
): UseSignRequestFailureResult => {
    const { t } = useLanguage()
    const { getMessage } = useNodeErrorMessage()
    const scope = useSignRequestScope(request)
    const deviceId = useDeploymentDeviceID(deploymentOf(scope)) ?? ''
    const queryClient = useQueryClient()

    const cosignSignRequestId =
        error && request.sourceType === 'multisig-cosign'
            ? (request.signRequestId ?? null)
            : null

    // Keyed by request id rather than a plain boolean so a second failure for
    // a different request re-enters the resolving state instead of reusing the
    // previous verdict.
    const [settledSignRequestId, setSettledSignRequestId] =
        useState<Nullable<string>>(null)

    useEffect(() => {
        if (!cosignSignRequestId) return
        let isCancelled = false
        void queryClient
            .invalidateQueries({
                queryKey: getSignRequestDetailQueryKey(
                    scope,
                    cosignSignRequestId,
                ),
            })
            .finally(() => {
                if (!isCancelled) {
                    setSettledSignRequestId(cosignSignRequestId)
                }
            })
        return () => {
            isCancelled = true
        }
    }, [cosignSignRequestId, scope, queryClient])

    const { data: signRequest } = useSignRequestDetailQuery({
        scope,
        deviceId,
        signRequestId: cosignSignRequestId ?? '',
        enabled: cosignSignRequestId !== null && deviceId !== '',
    })

    const isResolving =
        cosignSignRequestId !== null &&
        settledSignRequestId !== cosignSignRequestId

    const alreadyResolved =
        !isResolving && signRequest
            ? ALREADY_RESOLVED_COPY[signRequest.status]
            : undefined

    if (alreadyResolved) {
        return {
            isResolving: false,
            title: t(alreadyResolved.title),
            body: t(alreadyResolved.body),
        }
    }

    // A classified submission failure already knows whether the transaction is
    // definitively rejected or merely unverified; the generic "signing failed"
    // copy below would assert failure for one that may be on chain. An account
    // that could not be confirmed has its own copy too.
    if (error instanceof SubmissionError || error instanceof DeviceProofError) {
        const { title, body } = resolveErrorCopy(
            error,
            t,
            undefined,
            getMessage,
        )
        // Debug builds still want the raw node message over the localized
        // copy, same as the generic path below.
        return {
            isResolving,
            title,
            body: config.debugEnabled && error.message ? error.message : body,
        }
    }

    return {
        isResolving,
        title: t('signing.signing_failed.title'),
        body: resolveFailureBody(t, error),
    }
}

const resolveFailureBody = (
    t: (key: string, params?: Record<string, string>) => string,
    error: Nullable<Error>,
): string => {
    if (config.debugEnabled && error?.message) return error.message

    // Backstop for a rekeyed-to-external sender that slipped past the up-front
    // gate (useSigningActionButtons) and failed at machine init — explain the
    // rekey state instead of the generic failure copy.
    if (error instanceof DelegationTargetNotFoundError) {
        return t('signing.cannot_sign.rekeyed_auth_missing_body', {
            authAddress: String(error.metadata.params?.authorityAddress ?? ''),
        })
    }
    if (error instanceof SignerKeyMissingError) {
        return t('signing.cannot_sign.signer_key_missing_body', {
            authAddress: String(error.metadata.params?.address ?? ''),
        })
    }

    return t('signing.signing_failed.body')
}
