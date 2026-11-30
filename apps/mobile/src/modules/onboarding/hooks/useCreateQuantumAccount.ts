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

import { useCallback, useRef, useState } from 'react'
import {
    keyKindOptionsOf,
    postQuantumKeyKindOf,
    useCreateAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { deferToNextCycle } from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCapability } from '@hooks/useCapability'
import { useErrorToast } from '@hooks/useErrorToast'
import { useIsMounted } from '@hooks/useIsMounted'
import { useLanguage } from '@hooks/useLanguage'
import type { PostCreateReturnTarget } from '../routes/types'
import { trackChainOnboardingEvent } from '../utils'

export type UseCreateQuantumAccountParams = {
    chainId: ChainId
    /** Where naming the new account returns to; defaults to Home. */
    returnTo?: PostCreateReturnTarget
}

export type UseCreateQuantumAccountResult = {
    canCreateQuantumAccount: boolean
    isCreatingQuantumAccount: boolean
    createQuantumAccount: () => void
}

/** Mints a Quantum account as the Add Account option does, then hands it to naming. */
export const useCreateQuantumAccount = ({
    chainId,
    returnTo,
}: UseCreateQuantumAccountParams): UseCreateQuantumAccountResult => {
    const navigation = useAppNavigation()
    const isMounted = useIsMounted()
    const { showError } = useErrorToast()
    const { t } = useLanguage()
    const scope = useSelectedScope(chainId)
    const { buildSingleKeyAccount } = useCreateAccount(scope)
    const [isCreatingQuantumAccount, setIsCreatingQuantumAccount] =
        useState(false)
    // A ref, so two taps in one frame can't both pass before state re-renders.
    const isCreatingRef = useRef(false)
    const isQuantumEnabled = useCapability({
        platform: 'quantum',
        anyChain: 'quantumAccounts',
    })

    const kind = postQuantumKeyKindOf(chainId)
    const create = kind
        ? keyKindOptionsOf(chainId, kind.seed)?.create
        : undefined
    const canCreateQuantumAccount = isQuantumEnabled && !!kind && !!create

    const createQuantumAccount = useCallback(() => {
        if (!canCreateQuantumAccount || !kind || !create) return
        if (isCreatingRef.current) return
        isCreatingRef.current = true
        setIsCreatingQuantumAccount(true)
        trackChainOnboardingEvent(create.analyticsEvent, chainId)
        // Let the spinner paint before key generation blocks the JS thread.
        void deferToNextCycle(async () => {
            try {
                const account = await buildSingleKeyAccount({ seed: kind.seed })
                if (!isMounted() || !account) return
                // push, not navigate: a stack already open below would be reused.
                navigation.push('AddAccount', {
                    screen: 'NameAccount',
                    params: { account, returnTo, chainId },
                })
            } catch (error) {
                if (!isMounted()) return
                showError(error, t('onboarding.create_account.error_title'))
            } finally {
                isCreatingRef.current = false
                if (isMounted()) setIsCreatingQuantumAccount(false)
            }
        })
    }, [
        canCreateQuantumAccount,
        kind,
        create,
        chainId,
        returnTo,
        buildSingleKeyAccount,
        navigation,
        isMounted,
        showError,
        t,
    ])

    return {
        canCreateQuantumAccount,
        isCreatingQuantumAccount,
        createQuantumAccount,
    }
}
