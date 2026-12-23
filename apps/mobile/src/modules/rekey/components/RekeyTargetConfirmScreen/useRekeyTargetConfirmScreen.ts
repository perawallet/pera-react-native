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
import { useAppNavigation } from '@hooks/useAppNavigation'
import {
    useRekeyConfirmScreen,
    type UseRekeyConfirmScreenResult,
} from '../../hooks/useRekeyConfirmScreen'

import type { RekeyTarget } from '../../constants/rekeyTargets'

// Every target's confirm route is registered with the same params.
type RekeyConfirmRoute = RouteProp<
    { confirm: { sourceAddress: string; targetAddress: string } },
    'confirm'
>

export const useRekeyTargetConfirmScreen = ({
    parentRoute,
    successScreen,
    testIdPrefix,
    supportUrl,
    warningCopy,
}: RekeyTarget): UseRekeyConfirmScreenResult => {
    const navigation = useAppNavigation()
    const { sourceAddress, targetAddress } =
        useRoute<RekeyConfirmRoute>().params

    return useRekeyConfirmScreen({
        sourceAddress,
        targetAddress,
        supportUrl,
        warningCopy,
        warningTestID: `${testIdPrefix}-previous-rekey-warning-sheet`,
        onSubmitSuccess: sourceAddr =>
            navigation.navigate(parentRoute, {
                screen: successScreen,
                params: { sourceAddress: sourceAddr },
            }),
    })
}
