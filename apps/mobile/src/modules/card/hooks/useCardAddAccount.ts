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

import { useCallback, useRef } from 'react'
import { StackActions } from '@react-navigation/native'
import {
    useCreateAccount,
    useCreateNextHDAccount,
    useHdSeedGroups,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { logger } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { navigationRef } from '@routes/navigationRef'
import { useLanguage } from '@hooks/useLanguage'
import { useErrorToast } from '@hooks/useErrorToast'
import type { PostCreateReturnTarget } from '@modules/onboarding'
import { accountFunnel } from '@utils/accountFunnel'

// Push (not navigate) a fresh AddAccount stack, one frame out so the sheet
// teardown commits first. navigate('AddAccount') would jump back to an
// existing AddAccount below PeraCard and pop it off, breaking the returnTo to
// the checklist.
const navigateToAddAccount = (params: object): Promise<void> =>
    new Promise(resolve => {
        requestAnimationFrame(() => {
            navigationRef.dispatch(StackActions.push('AddAccount', params))
            resolve()
        })
    })

// Returns to the card checklist after naming, and flags it to link the
// just-created (now globally selected) account as the funding source.
const CARD_SETUP_RETURN_TARGET: PostCreateReturnTarget = {
    name: 'PeraCard',
    params: {
        screen: 'CardOnboarding',
        params: {
            screen: 'CardOnboardingStatus',
            params: { autoConnectSelected: true },
        },
    },
}

export type UseCardAddAccountResult = {
    /**
     * Runs the app's standard add-account branch from the card flow: no HD
     * wallet → create a universal wallet; one HD wallet → build the next
     * account then name it directly; multiple HD wallets → pick which wallet
     * first. All paths cross into the root AddAccount stack and return to the
     * card setup checklist after the user names the account.
     */
    handleCreateAccount: () => void
}

export const useCardAddAccount = (): UseCardAddAccountResult => {
    const { t } = useLanguage()
    const { showError } = useErrorToast()
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { buildHdWalletAccount } = useCreateAccount(scope)
    const { buildNextHDAccount, hasHDWallet } = useCreateNextHDAccount(scope)
    const { hasMultipleHdSeeds } = useHdSeedGroups()

    // The picker can be opened again while an account is built or named, and a
    // second build would take the same HD slot, so the same keys, as the first.
    const isRunningRef = useRef(false)

    const handleCreateAccount = useCallback(() => {
        if (
            isRunningRef.current ||
            navigationRef.getCurrentRoute()?.name === 'NameAccount'
        ) {
            return
        }
        isRunningRef.current = true
        const create = async () => {
            try {
                if (hasMultipleHdSeeds) {
                    // Multiple wallets: let the user pick which one first.
                    await navigateToAddAccount({
                        screen: 'SelectHDWallet',
                        params: {
                            chainId: ALGORAND_CHAIN_ID,
                            returnTo: CARD_SETUP_RETURN_TARGET,
                        },
                    })
                    return
                }
                accountFunnel.started('create')
                // One HD wallet → next account; none → first universal account.
                const account = hasHDWallet
                    ? await buildNextHDAccount()
                    : await buildHdWalletAccount({ account: 0, keyIndex: 0 })
                if (!account) {
                    // Defensive: build couldn't resolve a seed — fall back to the picker.
                    logger.warn('[card] build returned null → SelectHDWallet')
                    await navigateToAddAccount({
                        screen: 'SelectHDWallet',
                        params: {
                            chainId: ALGORAND_CHAIN_ID,
                            returnTo: CARD_SETUP_RETURN_TARGET,
                        },
                    })
                    return
                }
                await navigateToAddAccount({
                    screen: 'NameAccount',
                    params: { account, returnTo: CARD_SETUP_RETURN_TARGET },
                })
            } catch (error) {
                accountFunnel.failed('create', error)
                logger.warn('[card] create account failed', {
                    error: `${error}`,
                })
                showError(error, t('onboarding.create_account.error_title'))
            } finally {
                isRunningRef.current = false
            }
        }
        void create()
    }, [
        hasMultipleHdSeeds,
        hasHDWallet,
        buildNextHDAccount,
        buildHdWalletAccount,
        showError,
        t,
    ])

    return { handleCreateAccount }
}
