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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    clearPendingAccountRollback,
    consumePendingAccountRollback,
    getAllAccounts,
    nextAccountName,
    useCreateAccount,
    useSelectedAccountId,
} from '@perawallet/wallet-core-accounts'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import { useDeleteAllData } from '@hooks/useDeleteAllData'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { useOnboardingStore } from './useOnboardingStore'

export type UseCreateWalletResult = {
    /** Resolves true only for the call that created and selected the wallet. */
    createWallet: () => Promise<boolean>
    isCreating: boolean
    error: Nullable<Error>
}

const rollBack = () =>
    consumePendingAccountRollback().catch(error => {
        logger.error('Failed to roll back an unsaved wallet seed', { error })
    })

export const useCreateWallet = (): UseCreateWalletResult => {
    const scope = useHomeChainScope()
    const { buildHdWalletAccount, saveAccount } = useCreateAccount(scope)
    const { setSelectedAccountId } = useSelectedAccountId()
    const { finishPendingWipe } = useDeleteAllData()
    const start = useOnboardingStore(state => state.start)
    const finish = useOnboardingStore(state => state.finish)
    const [isCreating, setIsCreating] = useState(false)
    const [error, setError] = useState<Nullable<Error>>(null)

    // `isCreating` only disables the button a render later, so a fast
    // double-tap reaches here twice; the ref flips in the same tick.
    const isStartedRef = useRef(false)
    const isMountedRef = useRef(true)
    const didFinishRef = useRef(false)

    // An unmount before the account is saved drops the seed built for it, as
    // mobile's NameAccount screen does.
    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
            if (didFinishRef.current) clearPendingAccountRollback()
            else void rollBack()
        }
    }, [])

    const createWallet = useCallback(async (): Promise<boolean> => {
        if (isStartedRef.current) return false
        isStartedRef.current = true
        setIsCreating(true)
        setError(null)
        let builtId: Nullable<string> = null
        try {
            // Resumed after the new seed exists, an unfinished wipe would
            // delete it.
            await finishPendingWipe()
            // Single account: a retry or a stale screen never mints a second.
            if (!isMountedRef.current || getAllAccounts().length > 0) {
                isStartedRef.current = false
                return false
            }
            start()
            const account = await buildHdWalletAccount({
                account: 0,
                keyIndex: 0,
            })
            builtId = account.id
            if (!isMountedRef.current) {
                await rollBack()
                finish()
                return false
            }
            await saveAccount({
                ...account,
                name: nextAccountName(getAllAccounts()),
            })
            clearPendingAccountRollback()
            setSelectedAccountId(account.id)
            didFinishRef.current = true
            return true
        } catch (caught) {
            // A throw after the store took the account (persisting, selecting)
            // must not delete the seed a stored account signs with.
            const isStored = getAllAccounts().some(a => a.id === builtId)
            if (isStored) {
                clearPendingAccountRollback()
                didFinishRef.current = true
            } else {
                await rollBack()
                isStartedRef.current = false
            }
            finish()
            if (isMountedRef.current) {
                setError(toError(caught))
            }
            return false
        } finally {
            if (isMountedRef.current) setIsCreating(false)
        }
    }, [
        finishPendingWipe,
        start,
        finish,
        buildHdWalletAccount,
        saveAccount,
        setSelectedAccountId,
    ])

    return { createWallet, isCreating, error }
}
