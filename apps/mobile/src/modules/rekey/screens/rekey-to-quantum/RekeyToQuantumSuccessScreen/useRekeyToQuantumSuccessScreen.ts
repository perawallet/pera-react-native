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

import { useMemo } from 'react'
import { useRoute, type RouteProp } from '@react-navigation/native'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import type { RekeySuccessCopy } from '@modules/rekey/components/RekeySuccessScreen'
import { useRekeySourceReachesOtherNetworks } from '@modules/rekey/hooks/useRekeySourceReachesOtherNetworks'
import type { RekeyToQuantumStackParamList } from '@modules/rekey/routes/rekey-to-quantum/types'

export type UseRekeyToQuantumSuccessScreenResult = {
    copy: RekeySuccessCopy
}

export const useRekeyToQuantumSuccessScreen =
    (): UseRekeyToQuantumSuccessScreenResult => {
        const { sourceAddress } =
            useRoute<
                RouteProp<RekeyToQuantumStackParamList, 'RekeyToQuantumSuccess'>
            >().params
        const reachesOtherNetworks =
            useRekeySourceReachesOtherNetworks(sourceAddress)

        const copy = useMemo<RekeySuccessCopy>(
            () => ({
                titleKey: i18nKey('rekey.to_quantum.success.title'),
                bodyKey: reachesOtherNetworks
                    ? i18nKey('rekey.to_quantum.success.body_other_networks')
                    : i18nKey('rekey.to_quantum.success.body'),
                ctaKey: i18nKey('rekey.to_quantum.success.cta'),
            }),
            [reachesOtherNetworks],
        )

        return { copy }
    }
