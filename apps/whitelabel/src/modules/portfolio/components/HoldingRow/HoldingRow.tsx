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

import { getInitials } from '@perawallet/wallet-core-shared'
import { UIAvatar, UIListRow } from '@components/core'
import { nativeAssetIconOf } from '@utils/nativeAssetIcon'
import type { HoldingRowModel } from '../../hooks/usePortfolio'
import { formatAssetBalance } from '../../utils/formatAssetBalance'
import { formatFiatTotal } from '../../utils/formatFiatTotal'

export type HoldingRowProps = {
    holding: HoldingRowModel
    currency: string
    onPress: (holding: HoldingRowModel) => void
}

export const HoldingRow = ({ holding, currency, onPress }: HoldingRowProps) => (
    <UIListRow
        leading={
            <UIAvatar
                icon={nativeAssetIconOf(holding)}
                uri={holding.logoUri}
                svgXml={holding.logoSvg}
                fallbackText={getInitials(holding.symbol || holding.name)}
            />
        }
        title={holding.name}
        subtitle={formatAssetBalance(
            holding.balance,
            holding.decimals,
            holding.symbol,
        )}
        value={formatFiatTotal(holding.fiatValue, currency)}
        onPress={() => onPress(holding)}
        testID={`holding-${holding.key}`}
    />
)
