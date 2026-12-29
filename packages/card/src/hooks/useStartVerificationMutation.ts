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

import { useEffect, useRef } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { startRegisterVerification } from '../api/onboarding'
import { fetchVerificationSession } from '../api/user'
import type { KycSession } from '../models'
import { hasCardSession } from '../session'
import { toCardMutationResult, type CardMutationResult } from './types'

export type StartVerificationParams = {
    /** From email/verify; only the pre-auth start needs it. */
    onboardingId: Nullable<string>
    /** Called once if Baanx is still preparing the link, which can take minutes. */
    onPending?: () => void
}

export type UseStartVerificationMutationResult = CardMutationResult<
    StartVerificationParams,
    KycSession
>

/**
 * Starts KYC and returns the hosted session URL for the caller to open. A user
 * who already has a card session (Baanx creates the account at the address
 * step) starts it through the authenticated endpoint instead of the pre-auth
 * one. Either endpoint may hold the link back for minutes; unmounting stops
 * that wait.
 */
export const useStartVerificationMutation = (
    scope: ChainScope,
): UseStartVerificationMutationResult => {
    const abortRef = useRef<Nullable<AbortController>>(null)
    useEffect(() => () => abortRef.current?.abort(), [])

    const mutation = useMutation<KycSession, Error, StartVerificationParams>({
        mutationFn: ({ onboardingId, onPending }) => {
            abortRef.current?.abort()
            const controller = new AbortController()
            abortRef.current = controller
            const { signal } = controller
            if (hasCardSession(scope)) {
                return fetchVerificationSession({ scope, signal, onPending })
            }
            if (onboardingId === null) {
                throw new Error('Starting KYC needs an onboarding id')
            }
            return startRegisterVerification({
                onboardingId,
                scope,
                signal,
                onPending,
            })
        },
        throwOnError: false,
    })

    return toCardMutationResult(mutation)
}
