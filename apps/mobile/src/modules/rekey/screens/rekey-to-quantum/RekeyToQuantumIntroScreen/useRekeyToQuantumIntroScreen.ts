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
import type {
    RekeyIntroCopy,
    RekeyIntroExpectation,
} from '@modules/rekey/components/RekeyIntroScreen'
import { useRekeySourceReachesOtherNetworks } from '@modules/rekey/hooks/useRekeySourceReachesOtherNetworks'
import type { RekeyToQuantumStackParamList } from '@modules/rekey/routes/rekey-to-quantum/types'

const BASE_COPY: Omit<RekeyIntroCopy, 'expectationKeys'> = {
    titleKey: i18nKey('rekey.to_quantum.intro.title'),
    leadKey: i18nKey('rekey.to_quantum.intro.lead'),
    bodyKey: i18nKey('rekey.to_quantum.intro.body'),
    learnMoreKey: i18nKey('rekey.to_quantum.intro.learn_more'),
    expectLabelKey: i18nKey('rekey.to_quantum.intro.expect_label'),
    ctaKey: i18nKey('rekey.to_quantum.intro.cta'),
}

const EXPECTATIONS: readonly RekeyIntroExpectation[] = [
    i18nKey('rekey.to_quantum.intro.expect_1'),
    i18nKey('rekey.to_quantum.intro.expect_2'),
    i18nKey('rekey.to_quantum.intro.expect_3'),
    i18nKey('rekey.to_quantum.intro.expect_4'),
]

const OTHER_NETWORKS_EXPECTATION: RekeyIntroExpectation = {
    titleKey: i18nKey('rekey.to_quantum.intro.expect_other_networks_title'),
    descriptionKey: i18nKey(
        'rekey.to_quantum.intro.expect_other_networks_body',
    ),
}

export type UseRekeyToQuantumIntroScreenResult = {
    copy: RekeyIntroCopy
}

export const useRekeyToQuantumIntroScreen =
    (): UseRekeyToQuantumIntroScreenResult => {
        const { sourceAddress } =
            useRoute<
                RouteProp<RekeyToQuantumStackParamList, 'RekeyToQuantumIntro'>
            >().params
        const reachesOtherNetworks =
            useRekeySourceReachesOtherNetworks(sourceAddress)

        const copy = useMemo<RekeyIntroCopy>(
            () => ({
                ...BASE_COPY,
                expectationKeys: reachesOtherNetworks
                    ? [OTHER_NETWORKS_EXPECTATION, ...EXPECTATIONS]
                    : EXPECTATIONS,
            }),
            [reachesOtherNetworks],
        )

        return { copy }
    }
