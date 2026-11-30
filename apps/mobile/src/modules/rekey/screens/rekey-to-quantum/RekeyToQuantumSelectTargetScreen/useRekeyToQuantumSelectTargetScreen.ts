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
import { useRoute, type RouteProp } from '@react-navigation/native'
import {
    AuthorityTargetCategories,
    useAuthorityTargets,
    useFindAccountByAddress,
    type WalletAccount,
    addressOn,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCreateQuantumAccount } from '@modules/onboarding'

import type { RekeyToQuantumStackParamList } from '@modules/rekey/routes/rekey-to-quantum/types'

export type UseRekeyToQuantumSelectTargetScreenResult = {
    sourceAddress: string
    targets: WalletAccount[]
    /** The chain the new authority's address is on, so target rows show that address and balance. */
    chainId: ChainId
    handleSelect: (target: WalletAccount) => void
    canCreateQuantumAccount: boolean
    isCreatingQuantumAccount: boolean
    creatingTitleKey: I18nKey
    handleCreateQuantumAccount: () => void
}

export const useRekeyToQuantumSelectTargetScreen =
    (): UseRekeyToQuantumSelectTargetScreenResult => {
        const navigation = useAppNavigation()
        const route =
            useRoute<
                RouteProp<
                    RekeyToQuantumStackParamList,
                    'RekeyToQuantumSelectTarget'
                >
            >()
        const sourceAddress = route.params.sourceAddress
        const scope = useSelectedScope(ALGORAND_CHAIN_ID)
        const source = useFindAccountByAddress(sourceAddress, scope)
        const targets = useAuthorityTargets(
            source,
            AuthorityTargetCategories.postQuantum,
            scope,
        )

        // Naming the new account returns here, where it now appears as a target.
        const {
            canCreateQuantumAccount,
            isCreatingQuantumAccount,
            creatingTitleKey,
            createQuantumAccount,
        } = useCreateQuantumAccount({
            chainId: scope.chainId,
            returnTo: {
                name: 'RekeyToQuantum',
                params: {
                    screen: 'RekeyToQuantumSelectTarget',
                    params: { sourceAddress },
                },
            },
        })

        const handleSelect = useCallback(
            (target: WalletAccount) => {
                const targetAddress = addressOn(target, scope)
                if (!targetAddress) return
                navigation.navigate('RekeyToQuantum', {
                    screen: 'RekeyToQuantumConfirm',
                    params: {
                        sourceAddress,
                        targetAddress,
                    },
                })
            },
            [navigation, scope, sourceAddress],
        )

        return {
            sourceAddress,
            targets,
            chainId: scope.chainId,
            handleSelect,
            canCreateQuantumAccount,
            isCreatingQuantumAccount,
            creatingTitleKey,
            handleCreateQuantumAccount: createQuantumAccount,
        }
    }
