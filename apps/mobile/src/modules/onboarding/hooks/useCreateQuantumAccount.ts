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
import {
    keyKindOptionsOf,
    postQuantumKeyKindOf,
    useCreateAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId, I18nKey } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useCapability } from '@hooks/useCapability'
import type { PostCreateReturnTarget } from '../routes/types'
import { trackChainOnboardingEvent } from '../utils'
import { useRunCreateAccount } from './useRunCreateAccount'

export type UseCreateQuantumAccountParams = {
    chainId: ChainId
    /** Where naming the new account returns to; defaults to Home. */
    returnTo?: PostCreateReturnTarget
}

export type UseCreateQuantumAccountResult = {
    canCreateQuantumAccount: boolean
    isCreatingQuantumAccount: boolean
    /** The overlay title while the key generates; Falcon keygen is slow enough to need one. */
    creatingTitleKey: I18nKey
    createQuantumAccount: () => void
}

/** The Add Account Quantum option, run from outside the AddAccount stack. */
export const useCreateQuantumAccount = ({
    chainId,
    returnTo,
}: UseCreateQuantumAccountParams): UseCreateQuantumAccountResult => {
    const scope = useSelectedScope(chainId)
    const { buildSingleKeyAccount } = useCreateAccount(scope)
    const { isCreatingAccount, creatingTitleKey, runCreateAccount } =
        useRunCreateAccount()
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
        if (isCreatingAccount) return
        trackChainOnboardingEvent(create.analyticsEvent, chainId)
        runCreateAccount(
            () => buildSingleKeyAccount({ seed: kind.seed }),
            create.progressTitleKey,
            { returnTo, chainId, shouldOpenAddAccount: true },
        )
    }, [
        canCreateQuantumAccount,
        kind,
        create,
        isCreatingAccount,
        chainId,
        returnTo,
        buildSingleKeyAccount,
        runCreateAccount,
    ])

    return {
        canCreateQuantumAccount,
        isCreatingQuantumAccount: isCreatingAccount,
        creatingTitleKey,
        createQuantumAccount,
    }
}
