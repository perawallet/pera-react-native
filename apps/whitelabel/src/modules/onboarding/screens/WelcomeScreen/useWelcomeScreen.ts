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
import { getAllAccounts } from '@perawallet/wallet-core-accounts'
import type { OnboardingStackParamList } from '@navigation/types'
import { useCreateWallet } from '../../hooks/useCreateWallet'
import { useTermsAcceptance } from '../../hooks/useTermsAcceptance'

type UseWelcomeScreenResult = {
    handleCreatePress: () => Promise<void>
    isCreating: boolean
    hasError: boolean
}

export const useWelcomeScreen = (): UseWelcomeScreenResult => {
    const navigation =
        useNavigation<
            NativeStackNavigationProp<OnboardingStackParamList, 'Welcome'>
        >()
    const { accept } = useTermsAcceptance()
    const { createWallet, isCreating, error } = useCreateWallet()

    const handleCreatePress = useCallback(async () => {
        // Replaced, not pushed: going back to Welcome would offer a second wallet.
        const toSetPasscode = () =>
            navigation.reset({ index: 0, routes: [{ name: 'SetPasscode' }] })
        if (!(await createWallet())) {
            // A failure after the account was saved still leaves a wallet that
            // needs a PIN, and Create now refuses: only SetPasscode moves on.
            if (getAllAccounts().length > 0) toSetPasscode()
            return
        }
        // After, not before: a resumed wipe inside createWallet clears every
        // registered store, the accepted terms version with them.
        accept()
        toSetPasscode()
    }, [accept, createWallet, navigation])

    return { handleCreatePress, isCreating, hasError: error !== null }
}
