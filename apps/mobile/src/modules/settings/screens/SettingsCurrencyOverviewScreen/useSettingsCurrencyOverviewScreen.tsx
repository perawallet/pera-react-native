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

import { useCurrency } from '@perawallet/wallet-core-currencies'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import {
    useSecondaryCrypto,
    type SecondaryCryptoOption,
} from '@hooks/useSecondaryCrypto'
import { SecondaryCryptoSheet } from './SecondaryCryptoSheet'

type UseSettingsCurrencyOverviewScreenResult = {
    preferredCurrency: string
    openMainCurrency: () => void
    isCryptoEnabled: boolean
    setIsCryptoEnabled: (isEnabled: boolean) => void
    selectedCrypto: Nullable<SecondaryCryptoOption>
    openCryptoPicker: () => Promise<void>
}

export const useSettingsCurrencyOverviewScreen =
    (): UseSettingsCurrencyOverviewScreenResult => {
        const navigation = useAppNavigation()
        const { request } = useBottomSheet()
        const { preferredCurrency } = useCurrency(useHomeChainScope())
        const { options, isEnabled, setIsEnabled, selected, select } =
            useSecondaryCrypto()

        const openCryptoPicker = async () => {
            const symbol = await request<string>({
                contents: (
                    <SecondaryCryptoSheet
                        options={options}
                        selectedSymbol={selected?.symbol ?? null}
                    />
                ),
                options: { size: 'auto', enablePanDownToClose: true },
            })
            if (symbol) select(symbol)
        }

        return {
            preferredCurrency,
            openMainCurrency: () => navigation.push('MainCurrencySettings'),
            isCryptoEnabled: isEnabled,
            setIsCryptoEnabled: setIsEnabled,
            selectedCrypto: selected,
            openCryptoPicker,
        }
    }
