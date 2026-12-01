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
import type { NavigatorScreenParams } from '@react-navigation/native'
import { useAppNavigation } from '@hooks/useAppNavigation'
import type {
    AddAccountStackParamList,
    PostCreateReturnTarget,
} from '../routes/types'
import { useAccountFlowReturnStore } from './useAccountFlowReturnStore'

export type UseOpenAddAccountFlowResult = {
    /** Opens Add Account at `target`; finishing any path in it returns to `returnTo` instead of Home. */
    openAddAccountFlow: (
        target: NavigatorScreenParams<AddAccountStackParamList>,
        returnTo: PostCreateReturnTarget,
    ) => void
}

export const useOpenAddAccountFlow = (): UseOpenAddAccountFlowResult => {
    const navigation = useAppNavigation()
    const setReturnTo = useAccountFlowReturnStore(state => state.setReturnTo)

    const openAddAccountFlow = useCallback(
        (
            target: NavigatorScreenParams<AddAccountStackParamList>,
            returnTo: PostCreateReturnTarget,
        ) => {
            setReturnTo(returnTo)
            navigation.navigate('AddAccount', target)
        },
        [navigation, setReturnTo],
    )

    return { openAddAccountFlow }
}
