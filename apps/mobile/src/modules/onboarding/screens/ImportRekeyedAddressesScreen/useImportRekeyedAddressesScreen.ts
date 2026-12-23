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

import { useState, useMemo, useCallback } from 'react'
import { type RouteProp, useRoute } from '@react-navigation/native'
import { accountFunnel } from '@utils/accountFunnel'
import type { OnboardingStackParamList } from '../../routes/types'
import {
    addressOn,
    getAllAccounts,
    useAllAccounts,
    useSetAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useHaptics } from '@hooks/useHaptics'
import { useLanguage } from '@hooks/useLanguage'
import { useAddressSelection } from '@hooks/useAddressSelection'
import { useExitAccountFlow } from '@modules/onboarding/hooks'
import { deferToNextCycle } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

type ImportRekeyedAddressesRouteProp = RouteProp<
    OnboardingStackParamList,
    'ImportRekeyedAddresses'
>

export type UseImportRekeyedAddressesScreenResult = {
    accounts: WalletAccount[]
    selectedAddresses: Set<string>
    isAllSelected: boolean
    areAllImported: boolean
    canContinue: boolean
    isImporting: boolean
    alreadyImportedAddresses: Set<string>
    toggleSelection: (address: string) => void
    toggleSelectAll: () => void
    handleContinue: () => void
    handleSkip: () => void
    t: (key: string, options?: Record<string, unknown>) => string
}

export function useImportRekeyedAddressesScreen(): UseImportRekeyedAddressesScreenResult {
    const {
        params: { accounts, hasImportedAccounts },
    } = useRoute<ImportRekeyedAddressesRouteProp>()
    const { t } = useLanguage()
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const allAccounts = useAllAccounts()

    const { exitAccountFlow } = useExitAccountFlow()
    const haptics = useHaptics()
    const { setAccounts } = useSetAccounts()

    const alreadyImportedAddresses = useMemo(() => {
        return new Set(allAccounts.flatMap(acc => addressOn(acc, scope) ?? []))
    }, [allAccounts, scope])

    const newAccounts = useMemo(() => {
        return accounts.filter(acc => {
            const address = addressOn(acc, scope)
            return (
                address !== undefined && !alreadyImportedAddresses.has(address)
            )
        })
    }, [accounts, alreadyImportedAddresses, scope])

    const selectableAddresses = useMemo(
        () => newAccounts.flatMap(acc => addressOn(acc, scope) ?? []),
        [newAccounts, scope],
    )

    const {
        selectedAddresses,
        isAllSelected,
        toggle: toggleSelection,
        toggleSelectAll,
    } = useAddressSelection(selectableAddresses, {
        disabledAddresses: alreadyImportedAddresses,
    })

    const [isImporting, setIsImporting] = useState(false)

    const handleContinue = useCallback(() => {
        const accountsToAdd = accounts.filter(acc => {
            const address = addressOn(acc, scope)
            return address !== undefined && selectedAddresses.has(address)
        })

        if (accountsToAdd.length === 0) {
            if (hasImportedAccounts) haptics.success()
            exitAccountFlow()
            return
        }

        setIsImporting(true)
        void deferToNextCycle(() => {
            // Read the store fresh: this is a replace-array write, and a
            // concurrent store write since render (background sync, another
            // flow) must not be dropped with the stale snapshot.
            const currentAccounts = getAllAccounts()
            setAccounts([...currentAccounts, ...accountsToAdd])
            accountFunnel.added(
                'import_rekeyed',
                scope.chainId,
                currentAccounts,
            )
            haptics.success()
            exitAccountFlow()
            setIsImporting(false)
        })
    }, [
        accounts,
        selectedAddresses,
        exitAccountFlow,
        haptics,
        hasImportedAccounts,
        setAccounts,
        scope,
    ])

    const handleSkip = useCallback(() => {
        if (hasImportedAccounts) haptics.success()
        exitAccountFlow()
    }, [exitAccountFlow, haptics, hasImportedAccounts])

    const areAllImported = newAccounts.length === 0
    const canContinue = areAllImported || selectedAddresses.size > 0

    return {
        accounts,
        selectedAddresses,
        isAllSelected,
        areAllImported,
        canContinue,
        isImporting,
        alreadyImportedAddresses,
        toggleSelection,
        toggleSelectAll,
        handleContinue,
        handleSkip,
        t,
    }
}
