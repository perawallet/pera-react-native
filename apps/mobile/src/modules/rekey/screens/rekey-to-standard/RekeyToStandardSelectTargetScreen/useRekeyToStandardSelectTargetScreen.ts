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

import { useCallback, useMemo } from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import {
    AuthorityTargetCategories,
    useAuthorityTargets,
    useFindAccountByAddress,
    type WalletAccount,
    addressOn,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { type ChainId } from '@perawallet/wallet-core-chain-contract'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useOpenAddAccountFlow } from '@modules/onboarding'

import type { RekeyToStandardStackParamList } from '@modules/rekey/routes/rekey-to-standard/types'

export type UseRekeyToStandardSelectTargetScreenResult = {
    sourceAddress: string
    targets: WalletAccount[]
    /** The chain the new authority's address is on, so target rows show that address and balance. */
    chainId: ChainId
    handleSelect: (target: WalletAccount) => void
    handleAddAccount: () => void
}

export const useRekeyToStandardSelectTargetScreen =
    (): UseRekeyToStandardSelectTargetScreenResult => {
        const navigation = useAppNavigation()
        const route =
            useRoute<
                RouteProp<
                    RekeyToStandardStackParamList,
                    'RekeyToStandardSelectTarget'
                >
            >()
        const sourceAddress = route.params.sourceAddress
        const scope = useSelectedScope(ALGORAND_CHAIN_ID)
        const { openAddAccountFlow } = useOpenAddAccountFlow()
        const source = useFindAccountByAddress(sourceAddress, scope)
        // Finishing any path in Add Account returns here, where the new account is a target.
        const returnTo = useMemo(
            () => ({
                name: 'RekeyToStandard',
                params: {
                    screen: 'RekeyToStandardSelectTarget',
                    params: { sourceAddress },
                },
            }),
            [sourceAddress],
        )

        const targets = useAuthorityTargets(
            source,
            AuthorityTargetCategories.standard,
            scope,
        )

        const handleSelect = useCallback(
            (target: WalletAccount) => {
                const targetAddress = addressOn(target, scope)
                if (!targetAddress) return
                navigation.navigate('RekeyToStandard', {
                    screen: 'RekeyToStandardConfirm',
                    params: {
                        sourceAddress,
                        targetAddress,
                    },
                })
            },
            [navigation, scope, sourceAddress],
        )

        const handleAddAccount = useCallback(() => {
            openAddAccountFlow({ screen: 'AddAccountHome' }, returnTo)
        }, [openAddAccountFlow, returnTo])

        return {
            sourceAddress,
            targets,
            chainId: scope.chainId,
            handleSelect,
            handleAddAccount,
        }
    }
