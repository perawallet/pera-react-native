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
    consumePendingAccountRollback,
    ensureAccountsWritable,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { deferToNextCycle, type Nullable } from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useErrorToast } from '@hooks/useErrorToast'
import { useIsMounted } from '@hooks/useIsMounted'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { accountFunnel, type AccountMethod } from '@utils/accountFunnel'
import type { PostCreateReturnTarget } from '../routes/types'

// A key kind's create option can override it for its own keygen.
const DEFAULT_CREATING_TITLE_KEY = i18nKey(
    'onboarding.create_account.processing',
)

export type RunCreateAccountOptions = {
    method?: AccountMethod
    /** Where naming the account returns to; defaults to Home. */
    returnTo?: PostCreateReturnTarget
    /** The chain whose address names the account; defaults to the home chain. */
    chainId?: ChainId
    /** Set when the caller sits outside the AddAccount stack, so NameAccount opens inside it. */
    shouldOpenAddAccount?: boolean
}

export type UseRunCreateAccountResult = {
    isCreatingAccount: boolean
    creatingTitleKey: I18nKey
    runCreateAccount: (
        create: () => Promise<Nullable<WalletAccount>>,
        titleKey?: I18nKey,
        options?: RunCreateAccountOptions,
    ) => void
}

export const useRunCreateAccount = (): UseRunCreateAccountResult => {
    const navigation = useAppNavigation()
    const isMounted = useIsMounted()
    const { showError } = useErrorToast()
    const { t } = useLanguage()
    const {
        isOpen: isCreatingAccount,
        open: openCreatingAccount,
        close: closeCreatingAccount,
    } = useModalState()
    const [creatingTitleKey, setCreatingTitleKey] = useState(
        DEFAULT_CREATING_TITLE_KEY,
    )
    // A ref, so two taps in one frame can't both pass before the overlay renders.
    const isRunningRef = useRef(false)

    const runCreateAccount = useCallback(
        (
            create: () => Promise<Nullable<WalletAccount>>,
            titleKey: I18nKey = DEFAULT_CREATING_TITLE_KEY,
            options: RunCreateAccountOptions = {},
        ) => {
            if (isRunningRef.current) return
            isRunningRef.current = true
            const {
                method = 'create',
                returnTo,
                chainId,
                shouldOpenAddAccount,
            } = options
            accountFunnel.started(method)
            setCreatingTitleKey(titleKey)
            openCreatingAccount()
            void deferToNextCycle(async () => {
                try {
                    // Before any key is minted: an account the store cannot save would be lost on restart.
                    await ensureAccountsWritable()
                    const newAccount = await create()
                    if (!isMounted()) {
                        // No naming screen will open to remove its keys.
                        await consumePendingAccountRollback()
                        return
                    }
                    if (!newAccount) return
                    const params = { account: newAccount, returnTo, chainId }
                    // push, not navigate: an AddAccount stack already open below would be reused.
                    if (shouldOpenAddAccount) {
                        navigation.push('AddAccount', {
                            screen: 'NameAccount',
                            params,
                        })
                    } else {
                        navigation.push('NameAccount', params)
                    }
                } catch (error) {
                    accountFunnel.failed(method, error)
                    if (!isMounted()) return
                    showError(error, t('onboarding.create_account.error_title'))
                } finally {
                    isRunningRef.current = false
                    if (isMounted()) closeCreatingAccount()
                }
            })
        },
        [
            isMounted,
            openCreatingAccount,
            closeCreatingAccount,
            navigation,
            showError,
            t,
        ],
    )

    return { isCreatingAccount, creatingTitleKey, runCreateAccount }
}
