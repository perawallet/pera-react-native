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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { usePortfolio, type HoldingRowModel } from '@modules/portfolio'
import type { SendStackParamList } from '@navigation/types'
import { useSendStore } from '../../hooks/useSendStore'

export type UseSelectAssetScreenResult = {
    holdings: HoldingRowModel[]
    currency: string
    isLoading: boolean
    select: (holding: HoldingRowModel) => void
    goBack: () => void
}

export const useSelectAssetScreen = (): UseSelectAssetScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { holdings, currency, isLoading } = usePortfolio()

    const select = useCallback(
        (holding: HoldingRowModel) => {
            useSendStore.getState().setAsset(holding)
            navigation.navigate('Recipient')
        },
        [navigation],
    )

    return { holdings, currency, isLoading, select, goBack: navigation.goBack }
}
