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

import { useRoute, type RouteProp } from '@react-navigation/native'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    canSignForItself,
    useAllAccounts,
    useFindAccountByAddress,
} from '@perawallet/wallet-core-accounts'
import { config } from '@perawallet/wallet-core-config'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useAppNavigation } from '@hooks/useAppNavigation'
import type { RekeyWarningCopy } from '@modules/rekey/components/PreviousRekeyWarningSheet'
import {
    useRekeyConfirmScreen,
    type UseRekeyConfirmScreenResult,
} from '@modules/rekey/hooks/useRekeyConfirmScreen'

import type { UndoRekeyStackParamList } from '@modules/rekey/routes/undo-rekey/types'

const WARNING_COPY: RekeyWarningCopy = {
    titleKey: i18nKey('rekey.undo.warning.title'),
    bodyKey: i18nKey('rekey.undo.warning.body'),
    confirmKey: i18nKey('rekey.undo.warning.confirm'),
    cancelKey: i18nKey('rekey.undo.warning.cancel'),
}

const NO_AUTH_WARNING_COPY: RekeyWarningCopy = {
    titleKey: i18nKey('rekey.undo.no_auth_warning.title'),
    bodyKey: i18nKey('rekey.undo.no_auth_warning.body'),
    confirmKey: i18nKey('rekey.undo.no_auth_warning.confirm'),
    cancelKey: i18nKey('rekey.undo.no_auth_warning.cancel'),
}

export const useUndoRekeyConfirmScreen = (): UseRekeyConfirmScreenResult => {
    const navigation = useAppNavigation()
    const route =
        useRoute<RouteProp<UndoRekeyStackParamList, 'UndoRekeyConfirm'>>()
    const { sourceAddress } = route.params

    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const source = useFindAccountByAddress(sourceAddress, scope)
    const accounts = useAllAccounts()
    const willBecomeNoAuth =
        !!source && !canSignForItself(source, accounts, ALGORAND_CHAIN_ID)

    return useRekeyConfirmScreen({
        sourceAddress,
        targetAddress: sourceAddress,
        supportUrl: config.rekeyToStandardSupportUrl,
        warningCopy: willBecomeNoAuth ? NO_AUTH_WARNING_COPY : WARNING_COPY,
        warningTestID: 'undo-rekey-warning-sheet',
        warningConfirmVariant: willBecomeNoAuth ? 'destructive' : 'primary',
        onSubmitSuccess: sourceAddr =>
            navigation.navigate('UndoRekey', {
                screen: 'UndoRekeySuccess',
                params: { sourceAddress: sourceAddr },
            }),
    })
}
